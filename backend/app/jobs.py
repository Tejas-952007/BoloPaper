"""SQLite-backed background job store for SigmaFM audiobook generation."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "jobs.db"


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create the jobs table if it does not exist and apply safe column migrations."""
    with _connect() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT 'Untitled Book',
                visibility TEXT NOT NULL DEFAULT 'private',
                category TEXT NOT NULL DEFAULT 'General',
                status TEXT NOT NULL,
                progress INTEGER NOT NULL DEFAULT 0,
                total_pages INTEGER NOT NULL DEFAULT 0,
                done_pages INTEGER NOT NULL DEFAULT 0,
                voice TEXT NOT NULL,
                rate TEXT NOT NULL,
                error TEXT,
                result_json TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(jobs)").fetchall()
        }
        if "title" not in cols:
            conn.execute(
                "ALTER TABLE jobs ADD COLUMN title TEXT NOT NULL DEFAULT 'Untitled Book'"
            )
        if "owner_id" not in cols:
            conn.execute(
                "ALTER TABLE jobs ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''"
            )
        if "visibility" not in cols:
            conn.execute(
                "ALTER TABLE jobs ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'"
            )
        if "category" not in cols:
            conn.execute(
                "ALTER TABLE jobs ADD COLUMN category TEXT NOT NULL DEFAULT 'General'"
            )
        if "confirmed_rights" not in cols:
            conn.execute(
                "ALTER TABLE jobs ADD COLUMN confirmed_rights INTEGER NOT NULL DEFAULT 0"
            )
        if "published_at" not in cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN published_at TEXT")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS content_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT NOT NULL,
                reporter_id TEXT NOT NULL,
                reason TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_reports_job ON content_reports(job_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_jobs_owner_created ON jobs(owner_id, created_at DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_jobs_visibility_created ON jobs(visibility, created_at DESC)"
        )
        conn.commit()


def create_job(
    job_id: str,
    total_pages: int,
    voice: str,
    rate: str,
    title: str = "Untitled Book",
    owner_id: str = "",
    visibility: str = "private",
    category: str = "General",
) -> None:
    """Insert a newly queued audiobook job scoped to owner_id."""
    now = datetime.now(timezone.utc).isoformat()
    clean_title = title.strip() or "Untitled Book"
    vis = visibility if visibility in {"private", "public", "unlisted"} else "private"
    clean_cat = category.strip() or "General"
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO jobs (id, owner_id, title, visibility, category, status, progress, total_pages, done_pages, voice, rate, error, result_json, created_at)
            VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, 0, ?, ?, NULL, NULL, ?)
            """,
            (job_id, owner_id, clean_title, vis, clean_cat, total_pages, voice, rate, now),
        )
        conn.commit()


def set_job_visibility(
    job_id: str,
    owner_id: str,
    visibility: str,
    confirmed_rights: bool = False,
    category: str | None = None,
) -> bool:
    """Update a job's visibility (and optional category) strictly if owned by owner_id."""
    if visibility not in {"private", "public", "unlisted"}:
        raise ValueError("Invalid visibility value")
    if visibility == "public" and not confirmed_rights:
        raise ValueError("Copyright ownership confirmation required to publish publicly")
    clean_cat = category.strip() if category and category.strip() else None
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        if visibility == "public":
            if clean_cat:
                cur = conn.execute(
                    "UPDATE jobs SET visibility = ?, category = ?, confirmed_rights = 1, published_at = ? WHERE id = ? AND owner_id = ?",
                    (visibility, clean_cat, now, job_id, owner_id),
                )
            else:
                cur = conn.execute(
                    "UPDATE jobs SET visibility = ?, confirmed_rights = 1, published_at = ? WHERE id = ? AND owner_id = ?",
                    (visibility, now, job_id, owner_id),
                )
        else:
            if clean_cat:
                cur = conn.execute(
                    "UPDATE jobs SET visibility = ?, category = ? WHERE id = ? AND owner_id = ?",
                    (visibility, clean_cat, job_id, owner_id),
                )
            else:
                cur = conn.execute(
                    "UPDATE jobs SET visibility = ? WHERE id = ? AND owner_id = ?",
                    (visibility, job_id, owner_id),
                )
        conn.commit()
        return cur.rowcount > 0


def report_public_job(job_id: str, reporter_id: str, reason: str) -> dict[str, Any]:
    """Record a content/copyright report; auto-hide to unlisted at 3 distinct reports."""
    now = datetime.now(timezone.utc).isoformat()
    clean_reason = reason.strip()[:200] or "Copyright / Policy Concern"
    with _connect() as conn:
        exists = conn.execute("SELECT id FROM jobs WHERE id = ? AND visibility = 'public'", (job_id,)).fetchone()
        if exists is None:
            return {"found": False, "reports": 0, "auto_hidden": False}
        dup = conn.execute(
            "SELECT id FROM content_reports WHERE job_id = ? AND reporter_id = ?",
            (job_id, reporter_id),
        ).fetchone()
        if dup is None:
            conn.execute(
                "INSERT INTO content_reports (job_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?)",
                (job_id, reporter_id, clean_reason, now),
            )
        count_row = conn.execute(
            "SELECT COUNT(DISTINCT reporter_id) AS cnt FROM content_reports WHERE job_id = ?",
            (job_id,),
        ).fetchone()
        total = int(count_row["cnt"]) if count_row else 0
        auto_hidden = False
        if total >= 3:
            conn.execute(
                "UPDATE jobs SET visibility = 'unlisted' WHERE id = ?",
                (job_id,),
            )
            auto_hidden = True
        conn.commit()
    return {"found": True, "reports": total, "auto_hidden": auto_hidden}


