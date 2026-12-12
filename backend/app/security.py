"""Workspace isolation and signed asset tokens for SigmaFM."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import time
from pathlib import Path

from fastapi import HTTPException, Request

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
_SECRET_FILE = DATA_DIR / ".sigmafm_secret"

WORKSPACE_HEADER = "x-sigma-workspace"
_WORKSPACE_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
DEFAULT_TOKEN_TTL_SEC = 6 * 60 * 60  # 6 hours


def _load_secret() -> bytes:
    env_secret = os.environ.get("SIGMAFM_SECRET", "").strip()
    if env_secret:
        return env_secret.encode("utf-8")
    if _SECRET_FILE.exists():
        raw = _SECRET_FILE.read_text(encoding="utf-8").strip()
        if raw:
            return raw.encode("utf-8")
    generated = secrets.token_hex(32)
    try:
        _SECRET_FILE.write_text(generated, encoding="utf-8")
    except OSError:
        pass
    return generated.encode("utf-8")


_SIGNING_SECRET = _load_secret()


def is_valid_workspace_id(value: str | None) -> bool:
    return bool(value and _WORKSPACE_RE.match(value.strip()))


def require_workspace_id(request: Request) -> str:
    """Extract and validate the caller's private workspace ID from header."""
    raw = request.headers.get(WORKSPACE_HEADER, "").strip()
    if not is_valid_workspace_id(raw):
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid private workspace token (X-Sigma-Workspace).",
        )
    return raw


def sign_asset_token(
    resource: str,
    owner_id: str,
    ttl_sec: int = DEFAULT_TOKEN_TTL_SEC,
) -> str:
    """Create an HMAC-SHA256 expiring token bound to a specific resource and owner."""
    exp = int(time.time()) + max(60, ttl_sec)
    payload = f"{resource}|{owner_id}|{exp}".encode("utf-8")
    sig = hmac.new(_SIGNING_SECRET, payload, hashlib.sha256).hexdigest()[:32]
    return f"{exp}.{sig}"


def verify_asset_token(token: str | None, resource: str, owner_id: str = "") -> bool:
    """Verify an expiring resource token. Returns True only if valid and unexpired."""
    if not token or "." not in token:
        return False
    exp_str, sig = token.split(".", 1)
    try:
        exp = int(exp_str)
    except ValueError:
        return False
    if exp < int(time.time()):
        return False
    payload = f"{resource}|{owner_id}|{exp}".encode("utf-8")
    expected = hmac.new(_SIGNING_SECRET, payload, hashlib.sha256).hexdigest()[:32]
    return hmac.compare_digest(sig, expected)


def sign_url(path: str, resource: str, owner_id: str) -> str:
    """Append a signed ?token=... query parameter to an API asset path."""
    token = sign_asset_token(resource, owner_id)
    sep = "&" if "?" in path else "?"
    return f"{path}{sep}token={token}"
