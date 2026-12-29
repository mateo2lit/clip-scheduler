import io
import json
import unittest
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


if __name__ == "__main__":
    unittest.main()
