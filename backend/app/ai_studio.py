"""Local-first, zero-quota AI Exam Tutor & RAG engine for SigmaFM.

Retrieves fine-grained overlapping passages from the user's uploaded PDF,
detects question intent (explain / formula / steps / compare / summary / exam),
and synthesizes structured, ChatGPT-style study answers with exact page citations
and follow-up questions. Optionally enhances answers via GROQ_API_KEY,
GEMINI_API_KEY, or local OLLAMA_HOST, automatically falling back to the local
engine on any quota error (429), timeout, or missing key.
"""

from __future__ import annotations

import json
import math
import os
import re
import urllib.error
import urllib.request
from collections import Counter
from typing import Any

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "by", "can", "could",
    "do", "does", "for", "from", "had", "has", "have", "he", "her", "him",
    "his", "how", "i", "if", "in", "into", "is", "it", "its", "may", "me",
    "more", "my", "no", "not", "of", "on", "or", "our", "out", "over", "she",
    "so", "some", "such", "than", "that", "the", "their", "them", "then",
    "there", "these", "they", "this", "to", "too", "us", "was", "we", "were",
    "what", "when", "where", "which", "who", "why", "will", "with", "would",
    "you", "your", "page", "explain", "tell", "about", "define", "mean",
    "please", "give", "like", "just", "bro", "help", "understand", "really",
    "very", "simple", "easy", "words", "exam", "prepare", "prep", "answer",
    "question", "notes", "pdf", "document", "book", "chapter", "say", "says",
}

_CUE_TERMS = {
    "theorem", "lemma", "corollary", "proof", "definition", "formula",
    "equation", "therefore", "hence", "implies", "property", "rule",
    "law", "principle", "example", "solution", "result", "conclude",
    "probability", "integral", "derivative", "matrix", "triangle", "circle",
    "ratio", "vector", "function", "limit", "series", "velocity", "energy",
    "force", "entropy", "hypothesis", "algorithm", "complexity", "method",
}

_TOKEN_RE = re.compile(r"[a-zA-Z0-9]+")
_SENT_SPLIT_RE = re.compile(r"(?<=[.!?।])\s+|\n+")


def _tokenize(text: str) -> list[str]:
    return [
        tok.lower()
        for tok in _TOKEN_RE.findall(text)
        if len(tok) > 1 and tok.lower() not in _STOPWORDS
    ]


def _extract_sentences(text: str) -> list[str]:
    parts = _SENT_SPLIT_RE.split(text.strip())
    out: list[str] = []
    for p in parts:
        cleaned = re.sub(r"\s+", " ", p).strip()
        if len(cleaned) >= 24:
            out.append(cleaned)
    return out


def _detect_intent(question: str) -> str:
    q = question.lower()
    if any(w in q for w in ("difference", "compare", "contrast", " vs ", "versus", "distinguish")):
        return "compare"
    if any(w in q for w in ("example", "illustration", "for instance", "demonstrate", "worked example")):
        return "example"
    if any(w in q for w in ("summary", "summarize", "overview", "syllabus", "gist", "main points", "quick revision", "recap")):
        return "summary"
    if any(w in q for w in ("formula", "equation", "derive", "derivation", "calculate", "expression")):
        return "formula"
    if any(w in q for w in ("step", "how to", "solve", "procedure", "algorithm", "method", "process")):
        return "steps"
    if any(w in q for w in ("exam", "viva", "marks", "important question", "likely", "prepare", "memorize", "tip", "mcq")):
        return "exam"
    if any(w in q for w in ("simple", "easy", "eli5", "intuition", "like i am", "plain english", "layman")):
        return "simple"
    return "explain"


def _score_bm25(
    query_tokens: list[str],
    doc_tokens: list[str],
    df: Counter[str],
    total_docs: int,
    avg_len: float,
    k1: float = 1.4,
    b: float = 0.72,
) -> float:
    if not doc_tokens or not query_tokens:
        return 0.0
    tf = Counter(doc_tokens)
    doc_len = len(doc_tokens)
    score = 0.0
    for term in set(query_tokens):
        freq = tf.get(term, 0)
        if freq == 0:
            continue
        idf = math.log(1.0 + (total_docs - df[term] + 0.5) / (df[term] + 0.5))
        denom = freq + k1 * (1.0 - b + b * (doc_len / max(avg_len, 1.0)))
        score += idf * ((freq * (k1 + 1.0)) / max(denom, 1e-6))
    return score


