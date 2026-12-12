"""FastAPI backend for SigmaFM — Math-Aware PDF to Audiobook & AI Study Studio."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any, AsyncIterator

import edge_tts
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from .auth import (
    confirm_password_reset,
    extract_bearer_token,
    get_authenticated_user,
    get_public_creator_profile,
    init_auth_db,
    login_user,
    register_user,
    request_password_reset,
    require_authenticated_user,
    revoke_session,
)
from .ai_studio import (
    answer_question,
    build_podcast_script,
    build_study_pack,
    classify_document,
    understand_snippet,
)
from .jobs import (
    create_job,
    delete_job,
    get_job,
    init_db,
    list_jobs,
    list_public_creators,
    list_public_jobs,
    list_public_jobs_by_owner,
    recover_stale_jobs,
    report_public_job,
    set_job_visibility,
    update_job,
)
from .latex_to_speech import simulate_naive_reader, translate_text_with_math
from .pdf_engine import _PYMUPDF_LOCK, analyze_pdf_bytes, extract_all_pages_with_stats
from .security import (
    require_workspace_id,
    sign_url,
    verify_asset_token,
)

BASE_DIR = Path(__file__).resolve().parent.parent
AUDIO_CACHE_DIR = BASE_DIR / "audio_cache"
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
PAGES_CACHE_DIR = BASE_DIR / "data" / "pages"
PAGES_CACHE_DIR.mkdir(parents=True, exist_ok=True)
PDF_STORE_DIR = BASE_DIR / "data" / "pdfs"
PDF_STORE_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_VOICES = {
    "en-US-AriaNeural": "Aria (US English, Natural)",
    "en-US-GuyNeural": "Guy (US English, Clear)",
    "en-IN-NeerjaNeural": "Neerja (Indian English)",
    "en-IN-PrabhatNeural": "Prabhat (Indian English)",
    "mr-IN-AarohiNeural": "Aarohi (Marathi)",
}

@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    init_auth_db()
    recover_stale_jobs()
    yield


app = FastAPI(
    title="SigmaFM API",
    description="SigmaFM — Math-Aware PDF to Audiobook, Podcast & Local RAG Study Studio",
    version="2.0.0",
    lifespan=lifespan,
)

_RAW_ORIGINS = os.environ.get("SIGMAFM_ALLOWED_ORIGINS", "").strip()
_ALLOWED_ORIGINS = [
    o.strip() for o in _RAW_ORIGINS.split(",") if o.strip()
] or [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "https://bolo-paper.vercel.app",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_origin_regex=r"^https://[a-zA-Z0-9-]+\.vercel\.app$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Sigma-Workspace"],
)

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,80}$")
_AUTH_HITS: dict[str, deque[float]] = defaultdict(deque)
_AUTH_RATE_LIMIT = 15
_AUTH_WINDOW_SEC = 60.0


@app.middleware("http")
async def add_security_headers(request: Request, call_next: Any) -> Response:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response


def _check_auth_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    bucket = _AUTH_HITS[ip]
    while bucket and now - bucket[0] > _AUTH_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= _AUTH_RATE_LIMIT:
        raise HTTPException(
            status_code=429,
            detail="Too many authentication attempts. Please wait a minute and try again.",
        )
    bucket.append(now)


def _validate_pdf_upload(filename: str | None, pdf_bytes: bytes) -> None:
    if not filename or not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Please upload a valid .pdf file")
    if len(pdf_bytes) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="PDF must be under 50 MB")
    if not pdf_bytes.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Uploaded file is not a valid PDF document")


class TranslateRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=12000)


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=8000)
    voice: str = Field(default="en-US-AriaNeural")
    rate: str = Field(default="+0%")


class RevoiceRequest(BaseModel):
    voice: str = Field(default="en-US-AriaNeural")
    rate: str = Field(default="+0%")


class AudiobookRequest(BaseModel):
    pages: list[str] = Field(..., min_length=1, max_length=30)
    voice: str = Field(default="en-US-AriaNeural")
    rate: str = Field(default="+0%")
    title: str = Field(default="sigmafm-audiobook")


class AskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=600)
    history: list[dict[str, str]] = Field(default_factory=list, max_length=12)
    start_page: int | None = Field(default=None, ge=1)
    end_page: int | None = Field(default=None, ge=1)
    chapter_title: str | None = Field(default=None, max_length=160)


class PodcastRequest(BaseModel):
    start_page: int = Field(default=1, ge=1)
    end_page: int | None = Field(default=None, ge=1)
    rate: str = Field(default="+0%")


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    username: str | None = Field(default=None, max_length=30)
    email: str = Field(..., min_length=3, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=160)
    password: str = Field(..., min_length=1, max_length=128)


class VisibilityRequest(BaseModel):
    visibility: str = Field(..., pattern="^(private|public|unlisted)$")
    confirmed_rights: bool = Field(default=False)
    category: str | None = Field(default=None, max_length=40)


class ReportRequest(BaseModel):
    reason: str = Field(..., min_length=2, max_length=200)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=160)


class ResetPasswordRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=160)
    reset_code: str = Field(..., min_length=4, max_length=16)
    new_password: str = Field(..., min_length=6, max_length=128)


class UnderstandRequest(BaseModel):
    text: str = Field(..., min_length=2, max_length=2000)


def _resolve_owner_id(request: Request) -> str:
    """Prefer authenticated user account ID; fall back to device workspace header."""
    user = get_authenticated_user(request)
    if user is not None:
        return f"user_{user['id']}"
    return require_workspace_id(request)


@app.post("/api/auth/register")
def auth_register(req: RegisterRequest, request: Request) -> dict[str, Any]:
    _check_auth_rate_limit(request)
    user, token = register_user(req.name, req.email, req.password, username=req.username)
    return {"user": user, "token": token}


@app.post("/api/auth/login")
def auth_login(req: LoginRequest, request: Request) -> dict[str, Any]:
    _check_auth_rate_limit(request)
    user, token = login_user(req.email, req.password)
    return {"user": user, "token": token}


@app.get("/api/auth/me")
def auth_me(request: Request) -> dict[str, Any]:
    return {"user": require_authenticated_user(request)}


@app.post("/api/auth/logout")
def auth_logout(request: Request) -> dict[str, str]:
    revoke_session(extract_bearer_token(request))
    return {"status": "signed_out"}


@app.post("/api/auth/forgot-password")
def auth_forgot_password(req: ForgotPasswordRequest, request: Request) -> dict[str, Any]:
    _check_auth_rate_limit(request)
    return request_password_reset(req.email)


@app.post("/api/auth/reset-password")
def auth_reset_password(req: ResetPasswordRequest, request: Request) -> dict[str, str]:
    _check_auth_rate_limit(request)
    return confirm_password_reset(req.email, req.reset_code, req.new_password)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/voices")
def list_voices() -> list[dict[str, str]]:
    return [{"id": k, "label": v} for k, v in ALLOWED_VOICES.items()]


@app.post("/api/analyze-pdf")
async def analyze_pdf(file: UploadFile = File(...)) -> dict:
    pdf_bytes = await file.read()
    _validate_pdf_upload(file.filename, pdf_bytes)
    return analyze_pdf_bytes(pdf_bytes, file.filename or "document.pdf")


@app.post("/api/translate-latex")
def translate_latex(req: TranslateRequest) -> dict:
    spoken, segments = translate_text_with_math(req.text)
    return {
        "original": req.text,
        "naive_broken": simulate_naive_reader(req.text),
        "spoken": spoken,
        "segments": [asdict(s) for s in segments],
    }


ABBREVIATIONS = {
    "fig", "figs", "eq", "eqs", "e.g", "i.e", "etc", "vs", "no",
    "dr", "mr", "mrs", "ms", "prof", "sec", "ch", "vol", "pp",
    "approx", "cf", "ex",
}
OPENING_PUNCT = {'"', "'", "“", "‘", "(", "[", "{"}


def _split_sentences(text: str) -> list[str]:
    sentences: list[str] = []
    n = len(text)
    start = 0

    for i, ch in enumerate(text):
        if ch == "\n":
            part = text[start:i].strip()
            if part:
                sentences.append(part)
            start = i + 1
            continue

        if ch in ("?", "!", "।"):
            if i + 1 == n or text[i + 1].isspace():
                part = text[start : i + 1].strip()
                if part:
                    sentences.append(part)
                start = i + 1
            continue

        if ch == ".":
            if i + 1 < n and not text[i + 1].isspace():
                continue

            j = i - 1
            while j >= start and not text[j].isspace() and text[j] not in OPENING_PUNCT:
                j -= 1
            token = text[j + 1 : i]
            if token.lower() in ABBREVIATIONS or (len(token) == 1 and token.isupper()):
                continue

            k = i + 1
            while k < n and text[k].isspace():
                k += 1
            if k < n:
                nxt = text[k]
                is_devanagari = "\u0900" <= nxt <= "\u097f"
                if not (nxt.isupper() or is_devanagari or nxt in OPENING_PUNCT):
                    continue

            part = text[start : i + 1].strip()
            if part:
                sentences.append(part)
            start = i + 1

    tail = text[start:].strip()
    if tail:
        sentences.append(tail)
    return sentences


def chunk_text(text: str, max_chars: int = 3000) -> list[str]:
    """Split text on sentence boundaries without cutting math-spoken phrases mid-sentence."""
    cleaned = text.strip()
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    sentences = _split_sentences(cleaned)
    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for sent in sentences:
        if len(sent) > max_chars:
            if current:
                chunks.append(" ".join(current))
                current = []
                current_len = 0
            rem = sent
            while len(rem) > max_chars:
                window = rem[: max_chars + 1]
                split_at = -1
                for sep in (", ", "; "):
                    idx = window.rfind(sep)
                    if idx > 0:
                        split_at = max(split_at, idx + 1)
                if split_at <= 0:
                    idx = window.rfind(" ")
                    if idx > 0:
                        split_at = idx
                if split_at <= 0:
                    next_space = rem.find(" ", max_chars)
                    split_at = next_space if next_space > 0 else len(rem)
                piece = rem[:split_at].strip()
                if piece:
                    chunks.append(piece)
                rem = rem[split_at:].strip()
            if rem:
                chunks.append(rem)
            continue

        add_len = len(sent) + (1 if current else 0)
        if current and current_len + add_len > max_chars:
            chunks.append(" ".join(current))
            current = [sent]
            current_len = len(sent)
        else:
            current.append(sent)
            current_len += add_len

    if current:
        chunks.append(" ".join(current))
    return chunks


def mp3_duration(path: Path) -> float:
    """Estimate MP3 duration in seconds from file size at 48 kbps."""
    return path.stat().st_size * 8 / 48000


async def _synthesize_cached_with_timings(
    text: str, voice: str, rate: str
) -> tuple[Path, list[dict[str, Any]]]:
    """Synthesize text (chunked on sentence boundaries) to cached MP3 + shifted timings."""
    cache_key = hashlib.sha256(f"{text}|{voice}|{rate}".encode()).hexdigest()[:20]
    mp3_path = AUDIO_CACHE_DIR / f"{cache_key}.mp3"
    timings_path = AUDIO_CACHE_DIR / f"{cache_key}.timings.json"

    if mp3_path.exists():
        timings: list[dict[str, Any]] = []
        if timings_path.exists():
            timings = json.loads(timings_path.read_text(encoding="utf-8"))
        return mp3_path, timings

    text_chunks = chunk_text(text, max_chars=3000)
    all_audio: list[bytes] = []
    all_timings: list[dict[str, Any]] = []
    offset_sec = 0.0

    for part in text_chunks:
        communicate = edge_tts.Communicate(
            part, voice=voice, rate=rate, boundary="WordBoundary"
        )
        part_audio: list[bytes] = []
        part_timings: list[dict[str, Any]] = []
        async for chunk in communicate.stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                data = chunk.get("data")
                if isinstance(data, bytes):
                    part_audio.append(data)
            elif ctype == "WordBoundary":
                offset = int(chunk.get("offset", 0))
                dur = int(chunk.get("duration", 0))
                start = round(offset / 10_000_000, 4)
                end = round((offset + dur) / 10_000_000, 4)
                part_timings.append(
                    {"word": str(chunk.get("text", "")), "start": start, "end": end}
                )

        all_audio.extend(part_audio)
        for t in part_timings:
            all_timings.append(
                {
                    "word": t["word"],
                    "start": round(float(t["start"]) + offset_sec, 4),
                    "end": round(float(t["end"]) + offset_sec, 4),
                }
            )
        part_dur = sum(len(b) for b in part_audio) * 8 / 48000
        offset_sec += part_dur

    mp3_path.write_bytes(b"".join(all_audio))
    timings_path.write_text(json.dumps(all_timings), encoding="utf-8")
    return mp3_path, all_timings


@app.post("/api/tts")
async def synthesize_tts(req: TtsRequest, request: Request) -> dict[str, str]:
    owner_id = request.headers.get("x-sigma-workspace", "").strip()
    voice = req.voice if req.voice in ALLOWED_VOICES else "en-US-AriaNeural"
    try:
        out_file, _ = await _synthesize_cached_with_timings(req.text, voice, req.rate)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail=f"Neural TTS synthesis failed (check network): {exc}",
        ) from exc

    return {
        "audio_url": sign_url(f"/api/audio/{out_file.name}", out_file.name, owner_id or "public"),
        "voice": voice,
    }


@app.post("/api/audiobook")
async def synthesize_full_audiobook(req: AudiobookRequest, request: Request) -> dict:
    """Synthesize all pages concurrently and stitch into one downloadable MP3 audiobook."""
    owner_id = _resolve_owner_id(request)
    voice = req.voice if req.voice in ALLOWED_VOICES else "en-US-AriaNeural"
    joined_sig = "|".join(req.pages)
    cache_key = hashlib.sha256(f"BOOK|{joined_sig}|{voice}|{req.rate}".encode()).hexdigest()[:20]
    safe_title = "".join(c if c.isalnum() or c in "-_" else "-" for c in req.title)[:40].strip("-") or "audiobook"
    out_file = AUDIO_CACHE_DIR / f"{safe_title}-{cache_key}.mp3"

    if not out_file.exists():
        sem = asyncio.Semaphore(3)

        async def _synth_chunk(_idx: int, text: str) -> bytes:
            clean = text.strip()
            if not clean:
                return b""
            async with sem:
                mp3_path, _ = await _synthesize_cached_with_timings(clean, voice, req.rate)
            return mp3_path.read_bytes()

        try:
            chunks = await asyncio.gather(
                *(_synth_chunk(i, page_text) for i, page_text in enumerate(req.pages))
            )
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=502,
                detail=f"Full audiobook synthesis failed: {exc}",
            ) from exc

        out_file.write_bytes(b"".join(chunks))

    size_kb = round(out_file.stat().st_size / 1024, 1)
    return {
        "audio_url": sign_url(f"/api/audio/{out_file.name}", out_file.name, owner_id),
        "filename": out_file.name,
        "pages_included": len(req.pages),
        "size_kb": size_kb,
    }


@app.get("/api/audio/{filename}")
def get_audio(filename: str, token: str | None = Query(default=None)) -> FileResponse:
    safe_name = Path(filename).name
    if not token or "." not in token:
        raise HTTPException(status_code=403, detail="Signed audio token required")
    target = AUDIO_CACHE_DIR / safe_name
    if not target.exists():
        raise HTTPException(status_code=404, detail="Audio clip not found")
    # Verify token against either the owning workspace or public clip scope
    owner_hint = target.with_suffix(".owner").read_text(encoding="utf-8").strip() if target.with_suffix(".owner").exists() else ""
    valid = (
        (owner_hint and verify_asset_token(token, safe_name, owner_hint))
        or verify_asset_token(token, safe_name, "public")
        or (not owner_hint and verify_asset_token(token, safe_name, ""))
    )
    if not valid:
        raise HTTPException(status_code=403, detail="Invalid or expired audio token")
    return FileResponse(target, media_type="audio/mpeg", filename=safe_name)


@app.get("/api/timings/{audio_filename}")
def get_timings(
    audio_filename: str,
    request: Request,
    token: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    safe_stem = Path(audio_filename).stem
    audio_name = f"{safe_stem}.mp3"
    target = AUDIO_CACHE_DIR / f"{safe_stem}.timings.json"
    if not target.exists():
        raise HTTPException(status_code=404, detail="Timings not found")
    owner_file = AUDIO_CACHE_DIR / f"{safe_stem}.owner"
    owner_id = owner_file.read_text(encoding="utf-8").strip() if owner_file.exists() else ""
    auth_user = get_authenticated_user(request)
    caller_id = f"user_{auth_user['id']}" if auth_user is not None else request.headers.get("x-sigma-workspace", "").strip()
    if owner_id:
        allowed = (caller_id and caller_id == owner_id) or verify_asset_token(token, audio_name, owner_id)
        if not allowed:
            raise HTTPException(status_code=403, detail="Forbidden timings access")
    return json.loads(target.read_text(encoding="utf-8"))


async def _run_audiobook_job(
    job_id: str,
    spoken_pages: list[str],
    chapters: list[dict[str, Any]],
    voice: str,
    rate: str,
    title: str,
    page_meta: list[dict[str, Any]] | None = None,
) -> None:
    """Background worker: synthesize all pages (with retries + cache) and stitch chapters."""
    total_pages = len(spoken_pages)
    update_job(job_id, status="running", progress=0, done_pages=0, total_pages=total_pages)

    sem = asyncio.Semaphore(3)
    done_count = 0
    lock = asyncio.Lock()
    page_results: dict[int, tuple[bytes, list[dict[str, Any]], float]] = {}
    completed_indices: set[int] = set()
    skipped_pages: list[int] = []

    def _build_live_analytics() -> dict[str, Any]:
        if not page_meta:
            return {}
        ordered = sorted(completed_indices)
        total_words = sum(int(page_meta[i]["words"]) for i in ordered)
        total_math = sum(int(page_meta[i]["math_segments"]) for i in ordered)
        total_segs = sum(int(page_meta[i]["total_segments"]) for i in ordered) or 1
        page_stats = [
            {
                "page": page_meta[i]["page"],
                "words": page_meta[i]["words"],
                "math_segments": page_meta[i]["math_segments"],
            }
            for i in ordered
        ]
        densest = sorted(
            page_stats,
            key=lambda x: (int(x["math_segments"]), int(x["words"])),
            reverse=True,
        )[:5]
        return {
            "processed_pages": len(ordered),
            "total_words": total_words,
            "math_segments": total_math,
            "formula_density_pct": round((total_math / total_segs) * 100, 1),
            "estimated_minutes": round(max(total_words / 150.0, 0.2), 1),
            "avg_words_per_page": round(total_words / max(len(ordered), 1), 1),
            "densest_pages": densest,
            "page_stats": page_stats,
        }

    async def _process_page(page_idx: int, text: str) -> None:
        nonlocal done_count
        clean = text.strip()
        if not clean:
            page_results[page_idx] = (b"", [], 0.0)
        else:
            last_exc: Exception | None = None
            success = False
            for attempt in range(3):
                try:
                    async with sem:
                        mp3_path, timings = await _synthesize_cached_with_timings(
                            clean, voice, rate
                        )
                    audio_bytes = mp3_path.read_bytes()
                    dur = mp3_duration(mp3_path)
                    page_results[page_idx] = (audio_bytes, timings, dur)
                    success = True
                    break
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    if attempt < 2:
                        await asyncio.sleep(1.0 * (attempt + 1))
            if not success:
                skipped_pages.append(page_idx + 1)
                page_results[page_idx] = (b"", [], 0.0)
                _ = last_exc

        async with lock:
            done_count += 1
            completed_indices.add(page_idx)
            pct = int((done_count / max(total_pages, 1)) * 95)
            live_stats = _build_live_analytics()
            update_job(
                job_id,
                done_pages=done_count,
                progress=pct,
                result={"live_analytics": live_stats} if live_stats else None,
            )

    try:
        await asyncio.gather(
            *(_process_page(i, page_text) for i, page_text in enumerate(spoken_pages))
        )

        safe_title = (
            "".join(c if c.isalnum() or c in "-_" else "-" for c in title)[:32].strip("-")
            or "audiobook"
        )
        chapter_outputs: list[dict[str, Any]] = []

        for ch_idx, ch in enumerate(chapters, start=1):
            start_p = int(ch["start_page"])
            end_p = int(ch["end_page"])
            ch_bytes: list[bytes] = []
            ch_timings: list[dict[str, Any]] = []
            offset_sec = 0.0

            for p_num in range(start_p, end_p + 1):
                p_bytes, p_timings, p_dur = page_results.get(p_num - 1, (b"", [], 0.0))
                if p_bytes:
                    ch_bytes.append(p_bytes)
                for t in p_timings:
                    ch_timings.append(
                        {
                            "word": t["word"],
                            "start": round(float(t["start"]) + offset_sec, 4),
                            "end": round(float(t["end"]) + offset_sec, 4),
                            "page": p_num,
                        }
                    )
                offset_sec += p_dur

            ch_filename = f"{safe_title}-{job_id[:8]}-ch{ch_idx}.mp3"
            ch_path = AUDIO_CACHE_DIR / ch_filename
            ch_path.write_bytes(b"".join(ch_bytes))
            (AUDIO_CACHE_DIR / f"{ch_path.stem}.timings.json").write_text(
                json.dumps(ch_timings), encoding="utf-8"
            )
            job_row = get_job(job_id)
            if job_row and job_row.get("owner_id"):
                ch_path.with_suffix(".owner").write_text(
                    str(job_row["owner_id"]), encoding="utf-8"
                )

            chapter_outputs.append(
                {
                    "title": ch["title"],
                    "start_page": start_p,
                    "end_page": end_p,
                    "audio_url": f"/api/audio/{ch_filename}",
                    "duration_sec": round(offset_sec, 1),
                }
            )

        update_job(
            job_id,
            status="done",
            progress=100,
            done_pages=total_pages,
            result={
                "chapters": chapter_outputs,
                "skipped_pages": sorted(skipped_pages),
                "live_analytics": _build_live_analytics(),
            },
        )
    except Exception as exc:  # noqa: BLE001
        update_job(job_id, status="failed", error=str(exc))


@app.post("/api/jobs/audiobook")
async def start_audiobook_job(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    voice: str = Form("en-US-AriaNeural"),
    rate: str = Form("+0%"),
) -> dict[str, str]:
    owner_id = _resolve_owner_id(request)
    pdf_bytes = await file.read()
    _validate_pdf_upload(file.filename, pdf_bytes)

    chosen_voice = voice if voice in ALLOWED_VOICES else "en-US-AriaNeural"
    spoken_pages, chapters, page_meta, full_pages = await run_in_threadpool(
        extract_all_pages_with_stats, pdf_bytes
    )
    if not spoken_pages:
        raise HTTPException(status_code=400, detail="PDF contains no readable pages")

    book_title = file.filename.rsplit(".", 1)[0]
    job_id = str(uuid.uuid4())
    classification = classify_document(book_title, full_pages)
    (PDF_STORE_DIR / f"{job_id}.pdf").write_bytes(pdf_bytes)
    (PAGES_CACHE_DIR / f"{job_id}.json").write_text(
        json.dumps(full_pages), encoding="utf-8"
    )
    create_job(
        job_id,
        total_pages=len(spoken_pages),
        voice=chosen_voice,
        rate=rate,
        title=book_title,
        owner_id=owner_id,
        visibility="private",
        category=classification["category"],
    )
    background_tasks.add_task(
        _run_audiobook_job,
        job_id,
        spoken_pages,
        chapters,
        chosen_voice,
        rate,
        book_title,
        page_meta,
    )
    return {"job_id": job_id}


def _require_owned_job(job_id: str, owner_id: str) -> dict[str, Any]:
    if not _SAFE_ID_RE.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job identifier")
    job = get_job(job_id, owner_id=owner_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


def _verify_job_asset_access(
    job_id: str,
    request: Request,
    token: str | None,
    resource_prefix: str,
) -> dict[str, Any]:
    auth_user = get_authenticated_user(request)
    if auth_user is not None:
        return _require_owned_job(job_id, f"user_{auth_user['id']}")
    hdr_ws = request.headers.get("x-sigma-workspace", "").strip()
    if hdr_ws:
        return _require_owned_job(job_id, hdr_ws)
    job = get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    owner_id = str(job.get("owner_id", ""))
    if not verify_asset_token(token, f"{resource_prefix}:{job_id}", owner_id):
        raise HTTPException(status_code=403, detail="Unauthorized asset access")
    return job


def _optional_caller_id(request: Request) -> str:
    auth_user = get_authenticated_user(request)
    if auth_user is not None:
        return f"user_{auth_user['id']}"
    ws = request.headers.get("x-sigma-workspace", "").strip()
    return ws


def _require_readable_job(job_id: str, request: Request) -> tuple[dict[str, Any], bool]:
    """Allow owner access to any job, or read-only access to public/unlisted jobs."""
    if not _SAFE_ID_RE.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job identifier")
    job = get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    caller_id = _optional_caller_id(request)
    is_owner = bool(caller_id and caller_id == str(job.get("owner_id", "")))
    visibility = str(job.get("visibility", "private"))
    if is_owner or visibility in {"public", "unlisted"}:
        return job, is_owner
    raise HTTPException(status_code=404, detail="Job not found")


def _format_job_response(job: dict[str, Any], is_owner: bool = True) -> dict[str, Any]:
    owner_id = str(job.get("owner_id", ""))
    visibility = str(job.get("visibility", "private"))
    creator_id: str | None = None
    creator_name: str | None = None
    creator_username: str | None = None
    if visibility == "public" and owner_id.startswith("user_"):
        cid = owner_id.removeprefix("user_")
        prof = get_public_creator_profile(cid)
        if prof is not None:
            creator_id = prof["id"]
            creator_name = prof["name"]
            creator_username = prof["username"]
    result = job.get("result") or {}
    raw_chapters: list[dict[str, Any]] = result.get("chapters", [])
    chapters: list[dict[str, Any]] = []
    audio_available = False
    for ch in raw_chapters:
        ch_copy = dict(ch)
        raw_url = str(ch.get("audio_url", ""))
        ch_file = Path(raw_url.split("?", 1)[0]).name
        if ch_file:
            ch_copy["audio_url"] = sign_url(f"/api/audio/{ch_file}", ch_file, owner_id)
        chapters.append(ch_copy)
    if job["status"] == "done" and raw_chapters:
        first_url = str(raw_chapters[0].get("audio_url", "")).split("?", 1)[0]
        first_file = Path(first_url).name
        audio_available = bool(first_file and (AUDIO_CACHE_DIR / first_file).exists())
    pdf_available = (PDF_STORE_DIR / f"{Path(job['id']).name}.pdf").exists()
    pdf_url = (
        sign_url(f"/api/jobs/{job['id']}/pdf", f"pdf:{job['id']}", owner_id)
        if pdf_available
        else None
    )
    return {
        "job_id": job["id"],
        "title": job.get("title", "Untitled Book"),
        "visibility": visibility,
        "category": job.get("category", "General"),
        "is_owner": is_owner,
        "creator_id": creator_id,
        "creator_name": creator_name,
        "creator_username": creator_username,
        "status": job["status"],
        "progress": job["progress"],
        "done_pages": job["done_pages"],
        "total_pages": job["total_pages"],
        "voice": job["voice"],
        "rate": job["rate"],
        "error": job["error"],
        "created_at": job["created_at"],
        "chapters": chapters,
        "skipped_pages": result.get("skipped_pages", []),
        "live_analytics": result.get("live_analytics"),
        "audio_available": audio_available,
        "pdf_available": pdf_available,
        "pdf_url": pdf_url,
    }


@app.get("/api/public/jobs")
def list_public_library(
    request: Request,
    category: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    caller_id = _optional_caller_id(request)
    rows = list_public_jobs(limit=30, category=category)
    return [
        _format_job_response(j, is_owner=bool(caller_id and caller_id == str(j.get("owner_id", ""))))
        for j in rows
    ]


@app.get("/api/creators")
def list_creators() -> list[dict[str, Any]]:
    """Public creator directory (Spotify artist-style) — never exposes email or private books."""
    out: list[dict[str, Any]] = []
    for item in list_public_creators(limit=30):
        prof = get_public_creator_profile(item["user_id"])
        if prof is None:
            continue
        out.append(
            {
                "id": prof["id"],
                "name": prof["name"],
                "username": prof["username"],
                "joined_at": prof["created_at"],
                "book_count": item["book_count"],
                "total_pages": item["total_pages"],
            }
        )
    return out


@app.get("/api/creators/{creator_id}")
def get_creator_page(creator_id: str, request: Request) -> dict[str, Any]:
    """Creator profile page with ONLY their publicly shared audiobooks."""
    if not _SAFE_ID_RE.match(creator_id):
        raise HTTPException(status_code=400, detail="Invalid creator identifier")
    prof = get_public_creator_profile(creator_id)
    if prof is None:
        raise HTTPException(status_code=404, detail="Creator not found")
    caller_id = _optional_caller_id(request)
    owner_key = f"user_{creator_id}"
    books = [
        _format_job_response(j, is_owner=(caller_id == owner_key))
        for j in list_public_jobs_by_owner(owner_key, limit=30)
    ]
    return {
        "creator": {
            "id": prof["id"],
            "name": prof["name"],
            "username": prof["username"],
            "joined_at": prof["created_at"],
            "book_count": len(books),
            "total_pages": sum(int(b.get("total_pages", 0) or 0) for b in books),
        },
        "books": books,
    }


@app.patch("/api/jobs/{job_id}/visibility")
def update_job_visibility(
    job_id: str,
    req: VisibilityRequest,
    request: Request,
) -> dict[str, str]:
    owner_id = _resolve_owner_id(request)
    if not _SAFE_ID_RE.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job identifier")
    if req.visibility == "public" and not req.confirmed_rights:
        raise HTTPException(
            status_code=400,
            detail="Please confirm you own the rights or have permission before publishing publicly.",
        )
    if not set_job_visibility(
        job_id,
        owner_id,
        req.visibility,
        confirmed_rights=req.confirmed_rights,
        category=req.category,
    ):
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job_id": job_id, "visibility": req.visibility, "category": req.category or ""}


@app.post("/api/public/jobs/{job_id}/report")
def report_job_endpoint(
    job_id: str,
    req: ReportRequest,
    request: Request,
) -> dict[str, Any]:
    reporter_id = _optional_caller_id(request) or (request.client.host if request.client else "anon")
    if not _SAFE_ID_RE.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job identifier")
    res = report_public_job(job_id, reporter_id, req.reason)
    if not res["found"]:
        raise HTTPException(status_code=404, detail="Public document not found")
    return res


@app.post("/api/understand")
def understand_content(req: UnderstandRequest) -> dict[str, Any]:
    spoken, _ = translate_text_with_math(req.text)
    return understand_snippet(req.text, spoken_math=spoken)


@app.get("/api/jobs")
def list_audiobook_jobs(request: Request) -> list[dict[str, Any]]:
    owner_id = _resolve_owner_id(request)
    return [_format_job_response(j, is_owner=True) for j in list_jobs(limit=25, owner_id=owner_id)]


@app.get("/api/jobs/{job_id}")
def read_audiobook_job(job_id: str, request: Request) -> dict[str, Any]:
    job, is_owner = _require_readable_job(job_id, request)
    return _format_job_response(job, is_owner=is_owner)


@app.get("/api/jobs/{job_id}/page/{page_num}")
def read_job_page(job_id: str, page_num: int, request: Request) -> dict[str, Any]:
    owner_id = _resolve_owner_id(request)
    _require_owned_job(job_id, owner_id)
    pages_file = PAGES_CACHE_DIR / f"{Path(job_id).name}.json"
    if not pages_file.exists():
        raise HTTPException(status_code=404, detail="Page store not found for this job")
    all_pages: list[dict[str, Any]] = json.loads(pages_file.read_text(encoding="utf-8"))
    if page_num < 1 or page_num > len(all_pages):
        raise HTTPException(status_code=404, detail="Page out of range")
    return all_pages[page_num - 1]


@app.get("/api/jobs/{job_id}/pdf")
def read_job_pdf(
    job_id: str,
    request: Request,
    token: str | None = Query(default=None),
) -> FileResponse:
    _verify_job_asset_access(job_id, request, token, "pdf")
    pdf_file = PDF_STORE_DIR / f"{Path(job_id).name}.pdf"
    if not pdf_file.exists():
        raise HTTPException(status_code=404, detail="PDF file not stored for this job")
    return FileResponse(
        pdf_file,
        media_type="application/pdf",
        headers={"Content-Disposition": "inline"},
    )


@app.get("/api/jobs/{job_id}/page/{page_num}/layout")
def read_job_page_layout(
    job_id: str,
    page_num: int,
    request: Request,
) -> dict[str, Any]:
    import pymupdf

    owner_id = _resolve_owner_id(request)
    _require_owned_job(job_id, owner_id)
    pdf_file = PDF_STORE_DIR / f"{Path(job_id).name}.pdf"
    if not pdf_file.exists():
        raise HTTPException(status_code=404, detail="PDF file not stored for this job")
    with _PYMUPDF_LOCK:
        doc = pymupdf.open(pdf_file)
        if page_num < 1 or page_num > len(doc):
            doc.close()
            raise HTTPException(status_code=404, detail="Page out of range")
        page = doc[page_num - 1]
        rect = page.rect
        raw_words = page.get_text("words")
        doc.close()

    words = [
        {
            "x0": round(float(w[0]), 2),
            "y0": round(float(w[1]), 2),
            "x1": round(float(w[2]), 2),
            "y1": round(float(w[3]), 2),
            "text": str(w[4]),
        }
        for w in raw_words
    ]
    return {"width": round(float(rect.width), 2), "height": round(float(rect.height), 2), "words": words}


@app.get("/api/jobs/{job_id}/page/{page_num}/image")
def read_job_page_image(
    job_id: str,
    page_num: int,
    request: Request,
    token: str | None = Query(default=None),
) -> Response:
    import pymupdf

    _verify_job_asset_access(job_id, request, token, "pdf")
    pdf_file = PDF_STORE_DIR / f"{Path(job_id).name}.pdf"
    if not pdf_file.exists():
        raise HTTPException(status_code=404, detail="PDF preview not stored for this job")
    with _PYMUPDF_LOCK:
        doc = pymupdf.open(pdf_file)
        if page_num < 1 or page_num > len(doc):
            doc.close()
            raise HTTPException(status_code=404, detail="Page out of range")
        pix = doc[page_num - 1].get_pixmap(dpi=135)
        png_bytes = pix.tobytes("png")
        doc.close()
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=1800"},
    )


@app.post("/api/jobs/{job_id}/ask")
def ask_job_paper(
    job_id: str,
    req: AskRequest,
    request: Request,
) -> dict[str, Any]:
    """Local-first Exam Tutor RAG Q&A grounded in the uploaded PDF (optional chapter scope)."""
    _require_readable_job(job_id, request)
    pages_file = PAGES_CACHE_DIR / f"{Path(job_id).name}.json"
    if not pages_file.exists():
        raise HTTPException(status_code=404, detail="Page store not found for this job")
    all_pages: list[dict[str, Any]] = json.loads(pages_file.read_text(encoding="utf-8"))
    scoped_pages = all_pages
    if req.start_page is not None or req.end_page is not None:
        s_idx = max(1, req.start_page or 1) - 1
        e_idx = min(len(all_pages), req.end_page or len(all_pages))
        if s_idx < e_idx:
            scoped_pages = all_pages[s_idx:e_idx]
    res = answer_question(req.question, scoped_pages, history=req.history)
    if req.chapter_title:
        res["scope"] = req.chapter_title
    return res


@app.get("/api/jobs/{job_id}/study-pack")
def get_job_study_pack(
    job_id: str,
    request: Request,
    start_page: int = Query(default=1, ge=1),
    end_page: int | None = Query(default=None, ge=1),
) -> dict[str, Any]:
    """Generate summary bullets, formula cheat-sheet, flashcards, and MCQs locally."""
    job, _ = _require_readable_job(job_id, request)
    pages_file = PAGES_CACHE_DIR / f"{Path(job_id).name}.json"
    if not pages_file.exists():
        raise HTTPException(status_code=404, detail="Page store not found for this job")
    all_pages: list[dict[str, Any]] = json.loads(pages_file.read_text(encoding="utf-8"))
    return build_study_pack(
        str(job.get("title", "Document")),
        all_pages,
        start_page=start_page,
        end_page=end_page,
    )


@app.post("/api/jobs/{job_id}/podcast")
async def generate_job_podcast(
    job_id: str,
    req: PodcastRequest,
    request: Request,
) -> dict[str, Any]:
    """Synthesize a two-voice Host & Expert podcast episode from a chapter locally."""
    job, _ = _require_readable_job(job_id, request)
    owner_id = str(job.get("owner_id", ""))
    pages_file = PAGES_CACHE_DIR / f"{Path(job_id).name}.json"
    if not pages_file.exists():
        raise HTTPException(status_code=404, detail="Page store not found for this job")
    all_pages: list[dict[str, Any]] = json.loads(pages_file.read_text(encoding="utf-8"))
    script = build_podcast_script(
        str(job.get("title", "Document")),
        all_pages,
        start_page=req.start_page,
        end_page=req.end_page,
    )
    sig = hashlib.sha256(
        f"POD|{owner_id}|{job_id}|{req.start_page}|{req.end_page}|{req.rate}".encode()
    ).hexdigest()[:16]
    pod_filename = f"sigmafm-podcast-{job_id[:8]}-{sig}.mp3"
    pod_path = AUDIO_CACHE_DIR / pod_filename

    if not pod_path.exists():
        audio_parts: list[bytes] = []
        for turn in script:
            try:
                mp3_part, _ = await _synthesize_cached_with_timings(
                    turn["text"], turn["voice"], req.rate
                )
                audio_parts.append(mp3_part.read_bytes())
            except Exception as exc:  # noqa: BLE001
                raise HTTPException(
                    status_code=502,
                    detail=f"Podcast voice synthesis failed: {exc}",
                ) from exc
        pod_path.write_bytes(b"".join(audio_parts))
        pod_path.with_suffix(".owner").write_text(owner_id, encoding="utf-8")

    return {
        "title": f"{job.get('title', 'Document')} — Podcast",
        "engine": "sigmafm-local-podcast",
        "audio_url": sign_url(f"/api/audio/{pod_filename}", pod_filename, owner_id),
        "script": script,
    }


@app.delete("/api/jobs/{job_id}")
def remove_audiobook_job(job_id: str, request: Request) -> dict[str, str]:
    owner_id = _resolve_owner_id(request)
    if not delete_job(job_id, owner_id=owner_id):
        raise HTTPException(status_code=404, detail="Job not found")
    safe_id = Path(job_id).name
    (PAGES_CACHE_DIR / f"{safe_id}.json").unlink(missing_ok=True)
    (PDF_STORE_DIR / f"{safe_id}.pdf").unlink(missing_ok=True)
    return {"status": "deleted", "job_id": job_id}


@app.post("/api/jobs/{job_id}/revoice")
async def revoice_audiobook_job(
    job_id: str,
    req: RevoiceRequest,
    request: Request,
    background_tasks: BackgroundTasks,
) -> dict[str, str]:
    """Regenerate an existing book's chapters in a different voice without re-uploading."""
    owner_id = _resolve_owner_id(request)
    orig = _require_owned_job(job_id, owner_id)
    pages_file = PAGES_CACHE_DIR / f"{Path(job_id).name}.json"
    if not pages_file.exists():
        raise HTTPException(
            status_code=400,
            detail="Saved pages not found for this older job. Please re-upload the PDF in Studio.",
        )

    all_pages: list[dict[str, Any]] = json.loads(pages_file.read_text(encoding="utf-8"))
    spoken_pages = [str(p.get("spoken_text", "")) for p in all_pages]
    orig_chapters = (orig.get("result") or {}).get("chapters", [])
    chapters = [
        {
            "title": ch["title"],
            "start_page": ch["start_page"],
            "end_page": ch["end_page"],
        }
        for ch in orig_chapters
    ] or [{"title": "Part 1", "start_page": 1, "end_page": len(spoken_pages)}]

    page_meta = [
        {
            "page": f"P{int(p.get('page_number', idx + 1))}",
            "words": int(p.get("word_count", 0)),
            "math_segments": int(p.get("math_count", 0)),
            "total_segments": max(len(p.get("segments", [])), 1),
        }
        for idx, p in enumerate(all_pages)
    ]

    chosen_voice = req.voice if req.voice in ALLOWED_VOICES else "en-US-AriaNeural"
    book_title = str(orig.get("title", "Untitled Book"))
    new_job_id = str(uuid.uuid4())
    orig_pdf = PDF_STORE_DIR / f"{Path(job_id).name}.pdf"
    if orig_pdf.exists():
        (PDF_STORE_DIR / f"{new_job_id}.pdf").write_bytes(orig_pdf.read_bytes())
    (PAGES_CACHE_DIR / f"{new_job_id}.json").write_text(
        json.dumps(all_pages), encoding="utf-8"
    )
    create_job(
        new_job_id,
        total_pages=len(spoken_pages),
        voice=chosen_voice,
        rate=req.rate,
        title=book_title,
        owner_id=owner_id,
    )
    background_tasks.add_task(
        _run_audiobook_job,
        new_job_id,
        spoken_pages,
        chapters,
        chosen_voice,
        req.rate,
        book_title,
        page_meta,
    )
    return {"job_id": new_job_id}
