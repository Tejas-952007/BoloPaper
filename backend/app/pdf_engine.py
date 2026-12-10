"""PDF extraction and document analytics engine for MathReader."""

from __future__ import annotations

import re
import threading
from collections import Counter
from dataclasses import asdict, dataclass
from typing import Any

import pymupdf

from .latex_to_speech import translate_text_with_math

STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
    "have", "has", "had", "not", "but", "can", "will", "into", "such", "than",
    "then", "they", "them", "their", "these", "those", "which", "when", "where",
    "while", "using", "used", "use", "also", "more", "most", "only", "each",
    "both", "between", "through", "about", "because", "however", "therefore",
    "fig", "table", "section", "page", "arxiv", "et", "al",
}

PAPER_WER_BENCHMARK = [
    {"system": "Adobe Acrobat", "wer": 0.617, "note": "Traditional PDF reader"},
    {"system": "Microsoft Edge", "wer": 0.510, "note": "Read Aloud baseline"},
    {"system": "BoloPaper Engine", "wer": 0.281, "note": "LaTeX normalization + TTS"},
]


@dataclass
class PageResult:
    page_number: int
    raw_text: str
    spoken_text: str
    segments: list[dict[str, str]]
    word_count: int
    math_count: int


def _clean_pdf_text(raw: str) -> str:
    # Rejoin hyphenated line breaks common in two-column academic papers
    text = re.sub(r"-\n([a-z])", r"\1", raw)
    # Only drop a standalone 1-3 digit line if it is the first or last non-empty line
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if lines and re.fullmatch(r"\d{1,3}", lines[0]):
        lines = lines[1:]
    if lines and re.fullmatch(r"\d{1,3}", lines[-1]):
        lines = lines[:-1]
    return re.sub(r"\s+", " ", " ".join(lines)).strip()


_PYMUPDF_LOCK = threading.Lock()


def _count_syllables(word: str) -> int:
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 1
    if len(w) <= 3:
        return 1
    w = re.sub(r"(?:[^laeiouy]es|ed|[^laeiouy]e)$", "", w)
    w = re.sub(r"^y", "", w)
    groups = re.findall(r"[aeiouy]{1,2}", w)
    return max(1, len(groups))


def _readability_label(score: float) -> str:
    if score >= 70:
        return "Plain / Easy"
    if score >= 50:
        return "Standard Textbook"
    if score >= 30:
        return "Academic"
    return "Dense Technical"


def _compute_math_breakdown(raw_texts: list[str]) -> list[dict[str, int | str]]:
    joined = "\n".join(raw_texts)
    categories = [
        ("Equations & Relations (=, ≤, ≥, ≠)", len(re.findall(r"[=<>≤≥≠≈]|\\(?:leq|geq|neq|approx)\b", joined))),
        ("Powers & Subscripts (^, _, ², ³)", len(re.findall(r"[\^_²³]", joined))),
        ("Fractions & Roots (/, ÷, √)", len(re.findall(r"\\(?:frac|sqrt)\b|[÷√]", joined))),
        ("Greek & Constants (α..ω, π, Δ)", len(re.findall(r"[αβγδεθλμπσφωΔΣΠΩ]|\\(?:alpha|beta|gamma|delta|theta|lambda|pi|sigma|omega)\b", joined))),
        ("Calculus & Sums (∑, ∫, ∂, ∇)", len(re.findall(r"[∑∏∫∂∇]|\\(?:sum|int|lim|partial|nabla)\b", joined))),
        ("Geometry & Logic (∠, °, △, ∴)", len(re.findall(r"[∠°△⊥∥≅∼∴∵∀∃∈]", joined))),
    ]
    return [{"category": name, "count": cnt} for name, cnt in categories if cnt > 0]


