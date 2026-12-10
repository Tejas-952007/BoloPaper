"""SQLite-backed background job store for BoloPaper audiobook generation."""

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
                title TEXT NOT NULL DEFAULT 'Untitled Book',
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
        conn.commit()


def create_job(
    job_id: str,
    total_pages: int,
    voice: str,
    rate: str,
    title: str = "Untitled Book",
) -> None:
    """Insert a newly queued audiobook job."""
    now = datetime.now(timezone.utc).isoformat()
    clean_title = title.strip() or "Untitled Book"
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO jobs (id, title, status, progress, total_pages, done_pages, voice, rate, error, result_json, created_at)
            VALUES (?, ?, 'queued', 0, ?, 0, ?, ?, NULL, NULL, ?)
            """,
            (job_id, clean_title, total_pages, voice, rate, now),
        )
        conn.commit()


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


def get_job(job_id: str) -> dict[str, Any] | None:
    """Fetch a job record by ID, parsing result_json if present."""
    with _connect() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if row is None:
        return None
    return _hydrate_row(row)


def list_jobs(limit: int = 25) -> list[dict[str, Any]]:
    """List recent audiobook jobs ordered newest-first."""
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [_hydrate_row(r) for r in rows]


def delete_job(job_id: str) -> bool:
    """Delete a job record by ID. Returns True if a row was deleted."""
    with _connect() as conn:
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
