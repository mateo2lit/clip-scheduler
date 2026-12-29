import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from scripts.ai_clips_notify import notify


class Notify(unittest.TestCase):
    def test_recipient_link_and_closed_project(self):
        id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        for rows in [[], [{"user_id": id, "result_upload_ids": ["a"]}], [{"user_id": id}]]:
            calls = []
            def send(req, timeout):
                calls.append(req)
                return io.BytesIO(json.dumps(rows if len(calls) == 1 else {"email":"a@example.test"}).encode())
            notify(dict(RESEND_API_KEY="test", SUPABASE_SERVICE_ROLE_KEY="test",
                        SUPABASE_URL="https://db.test", JOB_ID=id), send)
            self.assertIn("status=eq.done", calls[0].full_url)
            self.assertEqual(len(calls), 4 if rows else 1)
            if rows:
                self.assertIn("/ai-clips/"+id, json.loads(calls[2].data)["html"])
                self.assertEqual(calls[2].get_header("Idempotency-key"), "ai-clips-"+id)
                self.assertEqual(calls[3].get_method(), "PATCH")
                self.assertIn("notify_email_sent_at=is.null", calls[3].full_url)
                self.assertTrue(json.loads(calls[3].data)["notify_email_sent_at"])

    def test_opt_out_and_previously_sent_skip_even_the_recipient_lookup(self):
        for row in [{"notify_email": False}, {"notify_email_sent_at": "2026-01-01T00:00:00Z"}]:
            calls = []
            def send(req, timeout):
                calls.append(req)
                return io.BytesIO(json.dumps([row]).encode())
            notify(dict(RESEND_API_KEY="test", SUPABASE_SERVICE_ROLE_KEY="key",
                        SUPABASE_URL="https://db.test", JOB_ID="a"*32), send)
            self.assertEqual(len(calls), 1)

    @patch("scripts.ai_clips_notify.time.sleep", lambda _: None)
    def test_provider_failure_keeps_notification_retryable(self):
        def send(req, timeout):
            self.assertNotEqual(req.get_method(), "PATCH")
            if req.get_method() == "POST":
                raise OSError("offline")
            row = {"email":"a@example.test"} if "/auth/" in req.full_url else [{"user_id":"b"*32}]
            return io.BytesIO(json.dumps(row).encode())
        with self.assertRaises(OSError):
            notify(dict(RESEND_API_KEY="test", SUPABASE_SERVICE_ROLE_KEY="key",
                        SUPABASE_URL="https://db.test", JOB_ID="a"*32), send)


class Recovery(unittest.TestCase):
    job = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    owner = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    rows = [{"user_id": owner, "notify_email": True}]
    user = {"email": "creator@example.test"}

    def setUp(self):
        self.requests = []
        self.sleep = self.enterContext(patch("scripts.ai_clips_notify.time.sleep"))

    def run_delivery(self, *responses):
        pending = iter(responses)

        def send(req, timeout):
            self.requests.append(req)
            result = next(pending)
            if isinstance(result, Exception):
                raise result
            return io.BytesIO(json.dumps(result).encode())

        notify(dict(RESEND_API_KEY="fake", SUPABASE_SERVICE_ROLE_KEY="fake",
                    SUPABASE_URL="https://db.test", JOB_ID=self.job), send)

    def calls(self, method):
        return [r for r in self.requests if r.get_method() == method]

    def test_project_and_recipient_lookups_recover_before_sending(self):
        limited = HTTPError("https://db.test", 429, "busy", {"Retry-After":"3"}, None)
        self.run_delivery(limited, self.rows, TimeoutError(), self.rows, self.user, {}, {})
        self.assertEqual([call.args for call in self.sleep.call_args_list], [(3,), (2,)])
        self.assertEqual(len(self.calls("POST")), 1)
        self.assertEqual(len(self.calls("PATCH")), 1)
        for req in self.calls("GET"):
            if "ai_clip_jobs" in req.full_url:
                self.assertIn("id=eq."+self.job, req.full_url)
                self.assertIn("notify_email=eq.true&notify_email_sent_at=is.null", req.full_url)
                self.assertIn("updated_at=gte.", req.full_url)

    def test_uncertain_delivery_reuses_exact_key_and_payload(self):
        self.run_delivery(self.rows, self.user, TimeoutError(), self.rows, self.user, {}, {})
        one, two = self.calls("POST")
        self.assertEqual(one.data, two.data)
        self.assertEqual(one.get_header("Idempotency-key"), "ai-clips-"+self.job)
        self.assertEqual(one.get_header("Idempotency-key"), two.get_header("Idempotency-key"))
        self.assertEqual(len(self.calls("PATCH")), 1)

    def test_retry_rechecks_opt_out_closed_already_sent_and_changed_message(self):
        for changed in (
            ([],), ([{"notify_email": False}],), ([{"notify_email_sent_at": "sent"}],),
            (self.rows, {}), (self.rows, {"email": "other@example.test"}),
            ([{"user_id":"c"*32,"notify_email":True}], self.user),
            ([{"user_id":self.owner,"notify_email":True,"result_upload_ids":["clip"]}], self.user),
        ):
            self.requests.clear()
            self.run_delivery(self.rows, self.user, OSError("dropped"), *changed)
            self.assertEqual(len(self.calls("POST")), 1)
            self.assertFalse(self.calls("PATCH"))

    def test_failed_marker_write_does_not_resend_email(self):
        error = HTTPError("https://db.test",503,"busy",{},None)
        self.run_delivery(self.rows, self.user, {}, error, TimeoutError(), {})
        self.assertEqual(len(self.calls("POST")), 1)
        patches = self.calls("PATCH")
        self.assertEqual(len(patches), 3)
        self.assertEqual(len({req.data for req in patches}), 1)
        self.assertIn("user_id=eq."+self.owner, patches[0].full_url)
        self.assertIn("notify_email_sent_at=is.null", patches[0].full_url)

    def test_permanent_provider_refusal_is_not_retried(self):
        with self.assertRaises(HTTPError):
            self.run_delivery(self.rows, self.user, HTTPError("https://mail.test",422,"invalid",{},None))
        self.sleep.assert_not_called()
        self.assertEqual(len(self.calls("POST")), 1)
        self.assertFalse(self.calls("PATCH"))

    def test_repeated_lookup_errors_stop_without_sending(self):
        with self.assertRaises(TimeoutError):
            self.run_delivery(TimeoutError(), TimeoutError(), TimeoutError())
        self.assertEqual(len(self.requests), 3)
        self.assertFalse(self.calls("POST"))


if __name__ == "__main__":
    unittest.main()