def analyze_pdf_bytes(pdf_bytes: bytes, filename: str, max_pages: int = 12) -> dict:
    """Extract text, translate math segments, and compute document analytics."""
    with _PYMUPDF_LOCK:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        total_pages = len(doc)
        pages_to_process = min(total_pages, max_pages)

        raw_pages: list[str] = []
        for idx in range(pages_to_process):
            raw_pages.append(doc[idx].get_text("text"))
        doc.close()

    pages: list[PageResult] = []
    all_words: list[str] = []
    total_math = 0

    for idx, raw_page in enumerate(raw_pages):
        cleaned = _clean_pdf_text(raw_page)
        spoken, segments = translate_text_with_math(cleaned)

        words = re.findall(r"[a-zA-Z]{3,}", cleaned.lower())
        all_words.extend(w for w in words if w not in STOPWORDS)

        math_count = sum(1 for s in segments if s.kind == "math")
        total_math += math_count

        pages.append(
            PageResult(
                page_number=idx + 1,
                raw_text=cleaned,
                spoken_text=spoken,
                segments=[asdict(s) for s in segments],
                word_count=len(cleaned.split()),
                math_count=math_count,
            )
        )

    total_words = sum(p.word_count for p in pages)
    total_segments = sum(len(p.segments) for p in pages) or 1
    formula_density_pct = round((total_math / total_segments) * 100, 1)
    estimated_minutes = round(max(total_words / 150.0, 0.2), 1)
    top_keywords = [
        {"keyword": word, "count": count}
        for word, count in Counter(all_words).most_common(8)
    ]

    all_tokens = re.findall(r"[a-zA-Z]{2,}", " ".join(p.raw_text for p in pages).lower())
    lexical_diversity_pct = (
        round((len(set(all_tokens)) / len(all_tokens)) * 100, 1) if all_tokens else 0.0
    )
    sentence_count = max(
        sum(len(re.findall(r"[.?!।]+", p.raw_text)) for p in pages),
        1,
    )
    syllable_count = sum(_count_syllables(tok) for tok in all_tokens[:6000])
    word_sample_count = max(min(len(all_tokens), 6000), 1)
    flesch_raw = (
        206.835
        - 1.015 * (total_words / sentence_count)
        - 84.6 * (syllable_count / word_sample_count)
    )
    readability_score = round(max(0.0, min(100.0, flesch_raw)), 1)
    readability_label = _readability_label(readability_score)
    avg_words_per_page = round(total_words / max(len(pages), 1), 1)
    math_breakdown = _compute_math_breakdown([p.raw_text for p in pages])
    densest_pages = [
        {
            "page": f"P{p.page_number}",
            "words": p.word_count,
            "math_segments": p.math_count,
        }
        for p in sorted(pages, key=lambda x: (x.math_count, x.word_count), reverse=True)[:5]
    ]

    return {
        "filename": filename,
        "total_pages": total_pages,
        "processed_pages": pages_to_process,
        "analytics": {
            "total_words": total_words,
            "math_segments": total_math,
            "formula_density_pct": formula_density_pct,
            "estimated_minutes": estimated_minutes,
            "readability_score": readability_score,
            "readability_label": readability_label,
            "lexical_diversity_pct": lexical_diversity_pct,
            "avg_words_per_page": avg_words_per_page,
            "math_breakdown": math_breakdown,
            "densest_pages": densest_pages,
            "top_keywords": top_keywords,
            "page_stats": [
                {
                    "page": f"P{p.page_number}",
                    "words": p.word_count,
                    "math_segments": p.math_count,
                }
                for p in pages
            ],
            "wer_benchmark": PAPER_WER_BENCHMARK,
        },
        "pages": [asdict(p) for p in pages],
    }


CHAPTER_HEADING_RE = re.compile(
    r"^(?:Chapter|Unit|Module|Lesson|Part|प्रकरण|पाठ|अध्याय|धडा)\s+(?:\d+|[IVXLC]+)\b.*",
    re.IGNORECASE,
)
NUMBERED_CHAPTER_RE = re.compile(
    r"^(\d{1,2})\.\s+([A-Z\u0900-\u097F][^\n]{2,65})$"
)
GARBAGE_TOC_RE = re.compile(
    r"^(?:page\s+\d+|.*cover.*|.*pre\s*pages.*|.*part\s+\d+\s+text.*)$",
    re.IGNORECASE,
)
INDEX_RANGE_LINE_RE = re.compile(
    r"^(?:(\d{1,2})\.\s+|[•\-\*]\s+)?([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F\s,:\-\/&()]{2,60}?)"
    r"[\s.·…_]{2,}(\d{1,3})\s*(?:to|-|–|—)\s*(\d{1,3})\s*$",
    re.IGNORECASE,
)


