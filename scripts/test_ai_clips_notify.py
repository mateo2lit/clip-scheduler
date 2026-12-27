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
            self.assertEqual(len(calls), 3 if rows else 1)
            if rows:
                self.assertIn("/ai-clips/"+id, json.loads(calls[-1].data)["html"])


if __name__ == "__main__":
    unittest.main()
