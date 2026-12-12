"""Comprehensive account security & visibility isolation tests for SigmaFM."""

from __future__ import annotations

import time
import unittest
import uuid
from types import SimpleNamespace

from fastapi import HTTPException

from app.ai_studio import classify_document, understand_snippet
from app.auth import (
    confirm_password_reset,
    get_public_creator_profile,
    get_user_by_token,
    login_user,
    register_user,
    request_password_reset,
    revoke_session,
)
from app.jobs import (
    create_job,
    delete_job,
    get_job,
    init_db,
    list_jobs,
    list_public_jobs,
    list_public_jobs_by_owner,
    report_public_job,
    set_job_visibility,
)
from app.main import (
    _AUTH_HITS,
    _AUTH_RATE_LIMIT,
    _check_auth_rate_limit,
    _require_owned_job,
    _require_readable_job,
    _validate_pdf_upload,
)
from app.security import sign_asset_token, verify_asset_token


def _fake_request(token: str | None = None, ws: str | None = None, ip: str = "10.0.0.99"):
    headers: dict[str, str] = {}
    if token:
        headers["authorization"] = f"Bearer {token}"
    if ws:
        headers["x-sigma-workspace"] = ws
    return SimpleNamespace(headers=headers, client=SimpleNamespace(host=ip))