def _detect_chapters_from_index_page(
    doc: pymupdf.Document, total_pages: int
) -> list[dict[str, Any]]:
    """Parse a printed INDEX / CONTENTS page (e.g. '1. Similarity ... 1 to 29')."""
    scan_limit = min(15, total_pages)
    for idx in range(scan_limit):
        text = doc[idx].get_text("text")
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        has_index_header = any(
            re.search(r"\b(?:index|contents|table of contents)\b|अनुक्रमणिका", ln, re.I)
            for ln in lines[:10]
        )
        parsed: list[tuple[str, int, int]] = []
        i = 0
        while i < len(lines):
            ln = lines[i]
            m = INDEX_RANGE_LINE_RE.match(ln)
            if m:
                num, title, s_str, e_str = m.groups()
                s_page, e_page = int(s_str), int(e_str)
                if 1 <= s_page <= e_page <= total_pages:
                    clean_title = f"{num}. {title.strip()}" if num else title.strip()
                    parsed.append((clean_title, s_page, e_page))
                i += 1
                continue
            # Handle 2-line table layout: "1. Similarity" followed by "1 to 29"
            if i + 1 < len(lines):
                m_range = re.fullmatch(r"(\d{1,3})\s*(?:to|-|–|—)\s*(\d{1,3})", lines[i + 1], re.I)
                m_title = re.match(r"^(?:(\d{1,2})\.\s+|[•\-\*]\s+)?([A-Za-z\u0900-\u097F][^\n]{2,60})$", ln)
                if m_range and m_title:
                    s_page, e_page = int(m_range.group(1)), int(m_range.group(2))
                    if 1 <= s_page <= e_page <= total_pages:
                        num, title = m_title.groups()
                        clean_title = f"{num}. {title.strip('.·…_ ')}" if num else title.strip('.·…_ ')
                        parsed.append((clean_title, s_page, e_page))
                        i += 2
                        continue
            i += 1

        if len(parsed) >= 3 and (has_index_header or len(parsed) >= 4):
            # Book page 1 starts after this INDEX page (offset = idx + 1)
            offset = idx + 1
            chapters: list[dict[str, Any]] = [
                {"title": "Front Matter & Index", "start_page": 1, "end_page": offset}
            ]
            for title, b_start, b_end in parsed:
                pdf_start = min(b_start + offset, total_pages)
                pdf_end = min(b_end + offset, total_pages)
                if pdf_end >= pdf_start:
                    chapters.append(
                        {"title": title, "start_page": pdf_start, "end_page": pdf_end}
                    )
            return chapters
    return []


def _toc_entries_to_chapters(
    entries: list[tuple[str, int]], total_pages: int
) -> list[dict[str, Any]]:
    seen_pages: set[int] = set()
    unique: list[tuple[str, int]] = []
    for title, page_num in sorted(entries, key=lambda x: x[1]):
        if page_num not in seen_pages:
            seen_pages.add(page_num)
            unique.append((title, page_num))

    chapters: list[dict[str, Any]] = []
    if unique and unique[0][1] > 1:
        chapters.append(
            {"title": "Front Matter", "start_page": 1, "end_page": unique[0][1] - 1}
        )
    for idx, (title, start_p) in enumerate(unique):
        end_p = unique[idx + 1][1] - 1 if idx + 1 < len(unique) else total_pages
        if end_p >= start_p:
            chapters.append({"title": title, "start_page": start_p, "end_page": end_p})
    return chapters


def _split_oversized_chapters(
    chapters: list[dict[str, Any]], max_span: int = 25, chunk_span: int = 15
) -> list[dict[str, Any]]:
    """Split any single oversized chapter (>max_span pages) into manageable parts."""
    result: list[dict[str, Any]] = []
    for ch in chapters:
        start_p = int(ch["start_page"])
        end_p = int(ch["end_page"])
        if end_p - start_p + 1 <= max_span:
            result.append(ch)
            continue
        part_num = 1
        for s in range(start_p, end_p + 1, chunk_span):
            e = min(s + chunk_span - 1, end_p)
            result.append(
                {
                    "title": f"{ch['title']} (Part {part_num})",
                    "start_page": s,
                    "end_page": e,
                }
            )
            part_num += 1
    return result


