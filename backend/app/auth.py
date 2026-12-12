"""SQLite-backed user authentication and session management for SigmaFM."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import HTTPException, Request

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "jobs.db"

SESSION_TTL_DAYS = 30
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_USERNAME_RE = re.compile(r"^[a-z0-9_]{3,24}$")


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_auth_db() -> None:
    """Create users and sessions tables if they do not exist."""
    with _connect() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                username TEXT,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        ucols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "username" not in ucols:
            conn.execute("ALTER TABLE users ADD COLUMN username TEXT")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS password_resets (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.commit()


def _hash_password(password: str, salt_hex: str | None = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return f"{salt.hex()}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    if "$" not in stored_hash:
        return False
    salt_hex, expected_hex = stored_hash.split("$", 1)
    candidate = _hash_password(password, salt_hex=salt_hex)
    _, candidate_hex = candidate.split("$", 1)
    return hmac.compare_digest(candidate_hex, expected_hex)


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _derive_username(name: str, user_id: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", name.lower()).strip("_")
    base = slug[:16] if len(slug) >= 3 else "creator"
    return f"{base}_{user_id[:5]}"


def _normalize_username(raw: str | None, name: str, user_id: str) -> str:
    if raw and raw.strip():
        candidate = raw.strip().lstrip("@").lower()
        if not _USERNAME_RE.match(candidate):
            raise HTTPException(
                status_code=400,
                detail="Username must be 3–24 characters using lowercase letters, numbers, or underscores.",
            )
        return candidate
    return _derive_username(name, user_id)


def _public_user(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    raw_u = row["username"] if "username" in row.keys() else None
    username = str(raw_u) if raw_u else _derive_username(str(row["name"]), str(row["id"]))
    return {
        "id": row["id"],
        "name": row["name"],
        "username": username,
        "email": row["email"],
        "created_at": row["created_at"],
    }


def register_user(
    name: str,
    email: str,
    password: str,
    username: str | None = None,
) -> tuple[dict[str, Any], str]:
    clean_name = name.strip()
    clean_email = email.strip().lower()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Please enter your name (at least 2 characters).")
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    init_auth_db()
    user_id = str(uuid.uuid4())
    clean_username = _normalize_username(username, clean_name, user_id)
    now = datetime.now(timezone.utc).isoformat()
    pw_hash = _hash_password(password)
    try:
        with _connect() as conn:
            conn.execute(
                "INSERT INTO users (id, name, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (user_id, clean_name, clean_username, clean_email, pw_hash, now),
            )
            conn.commit()
    except sqlite3.IntegrityError as exc:
        msg = str(exc).lower()
        if "username" in msg:
            raise HTTPException(status_code=409, detail="That @username is already taken. Try another one.") from exc
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc

    user = {
        "id": user_id,
        "name": clean_name,
        "username": clean_username,
        "email": clean_email,
        "created_at": now,
    }
    token = create_session(user_id)
    return user, token


def login_user(email: str, password: str) -> tuple[dict[str, Any], str]:
    clean_email = email.strip().lower()
    if not clean_email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    init_auth_db()
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()
    if row is None or not _verify_password(password, str(row["password_hash"])):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user = _public_user(row)
    token = create_session(user["id"])
    return user, token


def create_session(user_id: str) -> str:
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    with _connect() as conn:
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (_hash_token(raw_token), user_id, expires.isoformat(), now.isoformat()),
        )
        conn.commit()
    return raw_token


def get_user_by_token(raw_token: str | None) -> dict[str, Any] | None:
    if not raw_token:
        return None
    init_auth_db()
    token_hash = _hash_token(raw_token.strip())
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.name, u.username, u.email, u.created_at, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            """,
            (token_hash,),
        ).fetchone()
    if row is None:
        return None
    try:
        expires = datetime.fromisoformat(str(row["expires_at"]))
    except ValueError:
        return None
    if expires < datetime.now(timezone.utc):
        revoke_session(raw_token)
        return None
    return _public_user(row)


