# Run: python -m unittest scripts/test_ai_clips_allowance.py
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ai_clips_allowance as allowance


class MinutesLeft(unittest.TestCase):
    def left(self, pages):
        self.queries = []

        def fetch(query):
            self.queries.append(query)
            if "team_id" not in query:
                return [{"team_id": "t1", "created_at": "2026-12-26T08:00:00+00:00"}]
            return pages[query["offset"] // allowance.PAGE]

        return allowance.minutes_left("job-1", fetch)

    def test_counts_the_teams_other_jobs_of_the_month(self):
        self.assertEqual(self.left([[{"source_duration_minutes": 100.5}, {"source_duration_minutes": None}]]), 199.5)
        usage = self.queries[1]
        self.assertEqual(usage["team_id"], "eq.t1")
        self.assertEqual(usage["id"], "neq.job-1")
        self.assertEqual(usage["status"], "neq.failed")
        self.assertEqual(usage["created_at"], "gte.2026-12-01T00:00:00Z")

    def test_never_below_zero(self):
        self.assertEqual(self.left([[{"source_duration_minutes": 400}]]), 0)

    def test_reads_every_page(self):
        full = [{"source_duration_minutes": 0.1}] * allowance.PAGE
        self.assertAlmostEqual(self.left([full, [{"source_duration_minutes": 50}]]), 150, places=3)


class TooLong(unittest.TestCase):
    def test_only_a_known_length_over_a_known_allowance_stops_a_job(self):
        self.assertIsNone(allowance.too_long_message("7200", "120"))
        self.assertIsNone(allowance.too_long_message("7255", "120"))  # rounding
        for seconds, left in [("NA", "0"), ("", "0"), ("nan", "0"), ("inf", "0"), ("7200", None), ("7200", "")]:
            self.assertIsNone(allowance.too_long_message(seconds, left))
        self.assertEqual(
            allowance.too_long_message("7300", "119.6"),
            "This video is 122 minutes long, and your team has 119 minutes of AI Clips left this month. "
            "No minutes were used. Try a shorter video.",
        )

    def test_check_command(self):
        with tempfile.TemporaryDirectory() as d:
            left, error = os.path.join(d, "left.txt"), os.path.join(d, "error.txt")
            self.assertEqual(allowance.main(["check", left, error, "99999"]), 0)  # no allowance read
            with open(left, "w") as f:
                f.write("10.0")
            self.assertEqual(allowance.main(["check", left, error, "600"]), 0)
            self.assertFalse(os.path.exists(error))
            self.assertEqual(allowance.main(["check", left, error, "6000"]), 3)
            with open(error, encoding="utf-8") as f:
                self.assertIn("100 minutes long", f.read())

    def test_a_failed_read_does_not_stop_the_job(self):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "left.txt")
            os.environ.pop("SUPABASE_SERVICE_ROLE_KEY", None)
            os.environ["JOB_ID"] = "x"
            self.assertEqual(allowance.main(["left", out]), 0)
            self.assertFalse(os.path.exists(out))


if __name__ == "__main__":
    unittest.main()