def _collect_math_items(page: dict[str, Any]) -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    for seg in page.get("segments") or []:
        if seg.get("kind") == "math":
            raw = str(seg.get("original") or "").strip()
            spoken = str(seg.get("spoken") or "").strip()
            if raw and spoken and len(raw) <= 180:
                items.append({"latex": raw, "spoken": spoken})
    return items


def _build_chunks(pages: list[dict[str, Any]], window: int = 3, stride: int = 2) -> list[dict[str, Any]]:
    """Create overlapping sentence-window chunks across pages for high-precision RAG."""
    chunks: list[dict[str, Any]] = []
    for page in pages:
        pnum = int(page.get("page_number", 0) or 0)
        raw_text = str(page.get("spoken_text") or page.get("original_text") or "").strip()
        if not raw_text:
            continue
        page_math = _collect_math_items(page)
        sents = _extract_sentences(raw_text)
        if not sents:
            chunks.append(
                {
                    "page_number": pnum,
                    "text": raw_text[:500],
                    "tokens": _tokenize(raw_text[:500]),
                    "math": page_math,
                }
            )
            continue
        if len(sents) <= window:
            joined = " ".join(sents)
            chunks.append(
                {
                    "page_number": pnum,
                    "text": joined,
                    "tokens": _tokenize(joined),
                    "math": page_math,
                }
            )
            continue
        for start in range(0, len(sents), stride):
            slice_sents = sents[start : start + window]
            if not slice_sents:
                break
            joined = " ".join(slice_sents)
            chunks.append(
                {
                    "page_number": pnum,
                    "text": joined,
                    "tokens": _tokenize(joined),
                    "math": page_math,
                }
            )
            if start + window >= len(sents):
                break
    return chunks


def _extract_key_terms_from_text(texts: list[str], exclude: set[str], limit: int = 4) -> list[str]:
    counts: Counter[str] = Counter()
    for t in texts:
        for tok in _tokenize(t):
            if tok not in exclude and len(tok) >= 4:
                counts[tok] += 1
    return [w.title() for w, _ in counts.most_common(limit)]