def revoke_session(raw_token: str | None) -> None:
    if not raw_token:
        return
    init_auth_db()
    with _connect() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash_token(raw_token.strip()),))
        conn.commit()


def extract_bearer_token(request: Request) -> str | None:
    auth = request.headers.get("authorization", "").strip()
    if not auth.lower().startswith("bearer "):
        return None
    token = auth[7:].strip()
    return token or None


def get_authenticated_user(request: Request) -> dict[str, Any] | None:
    token = extract_bearer_token(request)
    return get_user_by_token(token)


def get_public_creator_profile(user_id: str) -> dict[str, Any] | None:
    """Return ONLY safe public creator fields (never email or password_hash)."""
    init_auth_db()
    with _connect() as conn:
        row = conn.execute(
            "SELECT id, name, username, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if row is None:
        return None
    username = str(row["username"]) if row["username"] else _derive_username(str(row["name"]), str(row["id"]))
    return {
        "id": str(row["id"]),
        "name": str(row["name"]),
        "username": username,
        "created_at": str(row["created_at"]),
    }


def require_authenticated_user(request: Request) -> dict[str, Any]:
    user = get_authenticated_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Please sign in to continue.")
    return user


def request_password_reset(email: str) -> dict[str, Any]:
    """Generate a single-use 15-minute password reset code (hashed in SQLite)."""
    clean_email = email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    init_auth_db()
    with _connect() as conn:
        row = conn.execute("SELECT id FROM users WHERE email = ?", (clean_email,)).fetchone()
        if row is None:
            # Generic response avoids account enumeration
            return {
                "message": "If an account exists for that email, a reset code has been generated.",
                "demo_reset_code": None,
            }
        user_id = str(row["id"])
        raw_code = f"{secrets.randbelow(900000) + 100000}"
        now = datetime.now(timezone.utc)
        expires = now + timedelta(minutes=15)
        conn.execute(
            "DELETE FROM password_resets WHERE user_id = ? AND used = 0",
            (user_id,),
        )
        conn.execute(
            """
            INSERT INTO password_resets (token_hash, user_id, expires_at, used, created_at)
            VALUES (?, ?, ?, 0, ?)
            """,
            (_hash_token(f"{user_id}:{raw_code}"), user_id, expires.isoformat(), now.isoformat()),
        )
        conn.commit()
    return {
        "message": "Reset code generated (valid for 15 minutes). Configure SMTP in production to email codes.",
        "demo_reset_code": raw_code,
    }


def confirm_password_reset(email: str, reset_code: str, new_password: str) -> dict[str, str]:
    """Verify single-use reset code, update password, and revoke all existing sessions."""
    clean_email = email.strip().lower()
    code = reset_code.strip()
    if len(new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
    if not code:
        raise HTTPException(status_code=400, detail="Reset code is required.")
    init_auth_db()
    with _connect() as conn:
        user_row = conn.execute("SELECT id FROM users WHERE email = ?", (clean_email,)).fetchone()
        if user_row is None:
            raise HTTPException(status_code=400, detail="Invalid or expired reset code.")
        user_id = str(user_row["id"])
        t_hash = _hash_token(f"{user_id}:{code}")
        reset_row = conn.execute(
            "SELECT * FROM password_resets WHERE token_hash = ? AND user_id = ? AND used = 0",
            (t_hash, user_id),
        ).fetchone()
        if reset_row is None:
            raise HTTPException(status_code=400, detail="Invalid or expired reset code.")
        try:
            expires = datetime.fromisoformat(str(reset_row["expires_at"]))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid reset token state.")
        if expires < datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="Reset code has expired. Please request a new one.")

        new_hash = _hash_password(new_password)
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (new_hash, user_id))
        conn.execute("UPDATE password_resets SET used = 1 WHERE token_hash = ?", (t_hash,))
        # Security best practice: revoke all active sessions after password change
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.commit()
    return {"status": "password_reset", "message": "Password updated. Please sign in with your new password."}