def list_public_jobs(limit: int = 30, category: str | None = None) -> list[dict[str, Any]]:
    """List ONLY explicitly public audiobook jobs for the Public Library."""
    with _connect() as conn:
        if category and category.lower() != "all":
            rows = conn.execute(
                "SELECT * FROM jobs WHERE visibility = 'public' AND lower(category) = lower(?) ORDER BY created_at DESC LIMIT ?",
                (category.strip(), limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE visibility = 'public' ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
    return [_hydrate_row(r) for r in rows]


def list_public_jobs_by_owner(owner_id: str, limit: int = 30) -> list[dict[str, Any]]:
    """List ONLY public audiobook jobs belonging to a specific creator."""
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM jobs WHERE owner_id = ? AND visibility = 'public' ORDER BY created_at DESC LIMIT ?",
            (owner_id, limit),
        ).fetchall()
    return [_hydrate_row(r) for r in rows]


def list_public_creators(limit: int = 30) -> list[dict[str, Any]]:
    """Return creators who have at least 1 public audiobook (no email/private fields)."""
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT owner_id, COUNT(*) AS book_count, SUM(total_pages) AS total_pages
            FROM jobs
            WHERE visibility = 'public' AND owner_id LIKE 'user_%'
            GROUP BY owner_id
            ORDER BY book_count DESC, total_pages DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [
        {
            "user_id": str(r["owner_id"]).removeprefix("user_"),
            "book_count": int(r["book_count"] or 0),
            "total_pages": int(r["total_pages"] or 0),
        }
        for r in rows
    ]


def update_job(
    job_id: str,
    *,
    status: str | None = None,
    progress: int | None = None,
    done_pages: int | None = None,
    total_pages: int | None = None,
    error: str | None = None,
    result: dict[str, Any] | None = None,
) -> None:
    """Update mutable fields on an existing job record."""
    updates: list[str] = []
    params: list[Any] = []
    if status is not None:
        updates.append("status = ?")
        params.append(status)
    if progress is not None:
        updates.append("progress = ?")
        params.append(progress)
    if done_pages is not None:
        updates.append("done_pages = ?")
        params.append(done_pages)
    if total_pages is not None:
        updates.append("total_pages = ?")
        params.append(total_pages)
    if error is not None:
        updates.append("error = ?")
        params.append(error)
    if result is not None:
        updates.append("result_json = ?")
        params.append(json.dumps(result))
    if not updates:
        return

    params.append(job_id)
    with _connect() as conn:
        conn.execute(f"UPDATE jobs SET {', '.join(updates)} WHERE id = ?", params)
        conn.commit()


def _hydrate_row(row: sqlite3.Row) -> dict[str, Any]:
    data = dict(row)
    raw_result = data.pop("result_json", None)
    data["result"] = json.loads(raw_result) if raw_result else None
    return data


def get_job(job_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    """Fetch a job record by ID, optionally enforcing strict owner_id match."""
    with _connect() as conn:
        if owner_id is not None:
            row = conn.execute(
                "SELECT * FROM jobs WHERE id = ? AND owner_id = ?",
                (job_id, owner_id),
            ).fetchone()
        else:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if row is None:
        return None
    return _hydrate_row(row)


def list_jobs(limit: int = 25, owner_id: str | None = None) -> list[dict[str, Any]]:
    """List recent audiobook jobs ordered newest-first, scoped by owner_id when given."""
    with _connect() as conn:
        if owner_id is not None:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
                (owner_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
    return [_hydrate_row(r) for r in rows]


def delete_job(job_id: str, owner_id: str | None = None) -> bool:
    """Delete a job record by ID, enforcing owner_id when given."""
    with _connect() as conn:
        if owner_id is not None:
            cur = conn.execute(
                "DELETE FROM jobs WHERE id = ? AND owner_id = ?",
                (job_id, owner_id),
            )
        else:
            cur = conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
        conn.commit()
        return cur.rowcount > 0


def recover_stale_jobs() -> int:
    """Mark any queued/running jobs left behind by a server restart as failed."""
    with _connect() as conn:
        cur = conn.execute(
            """
            UPDATE jobs
            SET status = 'failed', error = 'Server restarted, press Retry'
            WHERE status IN ('running', 'queued')
            """
        )
        conn.commit()
        return cur.rowcount


init_db()