def _try_optional_llm(
    question: str,
    intent: str,
    citations: list[dict[str, Any]],
    formulas: list[dict[str, str]],
    history: list[dict[str, str]] | None = None,
) -> tuple[str, str] | None:
    """Optionally call Groq / Gemini / Ollama using ONLY retrieved chunks.

    Returns (answer_text, engine_name) or None on missing key, 429 quota, or error.
    """
    groq_key = os.environ.get("GROQ_API_KEY", "").strip()
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    ollama_host = os.environ.get("OLLAMA_HOST", "").strip().rstrip("/")
    if not (groq_key or gemini_key or ollama_host):
        return None

    context_lines = [f"[Page {c['page_number']}] {c['snippet']}" for c in citations]
    if formulas:
        context_lines.append(
            "Key equations: "
            + "; ".join(f"{f['latex']} (spoken: {f['spoken']})" for f in formulas[:3])
        )
    context = "\n".join(context_lines)
    hist_lines = []
    for turn in (history or [])[-4:]:
        role = "Student" if turn.get("role") == "user" else "Tutor"
        hist_lines.append(f"{role}: {str(turn.get('content', ''))[:240]}")
    hist_block = ("\nRecent chat:\n" + "\n".join(hist_lines)) if hist_lines else ""

    system_prompt = (
        "You are SigmaFM Exam Tutor. Answer the student's question warmly, clearly, "
        "and naturally like a great teacher helping right before an exam. "
        f"Intent mode: {intent}. "
        "Ground every factual claim ONLY in the provided PDF excerpts and cite page numbers like (p. 2). "
        "Use short bullets for key points and finish with a crisp 1-line Exam Tip."
    )
    user_prompt = f"PDF excerpts:\n{context}{hist_block}\n\nStudent question: {question}"

    try:
        if groq_key:
            model = os.environ.get("GROQ_MODEL", "llama-3.1-8b-instant").strip()
            req = urllib.request.Request(
                "https://api.groq.com/openai/v1/chat/completions",
                data=json.dumps(
                    {
                        "model": model,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "temperature": 0.3,
                        "max_tokens": 550,
                    }
                ).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {groq_key}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = str(data["choices"][0]["message"]["content"]).strip()
            if text:
                return text, f"groq:{model}"

        if gemini_key:
            model = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash").strip()
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model}:generateContent?key={gemini_key}"
            )
            req = urllib.request.Request(
                url,
                data=json.dumps(
                    {
                        "contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}],
                        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 550},
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = str(data["candidates"][0]["content"]["parts"][0]["text"]).strip()
            if text:
                return text, f"gemini:{model}"

        if ollama_host:
            model = os.environ.get("OLLAMA_MODEL", "llama3.2").strip()
            req = urllib.request.Request(
                f"{ollama_host}/api/generate",
                data=json.dumps(
                    {
                        "model": model,
                        "prompt": f"{system_prompt}\n\n{user_prompt}",
                        "stream": False,
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = str(data.get("response", "")).strip()
            if text:
                return text, f"ollama:{model}"
    except (urllib.error.URLError, urllib.error.HTTPError, KeyError, IndexError, ValueError, TimeoutError):
        return None
    return None


def _compose_exam_tutor_answer(
    question: str,
    intent: str,
    citations: list[dict[str, Any]],
    formulas: list[dict[str, str]],
    key_terms: list[str],
) -> tuple[str, list[dict[str, Any]]]:
    """Synthesize a conversational, structured exam-prep answer locally."""
    top_page = citations[0]["page_number"]
    primary = citations[0]["snippet"]
    bullets: list[str] = []
    seen: set[str] = set()
    for c in citations:
        for sent in _extract_sentences(c["snippet"]):
            norm = sent.lower()[:55]
            if norm not in seen and len(bullets) < 4:
                seen.add(norm)
                bullets.append(f"{sent} (p.{c['page_number']})")
    if not bullets:
        bullets.append(f"{primary} (p.{top_page})")

    lead_map = {
        "example": f"Here is the best example / application found in your PDF (p.{top_page}):",
        "summary": f"Here is a crisp syllabus / revision summary grounded in your PDF (starting p.{top_page}):",
        "formula": f"Here is the key mathematical relationship from p.{top_page}, broken down cleanly:",
        "compare": f"Based on the sections I found (p.{', p.'.join(str(c['page_number']) for c in citations)}), here are the key points to compare:",
        "steps": f"Follow this step-by-step flow extracted from your document (p.{top_page}):",
        "exam": f"Great exam-prep question! Here is what your notes emphasize (p.{top_page}) so you can score full marks:",
        "simple": f"In simple terms, here is what your PDF is saying on p.{top_page}:",
        "explain": f"From your PDF (p.{top_page}), here is the clearest explanation:",
    }
    direct_lead = lead_map.get(intent, lead_map["explain"])

    sections: list[dict[str, Any]] = [
        {"title": "Direct Answer", "items": [f"{direct_lead} {primary}"]},
        {"title": "Key Points to Remember", "items": bullets},
    ]

    if formulas:
        f_items = [
            f"p.{f['page_number']}: Spoken as \"{f['spoken']}\""
            for f in formulas[:3]
        ]
        sections.append({"title": "Formula Breakdown", "items": f_items})

    terms_hint = ", ".join(key_terms[:3]) if key_terms else "the main definition"
    exam_tip = (
        f"Exam Tip: In a short-answer question, start by stating the definition from p.{top_page}"
        + (f", write down the formula ({formulas[0]['spoken']})" if formulas else "")
        + f", and mention key terms like {terms_hint}."
    )
    sections.append({"title": "Exam Tip", "items": [exam_tip]})

    conversational = f"{direct_lead} {primary}\n\n"
    conversational += "\n".join(f"• {b}" for b in bullets[:3])
    if formulas:
        conversational += f"\n\nEquation (p.{formulas[0]['page_number']}): {formulas[0]['spoken']}."
    conversational += f"\n\n{exam_tip}"

    return conversational, sections


def answer_question(
    question: str,
    pages: list[dict[str, Any]],
    top_k: int = 3,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Retrieve overlapping passages and return a natural, exam-ready grounded answer."""
    clean_q = question.strip()
    intent = _detect_intent(clean_q)
    q_tokens = _tokenize(clean_q)
    if not q_tokens and intent == "summary":
        q_tokens = ["theorem", "definition", "example", "property", "main"]
    if not q_tokens:
        return {
            "question": clean_q,
            "intent": intent,
            "engine": "sigmafm-exam-tutor",
            "answer": "Ask me any question from your PDF — like 'Explain Pythagoras theorem simply', 'Give me important exam points', or 'List key formulas'.",
            "sections": [],
            "citations": [],
            "formulas": [],
            "follow_ups": [
                "Summarize the key concepts for my exam",
                "What are the most important formulas?",
                "Give me step-by-step revision notes",
            ],
        }

    # Include last user question terms lightly for natural follow-up context ("give an example", "explain more")
    if history and len(q_tokens) <= 2:
        last_user = next(
            (str(m.get("content", "")) for m in reversed(history) if m.get("role") == "user"),
            "",
        )
        q_tokens.extend(_tokenize(last_user)[:4])

    chunks = _build_chunks(pages)
    if not chunks:
        return {
            "question": clean_q,
            "intent": intent,
            "engine": "sigmafm-exam-tutor",
            "answer": "No readable text was found in this document yet.",
            "sections": [],
            "citations": [],
            "formulas": [],
            "follow_ups": [],
        }

    df: Counter[str] = Counter()
    for ch in chunks:
        for t in set(ch["tokens"]):
            df[t] += 1
    avg_len = sum(len(ch["tokens"]) for ch in chunks) / len(chunks)
    phrase_lower = " ".join(q_tokens[:3]).lower()

    scored: list[tuple[float, dict[str, Any]]] = []
    for ch in chunks:
        sc = _score_bm25(q_tokens, ch["tokens"], df, len(chunks), avg_len)
        if sc <= 0:
            continue
        # Boost exact phrase matches, cue words (theorem/proof), and formula chunks when asked about formulas
        low_text = ch["text"].lower()
        if len(phrase_lower) >= 6 and phrase_lower in low_text:
            sc += 1.6
        if intent == "formula" and ch["math"]:
            sc += 1.5
        if intent == "example" and any(w in low_text for w in ("example", "suppose", "consider", "let ", "hence", "find ")):
            sc += 1.5
        if intent in {"exam", "summary"}:
            sc += sum(0.25 for t in set(ch["tokens"]) if t in _CUE_TERMS)
        scored.append((sc, ch))

    scored.sort(key=lambda item: item[0], reverse=True)

    # Deduplicate by page while keeping best chunk per page so citations stay diverse
    picked: list[tuple[float, dict[str, Any]]] = []
    seen_pages: set[int] = set()
    for sc, ch in scored:
        if ch["page_number"] in seen_pages:
            continue
        seen_pages.add(ch["page_number"])
        picked.append((sc, ch))
        if len(picked) >= top_k:
            break

    if not picked:
        return {
            "question": clean_q,
            "intent": intent,
            "engine": "sigmafm-exam-tutor",
            "answer": f'I could not find a direct match for "{clean_q}" in this PDF. Try naming a chapter topic, theorem, or equation keyword.',
            "sections": [],
            "citations": [],
            "formulas": [],
            "follow_ups": [
                "Summarize the key concepts for my exam",
                "What are the most important formulas?",
            ],
        }

    citations: list[dict[str, Any]] = []
    formulas: list[dict[str, str]] = []
    seen_latex: set[str] = set()
    for sc, ch in picked:
        snippet = ch["text"].strip()
        if len(snippet) > 420:
            snippet = snippet[:417].rstrip() + "..."
        citations.append(
            {
                "page_number": ch["page_number"],
                "score": round(sc, 2),
                "snippet": snippet,
            }
        )
        for m in ch["math"]:
            if m["latex"] not in seen_latex and len(formulas) < 4:
                seen_latex.add(m["latex"])
                formulas.append({**m, "page_number": str(ch["page_number"])})

    key_terms = _extract_key_terms_from_text([c["snippet"] for c in citations], set(q_tokens))
    answer_text, sections = _compose_exam_tutor_answer(
        clean_q, intent, citations, formulas, key_terms
    )
    engine = "sigmafm-exam-tutor"

    # Try optional LLM enhancement (Groq / Gemini / Ollama); silently fall back on 429/error
    llm_result = _try_optional_llm(clean_q, intent, citations, formulas, history=history)
    if llm_result is not None:
        answer_text, engine = llm_result

    follow_ups: list[str] = []
    if key_terms:
        follow_ups.append(f"Explain {key_terms[0]} in simple words for the exam")
    if formulas:
        follow_ups.append(f"Break down the formula on page {formulas[0]['page_number']}")
    follow_ups.append(f"Give me likely exam questions from page {citations[0]['page_number']}")

    return {
        "question": clean_q,
        "intent": intent,
        "engine": engine,
        "answer": answer_text,
        "sections": sections,
        "citations": citations,
        "formulas": formulas,
        "follow_ups": follow_ups[:3],
    }


def build_study_pack(
    title: str,
    pages: list[dict[str, Any]],
    start_page: int = 1,
    end_page: int | None = None,
) -> dict[str, Any]:
    """Build summary bullets, formula cheat-sheet, and MCQs locally."""
    max_p = len(pages)
    start_i = max(1, start_page) - 1
    end_i = min(max_p, end_page if end_page is not None else max_p)
    subset = pages[start_i:end_i] or pages[: min(10, max_p)]

    all_tokens: list[str] = []
    sent_pool: list[tuple[int, str]] = []
    formulas: list[dict[str, str]] = []
    seen_latex: set[str] = set()

    for page in subset:
        pnum = int(page.get("page_number", 0) or 0)
        text = str(page.get("spoken_text") or "").strip()
        all_tokens.extend(_tokenize(text))
        for s in _extract_sentences(text):
            if 45 <= len(s) <= 240:
                sent_pool.append((pnum, s))
        for m in _collect_math_items(page):
            if m["latex"] not in seen_latex and len(formulas) < 8:
                seen_latex.add(m["latex"])
                formulas.append({**m, "page_number": str(pnum)})

    freq = Counter(all_tokens)
    top_terms = [w for w, _ in freq.most_common(10)]

    scored_sents: list[tuple[float, int, str]] = []
    seen_sent: set[str] = set()
    for pnum, s in sent_pool:
        key = s.lower()[:60]
        if key in seen_sent:
            continue
        seen_sent.add(key)
        toks = _tokenize(s)
        if not toks:
            continue
        tf_score = sum(freq[t] for t in set(toks)) / math.sqrt(len(toks))
        cue_bonus = sum(1.5 for t in set(toks) if t in _CUE_TERMS)
        scored_sents.append((tf_score + cue_bonus, pnum, s))

    scored_sents.sort(key=lambda x: x[0], reverse=True)
    summary_bullets = [
        {"page_number": pnum, "text": s}
        for _, pnum, s in scored_sents[:5]
    ]

    quiz: list[dict[str, Any]] = []
    distractor_pool = [t.title() for t in top_terms if len(t) >= 4]
    for idx, (_, pnum, s) in enumerate(scored_sents[:4]):
        toks = [t for t in _tokenize(s) if t in freq and len(t) >= 4]
        if not toks:
            continue
        answer_word = max(set(toks), key=lambda t: (freq[t], len(t)))
        pattern = re.compile(rf"\b{re.escape(answer_word)}\b", re.IGNORECASE)
        masked = pattern.sub("_____", s, count=1)
        if masked == s:
            continue
        wrong = [d for d in distractor_pool if d.lower() != answer_word.lower()][:3]
        if len(wrong) < 3:
            wrong.extend(["Theorem", "Variable", "Constant"])
            wrong = [w for w in wrong if w.lower() != answer_word.lower()][:3]
        options = [answer_word.title(), *wrong]
        shift = idx % len(options)
        options = options[shift:] + options[:shift]
        quiz.append(
            {
                "id": f"q-{idx + 1}",
                "page_number": pnum,
                "question": f"Fill in the blank (p.{pnum}): {masked}",
                "options": options,
                "answer_index": options.index(answer_word.title()),
                "explanation": s,
            }
        )

    flashcards: list[dict[str, str]] = []
    for f in formulas[:4]:
        flashcards.append(
            {
                "id": f"fc-eq-{len(flashcards) + 1}",
                "kind": "formula",
                "page_number": str(f["page_number"]),
                "front": f"How do you read and remember this equation? ({f['latex']})",
                "back": f"Spoken form: {f['spoken']}. Practice writing it once from memory.",
            }
        )
    for item in summary_bullets[:4]:
        sent = item["text"]
        toks = [t for t in _tokenize(sent) if len(t) >= 4]
        focus = max(toks, key=lambda t: freq[t]).title() if toks else "Key Concept"
        flashcards.append(
            {
                "id": f"fc-c-{len(flashcards) + 1}",
                "kind": "concept",
                "page_number": str(item["page_number"]),
                "front": f"Explain: {focus} (p.{item['page_number']})",
                "back": sent,
            }
        )

    return {
        "title": title,
        "engine": "sigmafm-local-study",
        "range": {"start_page": start_i + 1, "end_page": end_i},
        "key_terms": [t.title() for t in top_terms[:6]],
        "summary": summary_bullets,
        "formulas": formulas,
        "quiz": quiz,
        "flashcards": flashcards,
    }


_DOC_CATEGORY_KEYWORDS: dict[str, set[str]] = {
    "Mathematics": {
        "theorem", "lemma", "proof", "corollary", "integral", "derivative",
        "matrix", "triangle", "circle", "equation", "polynomial", "algebra",
        "geometry", "calculus", "probability", "pythagoras", "sine", "cosine",
    },
    "Research Paper": {
        "abstract", "methodology", "experiment", "dataset", "baseline",
        "benchmark", "evaluation", "ablation", "arxiv", "references",
        "conclusion", "proposed", "architecture", "results", "hypothesis",
    },
    "Textbook": {
        "chapter", "exercise", "unit", "definition", "summary", "practice",
        "example", "lesson", "question", "syllabus", "solution", "objective",
    },
    "Business": {
        "revenue", "market", "strategy", "profit", "customer", "margin",
        "quarterly", "growth", "investment", "stakeholder", "enterprise",
        "budget", "forecast", "finance", "kpi",
    },
    "Legal": {
        "clause", "agreement", "liability", "jurisdiction", "plaintiff",
        "defendant", "statute", "contract", "arbitration", "whereas",
        "indemnify", "warranty", "section", "act",
    },
    "Fiction": {
        "whispered", "laughed", "replied", "corridor", "shadow", "midnight",
        "suddenly", "eyes", "heart", "door", "journey", "castle", "village",
    },
}


def classify_document(title: str, pages: list[dict[str, Any]]) -> dict[str, Any]:
    """Zero-quota document classifier (Mathematics, Research Paper, Textbook, Business, Legal, Fiction)."""
    sample = title.lower() + " " + " ".join(
        str(p.get("spoken_text") or p.get("original_text") or "")[:600].lower()
        for p in pages[:5]
    )
    tokens = _TOKEN_RE.findall(sample)
    counts = Counter(tokens)
    math_segs = sum(int(p.get("math_count", 0) or 0) for p in pages[:10])

    scores: dict[str, float] = {}
    for cat, kws in _DOC_CATEGORY_KEYWORDS.items():
        scores[cat] = sum(float(min(counts.get(kw, 0), 6)) for kw in kws)
    if math_segs >= 4:
        scores["Mathematics"] += math_segs * 0.8

    best_cat, best_score = max(scores.items(), key=lambda x: x[1])
    if best_score < 2.0:
        return {"category": "General", "confidence": 0.45}
    total = sum(scores.values()) or 1.0
    return {
        "category": best_cat,
        "confidence": round(min(0.98, max(0.5, best_score / total + 0.35)), 2),
    }


def understand_snippet(text: str, spoken_math: str | None = None) -> dict[str, Any]:
    """Produce a plain-English explanation, key terms, and audio script for selected text/math."""
    clean = re.sub(r"\s+", " ", text).strip()
    is_math = bool(
        re.search(r"(\\[a-zA-Z]+|[=^_∫∑√∠°△⊥∥≅∴∵±×÷])", clean)
    )
    spoken = (spoken_math or clean).strip()
    terms = [t.title() for t in _extract_key_terms_from_text([clean], set(), limit=4)]

    if is_math:
        explanation = (
            f"This is a mathematical expression or rule. Read out loud, it means: \"{spoken}\". "
            "Break it into left-hand side (what you compute or define) and right-hand side (the value or condition it equals)."
        )
        example = (
            "Quick Check: Plug in simple numbers like 0, 1, or 2 for each variable to verify both sides stay balanced and build intuition."
        )
        tts_text = f"In simple words: {spoken}. {example}"
    else:
        sents = _extract_sentences(clean)
        lead = sents[0] if sents else clean
        term_note = f" Focus terms: {', '.join(terms)}." if terms else ""
        explanation = (
            f"Core meaning: {lead}.{term_note} "
            "Think of what problem this statement solves or what rule it establishes before memorizing the exact wording."
        )
        example = (
            f"Revision cue: Try rewriting this in one short sentence mentioning {terms[0] if terms else 'the main concept'} without looking at the page."
        )
        tts_text = f"Here is the simple meaning. {lead}. {example}"

    return {
        "input": clean,
        "kind": "math" if is_math else "text",
        "spoken": spoken,
        "explanation": explanation,
        "example": example,
        "key_terms": terms,
        "tts_text": tts_text,
    }


def build_podcast_script(
    title: str,
    pages: list[dict[str, Any]],
    start_page: int = 1,
    end_page: int | None = None,
    max_turns: int = 8,
) -> list[dict[str, str]]:
    """Create a lively two-voice Host & Expert podcast script from a chapter."""
    pack = build_study_pack(title, pages, start_page=start_page, end_page=end_page)
    terms = pack["key_terms"][:3]
    terms_str = ", ".join(terms) if terms else "the core mathematical ideas"
    p_start = pack["range"]["start_page"]
    p_end = pack["range"]["end_page"]

    turns: list[dict[str, str]] = [
        {
            "speaker": "Host",
            "voice": "en-US-AriaNeural",
            "text": f"Welcome back to SigmaFM! Today we are breaking down {title}, pages {p_start} to {p_end}, focusing on {terms_str}.",
        },
        {
            "speaker": "Expert",
            "voice": "en-US-GuyNeural",
            "text": "Thanks for having me. Let's turn the dense notation into plain intuition step by step.",
        },
    ]

    summaries = pack["summary"]
    formulas = pack["formulas"]

    for i, item in enumerate(summaries[:3]):
        if len(turns) >= max_turns - 1:
            break
        prompt = (
            "What is the first big idea students should lock in?"
            if i == 0
            else "And how does that build up further?"
            if i == 1
            else "Any final takeaway from the proofs or examples here?"
        )
        turns.append({"speaker": "Host", "voice": "en-US-AriaNeural", "text": prompt})
        turns.append(
            {
                "speaker": "Expert",
                "voice": "en-US-GuyNeural",
                "text": f"On page {item['page_number']}, the key point is: {item['text']}",
            }
        )

    if formulas and len(turns) < max_turns:
        top_f = formulas[0]
        turns.append(
            {
                "speaker": "Host",
                "voice": "en-US-AriaNeural",
                "text": f"Wait, can you read the main equation from page {top_f['page_number']} in plain English?",
            }
        )
        turns.append(
            {
                "speaker": "Expert",
                "voice": "en-US-GuyNeural",
                "text": f"Sure — in spoken form it says: {top_f['spoken']}. Once you hear it aloud, the relationship clicks right away.",
            }
        )

    turns.append(
        {
            "speaker": "Host",
            "voice": "en-US-AriaNeural",
            "text": f"That was SigmaFM on {title}. Check the Study Pack below for your formula cheat-sheet and quick quiz!",
        }
    )
    return turns