class TestAccountSecurityAudit(unittest.TestCase):
    def setUp(self) -> None:
        init_db()
        self.email_a = f"sec-a-{uuid.uuid4().hex[:8]}@example.com"
        self.email_b = f"sec-b-{uuid.uuid4().hex[:8]}@example.com"
        self.user_a, self.tok_a = register_user("Alice Security", self.email_a, "StrongPass!1")
        self.user_b, self.tok_b = register_user("Bob Security", self.email_b, "StrongPass!2")
        self.owner_a = f"user_{self.user_a['id']}"
        self.owner_b = f"user_{self.user_b['id']}"
        self.job_priv = f"priv-{uuid.uuid4().hex[:10]}"
        self.job_unlisted = f"unli-{uuid.uuid4().hex[:10]}"
        self.job_pub = f"publ-{uuid.uuid4().hex[:10]}"
        create_job(self.job_priv, 5, "en-US-AriaNeural", "+0%", title="Alice Secret", owner_id=self.owner_a, visibility="private", category="Mathematics")
        create_job(self.job_unlisted, 5, "en-US-AriaNeural", "+0%", title="Alice Unlisted", owner_id=self.owner_a, visibility="unlisted", category="Business")
        create_job(self.job_pub, 5, "en-US-AriaNeural", "+0%", title="Alice Public", owner_id=self.owner_a, visibility="public", category="Research Paper")

    def tearDown(self) -> None:
        for jid in (self.job_priv, self.job_unlisted, self.job_pub):
            delete_job(jid)
        revoke_session(self.tok_a)
        revoke_session(self.tok_b)

    def test_private_job_strictly_blocked_for_other_account(self) -> None:
        # Owner can read
        job, is_owner = _require_readable_job(self.job_priv, _fake_request(token=self.tok_a))
        self.assertTrue(is_owner)
        self.assertEqual(job["id"], self.job_priv)
        # Bob CANNOT read private job
        with self.assertRaises(HTTPException) as ctx:
            _require_readable_job(self.job_priv, _fake_request(token=self.tok_b))
        self.assertEqual(ctx.exception.status_code, 404)
        # Bob CANNOT delete or change visibility
        self.assertFalse(delete_job(self.job_priv, owner_id=self.owner_b))
        self.assertFalse(set_job_visibility(self.job_priv, self.owner_b, "public", confirmed_rights=True))
        self.assertIsNotNone(get_job(self.job_priv, owner_id=self.owner_a))
        # Private job NEVER appears in Bob's list or Public Library
        self.assertNotIn(self.job_priv, [j["id"] for j in list_jobs(owner_id=self.owner_b)])
        self.assertNotIn(self.job_priv, [j["id"] for j in list_public_jobs()])

    def test_unlisted_and_public_permissions(self) -> None:
        public_ids = [j["id"] for j in list_public_jobs()]
        self.assertIn(self.job_pub, public_ids)
        self.assertNotIn(self.job_unlisted, public_ids)
        self.assertNotIn(self.job_priv, public_ids)

        # Category filter works strictly
        rp_ids = [j["id"] for j in list_public_jobs(category="Research Paper")]
        self.assertIn(self.job_pub, rp_ids)
        biz_ids = [j["id"] for j in list_public_jobs(category="Business")]
        self.assertNotIn(self.job_unlisted, biz_ids)

        # Bob can read public/unlisted but is_owner MUST be False and mutations fail
        _, is_owner_u = _require_readable_job(self.job_unlisted, _fake_request(token=self.tok_b))
        self.assertFalse(is_owner_u)
        self.assertFalse(set_job_visibility(self.job_pub, self.owner_b, "private"))
        self.assertFalse(delete_job(self.job_pub, owner_id=self.owner_b))

    def test_path_traversal_and_forged_tokens_blocked(self) -> None:
        with self.assertRaises(HTTPException):
            _require_owned_job("../../etc/passwd", self.owner_a)
        tok = sign_asset_token("secret.mp3", self.owner_a, ttl_sec=60)
        self.assertTrue(verify_asset_token(tok, "secret.mp3", self.owner_a))
        self.assertFalse(verify_asset_token(tok, "secret.mp3", self.owner_b))
        self.assertFalse(verify_asset_token(tok, "other.mp3", self.owner_a))
        self.assertFalse(verify_asset_token(tok[:-2] + "ff", "secret.mp3", self.owner_a))
        expired = f"{int(time.time()) - 10}.deadbeef"
        self.assertFalse(verify_asset_token(expired, "secret.mp3", self.owner_a))

    def test_auth_duplicate_wrong_password_revoked_and_rate_limit(self) -> None:
        with self.assertRaises(HTTPException) as dup:
            register_user("Alice Two", self.email_a, "StrongPass!9")
        self.assertEqual(dup.exception.status_code, 409)
        with self.assertRaises(HTTPException) as bad_pw:
            login_user(self.email_a, "wrong-password")
        self.assertEqual(bad_pw.exception.status_code, 401)
        revoke_session(self.tok_b)
        self.assertIsNone(get_user_by_token(self.tok_b))

        # Rate limiter triggers HTTP 429
        test_ip = f"rate-{uuid.uuid4().hex[:6]}"
        _AUTH_HITS.pop(test_ip, None)
        req = _fake_request(ip=test_ip)
        for _ in range(_AUTH_RATE_LIMIT):
            _check_auth_rate_limit(req)
        with self.assertRaises(HTTPException) as rl:
            _check_auth_rate_limit(req)
        self.assertEqual(rl.exception.status_code, 429)
        _AUTH_HITS.pop(test_ip, None)

    def test_fake_pdf_rejected_and_classifier_understand(self) -> None:
        with self.assertRaises(HTTPException):
            _validate_pdf_upload("evil.pdf", b"<script>alert(1)</script>")
        cat = classify_document(
            "Calculus Lecture",
            [{"spoken_text": "theorem proof integral derivative matrix equation", "math_count": 6}],
        )
        self.assertEqual(cat["category"], "Mathematics")
        u = understand_snippet(r"\frac{a}{b} = c", spoken_math="a over b equals c")
        self.assertEqual(u["kind"], "math")
        self.assertIn("a over b equals c", u["explanation"])

    def test_copyright_confirmation_and_auto_hide_reports(self) -> None:
        with self.assertRaises(ValueError):
            set_job_visibility(self.job_priv, self.owner_a, "public", confirmed_rights=False)
        self.assertTrue(set_job_visibility(self.job_priv, self.owner_a, "public", confirmed_rights=True))
        r1 = report_public_job(self.job_priv, "rep1", "Copyright")
        r2 = report_public_job(self.job_priv, "rep2", "Copyright")
        self.assertFalse(r1["auto_hidden"])
        self.assertFalse(r2["auto_hidden"])
        r3 = report_public_job(self.job_priv, "rep3", "Copyright")
        self.assertTrue(r3["auto_hidden"])
        self.assertEqual(get_job(self.job_priv)["visibility"], "unlisted")

    def test_password_reset_revokes_old_sessions(self) -> None:
        res = request_password_reset(self.email_a)
        code = res["demo_reset_code"]
        self.assertIsNotNone(code)
        confirm_password_reset(self.email_a, code, "BrandNewPass!9")
        # Old session MUST be revoked
        self.assertIsNone(get_user_by_token(self.tok_a))
        # Old password MUST fail
        with self.assertRaises(HTTPException):
            login_user(self.email_a, "StrongPass!1")
        # New password succeeds
        user_after, new_tok = login_user(self.email_a, "BrandNewPass!9")
        self.assertEqual(user_after["id"], self.user_a["id"])
        revoke_session(new_tok)

    def test_creator_profile_hides_email_and_private_books(self) -> None:
        prof = get_public_creator_profile(self.user_a["id"])
        self.assertIsNotNone(prof)
        assert prof is not None
        self.assertEqual(prof["name"], "Alice Security")
        self.assertNotIn("email", prof)
        self.assertNotIn("password_hash", prof)
        pub_ids = [j["id"] for j in list_public_jobs_by_owner(self.owner_a)]
        self.assertIn(self.job_pub, pub_ids)
        self.assertNotIn(self.job_priv, pub_ids)
        self.assertNotIn(self.job_unlisted, pub_ids)


if __name__ == "__main__":
    unittest.main()
