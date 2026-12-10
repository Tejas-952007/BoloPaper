"""Backend behavioral test suite for BoloPaper."""

from __future__ import annotations

import tempfile
import unittest
import uuid
from pathlib import Path

import pymupdf

from app.jobs import create_job, delete_job, get_job, list_jobs, recover_stale_jobs, update_job
from app.latex_to_speech import latex_to_spoken, translate_text_with_math
from app.main import chunk_text, mp3_duration
from app.pdf_engine import _clean_pdf_text, detect_chapters


class TestLatexToSpeech(unittest.TestCase):
    def test_command_lookahead_and_left_right(self) -> None:
        out = latex_to_spoken(r"\left( x + y \right) \le z")
        self.assertEqual(out, "x plus y is less than or equal to z")

    def test_integral_and_thin_space_with_mathbb(self) -> None:
        out = latex_to_spoken(r"\int_{0}^{1} x^2 \, dx \in \mathbb{R}")
        self.assertEqual(out, "the integral from 0 to 1 of x squared dx in R")

    def test_nested_frac_and_sqrt_convergence(self) -> None:
        out = latex_to_spoken(r"\frac{\sqrt{x^2 + 1}}{2}")
        self.assertEqual(out, "the square root of x squared plus 1 over 2")

    def test_unicode_geometry_and_logic(self) -> None:
        out = latex_to_spoken("△ABC ≅ △DEF, ∠A = 90°, AB ⊥ BC, CD ∥ EF, x − 3 = 0 ∴ x = 3 ∵ 3 + 0 = 3")
        self.assertIn("triangle ABC is congruent to triangle DEF", out)
        self.assertIn("angle A equals 90 degrees", out)
        self.assertIn("therefore x equals 3 because", out)

    def test_euler_identity(self) -> None:
        spoken, _ = translate_text_with_math(r"We found that $e^{ix} = \cos(x) + i\sin(x)$ is important.")
        self.assertEqual(
            spoken,
            "We found that e to the power of i x equals cosine of x plus i sine of x is important.",
        )


class TestChunkText(unittest.TestCase):
    def test_abbreviations_and_decimals_not_split(self) -> None:
        chunks = chunk_text("Pi is 3.14 and see Fig. 2 here.", 20)
        self.assertTrue(all(not c.rstrip().endswith("3.") for c in chunks))
        self.assertTrue(all(not c.rstrip().endswith("Fig.") for c in chunks))

    def test_long_single_sentence_no_duplication(self) -> None:
        long_sentence = " ".join(f"word{i}" for i in range(1, 121)) + "."
        chunks = chunk_text(long_sentence, max_chars=200)
        self.assertEqual(" ".join(chunks), long_sentence)


class TestPdfEngine(unittest.TestCase):
    def test_clean_pdf_text_keeps_middle_numbers(self) -> None:
        raw = "12\nStep 1: Compute\n42\nStep 2: Done\n13"
        self.assertEqual(_clean_pdf_text(raw), "Step 1: Compute 42 Step 2: Done")

    def test_detect_chapters_toc_and_fallback(self) -> None:
        doc_toc = pymupdf.open()
        for i in range(12):
            doc_toc.new_page().insert_text((72, 72), f"Page {i + 1}")
        doc_toc.set_toc([[1, "Ch 1", 1], [1, "Ch 2", 7]])
        self.assertEqual(
            detect_chapters(doc_toc),
            [
                {"title": "Ch 1", "start_page": 1, "end_page": 6},
                {"title": "Ch 2", "start_page": 7, "end_page": 12},
            ],
        )

        doc_plain = pymupdf.open()
        for i in range(23):
            doc_plain.new_page().insert_text((72, 72), f"Notes {i + 1}")
        self.assertEqual(
            detect_chapters(doc_plain),
            [
                {"title": "Part 1", "start_page": 1, "end_page": 10},
                {"title": "Part 2", "start_page": 11, "end_page": 20},
                {"title": "Part 3", "start_page": 21, "end_page": 23},
            ],
        )

    def test_detect_chapters_from_printed_index_ignoring_garbage_toc(self) -> None:
        doc = pymupdf.open()
        for i in range(60):
            page = doc.new_page()
            if i == 9:  # PDF page 10 = INDEX
                page.insert_text(
                    (72, 72),
                    "INDEX\n"
                    "1. Similarity ................... 1 to 20\n"
                    "2. Pythagoras Theorem ........... 21 to 35\n"
                    "3. Circle ....................... 36 to 48\n",
                )
            else:
                page.insert_text((72, 72), f"Body {i + 1}")
        # Garbage printer TOC
        doc.set_toc([[1, "Page 1", 1], [1, "Page 8", 10]])
        chapters = detect_chapters(doc)
        self.assertEqual(
            chapters,
            [
                {"title": "Front Matter & Index", "start_page": 1, "end_page": 10},
                {"title": "1. Similarity", "start_page": 11, "end_page": 30},
                {"title": "2. Pythagoras Theorem", "start_page": 31, "end_page": 45},
                {"title": "3. Circle", "start_page": 46, "end_page": 58},
            ],
        )


class TestJobsAndDuration(unittest.TestCase):
    def test_job_lifecycle_and_recovery(self) -> None:
        jid = f"unit-{uuid.uuid4().hex[:8]}"
        create_job(
            jid,
            total_pages=100,
            voice="en-US-AriaNeural",
            rate="+0%",
            title="10th Science",
        )
        update_job(jid, status="running", progress=30, done_pages=30)
        mid = get_job(jid)
        self.assertIsNotNone(mid)
        assert mid is not None
        self.assertEqual(mid["done_pages"], 30)
        self.assertEqual(mid["title"], "10th Science")

        listed = list_jobs(limit=10)
        self.assertTrue(any(j["id"] == jid for j in listed))

        recover_stale_jobs()
        after = get_job(jid)
        assert after is not None
        self.assertEqual(after["status"], "failed")
        self.assertEqual(after["error"], "Server restarted, press Retry")

        self.assertTrue(delete_job(jid))
        self.assertIsNone(get_job(jid))

    def test_mp3_duration(self) -> None:
        with tempfile.NamedTemporaryFile(suffix=".mp3") as tmp:
            Path(tmp.name).write_bytes(b"\x00" * 12000)
            self.assertEqual(mp3_duration(Path(tmp.name)), 2.0)


if __name__ == "__main__":
    unittest.main()