def detect_chapters(doc: pymupdf.Document) -> list[dict[str, Any]]:
    """Detect chapter boundaries using Index page, real TOC, heading patterns, or parts."""
    total_pages = len(doc)
    if total_pages == 0:
        return []

    # 1) Printed INDEX / CONTENTS page with explicit page ranges (e.g. '1. Similarity ... 1 to 29')
    index_chapters = _detect_chapters_from_index_page(doc, total_pages)
    if index_chapters:
        return index_chapters

    # 2) TOC entries: ignore printer-garbage TOCs ('Page 1', 'COVER FINAL', 'PART 1 TEXT')
    toc = doc.get_toc()
    level1 = [
        (title.strip(), int(page))
        for level, title, page in toc
        if level == 1
        and 1 <= int(page) <= total_pages
        and title.strip()
        and not GARBAGE_TOC_RE.match(title.strip())
    ]
    level2 = [
        (title.strip(), int(page))
        for level, title, page in toc
        if level == 2
        and 1 <= int(page) <= total_pages
        and title.strip()
        and not GARBAGE_TOC_RE.match(title.strip())
    ]

    if level1:
        l1_chapters = _toc_entries_to_chapters(level1, total_pages)
        max_l1_span = max((c["end_page"] - c["start_page"] + 1) for c in l1_chapters)
        if max_l1_span > 30 and len(level2) >= 3:
            return _split_oversized_chapters(_toc_entries_to_chapters(level2, total_pages))
        if max_l1_span <= 30:
            return l1_chapters
    elif len(level2) >= 3:
        return _split_oversized_chapters(_toc_entries_to_chapters(level2, total_pages))

    # 2) Scan first 6 non-empty lines of each page for chapter/unit or numbered headings
    #    Skip pages that look like a Table of Contents (3+ numbered lines on the same page)
    detected: list[tuple[str, int]] = []
    for idx in range(total_pages):
        raw_lines = [ln.strip() for ln in doc[idx].get_text("text").splitlines() if ln.strip()]
        numbered_hits = sum(1 for ln in raw_lines[:20] if NUMBERED_CHAPTER_RE.match(ln))
        if numbered_hits >= 3:
            continue
        for line in raw_lines[:6]:
            if CHAPTER_HEADING_RE.match(line) or NUMBERED_CHAPTER_RE.match(line):
                detected.append((line[:80], idx + 1))
                break

    if len(detected) >= 2:
        return _split_oversized_chapters(_toc_entries_to_chapters(detected, total_pages))

    if level1:
        return _split_oversized_chapters(_toc_entries_to_chapters(level1, total_pages))

    # 3) Fallback: fixed 10-page parts
    chapters: list[dict[str, Any]] = []
    for part_idx, start_p in enumerate(range(1, total_pages + 1, 10), start=1):
        end_p = min(start_p + 9, total_pages)
        chapters.append(
            {
                "title": f"Part {part_idx}",
                "start_page": start_p,
                "end_page": end_p,
            }
        )
    return chapters


def extract_all_pages_with_stats(
    pdf_bytes: bytes,
) -> tuple[list[str], list[dict[str, Any]], list[dict[str, int | str]], list[dict[str, Any]]]:
    """Extract spoken text, chapters, per-page stats, and full page payloads."""
    with _PYMUPDF_LOCK:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        chapters = detect_chapters(doc)
        raw_pages = [doc[idx].get_text("text") for idx in range(len(doc))]
        doc.close()

    spoken_pages: list[str] = []
    page_meta: list[dict[str, int | str]] = []
    full_pages: list[dict[str, Any]] = []
    for idx, raw_page in enumerate(raw_pages):
        cleaned = _clean_pdf_text(raw_page)
        spoken, segments = translate_text_with_math(cleaned)
        spoken_pages.append(spoken)
        word_count = len(cleaned.split())
        math_count = sum(1 for s in segments if s.kind == "math")
        seg_dicts = [asdict(s) for s in segments]
        page_meta.append(
            {
                "page": f"P{idx + 1}",
                "words": word_count,
                "math_segments": math_count,
                "total_segments": max(len(segments), 1),
            }
        )
        full_pages.append(
            {
                "page_number": idx + 1,
                "raw_text": cleaned,
                "spoken_text": spoken,
                "segments": seg_dicts,
                "word_count": word_count,
                "math_count": math_count,
            }
        )
    return spoken_pages, chapters, page_meta, full_pages


def extract_all_pages_for_job(pdf_bytes: bytes) -> tuple[list[str], list[dict[str, Any]]]:
    """Extract spoken text for every page (no 12-page limit) and detect chapters."""
    spoken_pages, chapters, _, _ = extract_all_pages_with_stats(pdf_bytes)
    return spoken_pages, chapters

