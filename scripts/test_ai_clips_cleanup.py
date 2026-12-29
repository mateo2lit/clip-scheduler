import io
import json
import unittest

from scripts.ai_clips_cleanup import cleanup


JOB = "11111111-1111-4111-a111-111111111111"
TEAM = "22222222-2222-4222-a222-222222222222"
PATH = f"{TEAM}/ai_source_{JOB}.mp4"
ENV = {"JOB_ID": JOB, "SUPABASE_SERVICE_ROLE_KEY": "dummy", "SUPABASE_URL": "https://db.test"}
ROW = {"status": "done", "team_id": TEAM, "source_file_path": PATH, "result_upload_ids": ["clip"]}


class Cleanup(unittest.TestCase):
    def run_mock(self, row=ROW, refs=None, errors=0):
        calls, waits = [], []

        def send(request, timeout):
            nonlocal errors
            self.assertEqual(timeout, 10)
            method = request.get_method()
            calls.append((method, request.full_url, request.data))
            data = ([row] if row else []) if "ai_clip_jobs" in request.full_url else (refs or [])
            response = io.BytesIO(json.dumps(data).encode())
            response.status = 200
            if method == "DELETE" and errors:
                response.status = 503
                errors -= 1
            return response

        self.calls = calls
        self.waits = waits
        cleanup(ENV, send, waits.append)

    def test_verified_source_and_bounded_retry(self):
        for status in ("done", "failed"):
            self.run_mock({**ROW, "status": status}, errors=1)
            self.assertEqual(self.waits, [2])
            self.assertEqual([m for m, _, _ in self.calls], ["GET", "GET", "DELETE", "GET", "GET", "DELETE", "PATCH"])
            self.assertIn("processing_path=eq.small&source_bucket=eq.clips&status=in.(done,failed)", self.calls[0][1])
            self.assertEqual(json.loads(self.calls[-2][2]), {"prefixes": [PATH]})
            self.assertIn("team_id=eq." + TEAM + "&source_file_path=eq." + PATH, self.calls[-1][1])
            self.assertEqual(json.loads(self.calls[-1][2]), {"source_file_path": ""})

    def test_never_delete_when_source_could_be_in_use(self):
        for change in ({"source_url": "https://example.test"}, {"status": "cutting"}, {"result_upload_ids": []},
                       {"source_file_path": PATH + ".bak"}, {"team_id": JOB}, {"source_file_path": "local/" + JOB}):
            self.run_mock({**ROW, **change})
            self.assertTrue(all(method == "GET" for method, _, _ in self.calls))
        self.run_mock(refs=[{"id": "still-used"}])
        self.assertTrue(all(method == "GET" for method, _, _ in self.calls))
        self.run_mock(row=None)
        self.assertEqual(len(self.calls), 1)

    def test_exhaustion_preserves_path_for_nightly_recovery(self):
        with self.assertRaises(OSError):
            self.run_mock(errors=5)
        self.assertEqual(self.waits, [2, 5])
        self.assertEqual(sum(method == "DELETE" for method, _, _ in self.calls), 3)
        self.assertFalse(any(method == "PATCH" for method, _, _ in self.calls))


if __name__ == "__main__":
    unittest.main()
