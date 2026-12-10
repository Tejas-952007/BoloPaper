# BoloPaper — Math-Aware PDF to Audiobook Studio

BoloPaper converts math-heavy PDFs, research papers, and full 100+ page textbooks into natural, listenable audiobooks. It translates LaTeX and Unicode mathematical notation into spoken English, detects book chapters, generates word-level audio timings for live reading sync, and renders a synchronized PDF reader alongside an album-style audiobook library.

---

## Features

- **Math-Aware LaTeX-to-Speech Engine (`backend/app/latex_to_speech.py`)**
  - Converts fractions (`\frac`), roots (`\sqrt`), Greek letters, integrals, summations, limits, relations, and Unicode math symbols (`∠`, `°`, `△`, `⊥`, `∥`, `≅`, `∴`, `∵`, etc.) into clear spoken English.
  - Interactive **LaTeX Translator Playground** (`LatexPlayground.tsx`) with live KaTeX preview and instant speech synthesis.
- **Full-Book Background Audiobook Jobs (`backend/app/jobs.py`)**
  - Handles large PDFs (100+ pages, up to 50 MB) using FastAPI `BackgroundTasks` with concurrent page synthesis (`asyncio.Semaphore(3)`).
  - SQLite-backed job persistence (`backend/data/jobs.db`) with automatic stale-job recovery on server restart and **page-level SHA-256 MP3 caching** so retries resume without re-synthesizing completed pages.
  - Sentence-boundary text chunking (`chunk_text`) that preserves decimals (`3.14`), abbreviations (`Fig. 2`, `e.g.`), and Devanagari danda (`।`).
- **Automatic Chapter Detection (`backend/app/pdf_engine.py`)**
  - Extracts chapters from PDF Table of Contents (`doc.get_toc()`), falls back to English/Marathi/Hindi heading patterns (`Chapter`, `Unit`, `प्रकरण`, `पाठ`), or groups into fixed-page parts.
  - Stitches per-page MP3s into chapter-level audiobooks with cumulative timing sidecars.
- **Pocket-FM Style Audiobook Library & Synced PDF Reader (`AudiobookAlbum.tsx`, `PdfHighlightViewer.tsx`)**
  - Album view with chapter playlists, playback speed (`1x`, `1.25x`, `1.5x`), 15s skip controls, precision scrub bar (`SeekBar.tsx`), and live frequency waveform (`AudioWaveform.tsx`).
  - **Word-Level Highlight Sync**: Click any word in the spoken transcript to seek audio; active words highlight and auto-scroll in sync with `edge-tts` `WordBoundary` timings.
  - **Synced PDF Viewer**: View the actual PDF page side-by-side with zoom controls, page navigation, and active line/page tracking (`Follow Audio`).
  - **Voice Switching**: Re-voice any saved audiobook into another neural voice (e.g., `en-US-AriaNeural`, `mr-IN-AarohiNeural`, etc.).
- **Document Analytics & Clarity Benchmark (`AnalyticsSection.tsx`)**
  - Inspect per-page word counts, math density, extracted equations, and benchmark comparisons (with explicit attribution for external MathReader arXiv `2501.07088` figures).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS v4, Framer Motion, KaTeX, Recharts, Lucide Icons |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, PyMuPDF (`pymupdf`), `edge-tts`, SQLite (`sqlite3`) |

---

## Project Structure

```text
Repo58/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, routes, chunking, TTS & audio stitching
│   │   ├── jobs.py              # SQLite job queue & stale job recovery
│   │   ├── pdf_engine.py        # PyMuPDF text/math extraction, layout & chapter detection
│   │   └── latex_to_speech.py   # LaTeX & Unicode math to spoken English converter
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   └── components/
│   │       ├── Navbar.tsx
│   │       ├── HeroWindow.tsx
│   │       ├── LiveStudio.tsx
│   │       ├── AudiobookJobPanel.tsx
│   │       ├── AudiobookAlbum.tsx
│   │       ├── PdfHighlightViewer.tsx
│   │       ├── LatexPlayground.tsx
│   │       ├── AnalyticsSection.tsx
│   │       ├── AudioWaveform.tsx
│   │       ├── SeekBar.tsx
│   │       └── MathText.tsx
│   ├── package.json
│   └── vite.config.ts           # Proxies /api -> http://127.0.0.1:8000 in dev
└── .gitignore
```

---

## Local Setup & Running

### 1. Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser (or `npm run dev -- --host 0.0.0.0 --port 5173` to test from a mobile phone on the same Wi-Fi network).

---

## Key API Endpoints

- `GET /api/health` — Health check
- `GET /api/voices` — Available `edge-tts` voices
- `POST /api/analyze-pdf` — Quick page-by-page analysis & math extraction (up to 12 pages)
- `POST /api/translate-latex` — Convert LaTeX expression to spoken English
- `POST /api/tts` — Synthesize single text/equation snippet to MP3
- `POST /api/jobs/audiobook` — Start background full-book synthesis job (up to 50 MB PDF)
- `GET /api/jobs` — List all saved audiobook jobs
- `GET /api/jobs/{job_id}` — Poll job progress, status, and detected chapters
- `POST /api/jobs/{job_id}/revoice` — Re-synthesize an existing book in a new voice
- `DELETE /api/jobs/{job_id}` — Delete a saved audiobook job
- `GET /api/jobs/{job_id}/pdf` & `GET /api/jobs/{job_id}/page/{page_num}/layout` — Serve PDF & page text layout for synced reading
- `GET /api/audio/{filename}` & `GET /api/timings/{filename}` — Stream MP3 audio and word-level timing JSON

---

## Deployment Guide (Vercel Frontend + Render Backend)

Because Vercel Serverless Functions have a 10–60s execution timeout, no persistent filesystem, and a 4.5 MB upload limit, BoloPaper splits deployment cleanly into two parts:

1. **Deploy the Backend on Render (Docker):**
   - Push this repo to GitHub and create a **Blueprint** (or Web Service) on [Render](https://render.com) pointing to `render.yaml` (`backend/Dockerfile`).
   - Your backend will live at `https://bolopaper-api.onrender.com` (or your chosen service URL) with `/api/health` health checks enabled.
   - *Tip:* On Render's free tier, the filesystem resets on redeploy/sleep; upgrade to a paid plan and uncomment the `disk:` block in `render.yaml` to persist `jobs.db` and MP3 caches permanently.

2. **Deploy the Frontend on Vercel:**
   - Import the repo in [Vercel](https://vercel.com) with **Root Directory** set to `frontend` (`Framework Preset: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
   - `frontend/vercel.json` automatically rewrites `/api/:path*` to `https://bolopaper-api.onrender.com/api/:path*` (update that URL in `frontend/vercel.json` if your Render service has a different name).

