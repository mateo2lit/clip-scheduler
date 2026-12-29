"""Run: python -m unittest scripts/test_ai_clips_moments.py
What Claude is asked for, and which of its answers are used, for small and large AI Clips jobs."""

import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ai_clips_moments as m  # noqa: E402


def lines(minutes, text="word " * 20, step=8):
    """A transcript with a line every `step` seconds."""
    return "\n".join(f"[{t:.1f}s-{t + step:.1f}s] {text.strip()}" for t in range(0, minutes * 60, step))


class FitTranscript(unittest.TestCase):
    def test_a_two_hour_video_is_sent_whole(self):
        transcript = lines(120)
        self.assertGreater(len(transcript), 90_000)
        self.assertEqual(m.fit_transcript(transcript), (transcript, False))

    def test_a_longer_one_is_sampled_across_the_whole_video(self):
        transcript = lines(360)
        text, sampled = m.fit_transcript(transcript)
        self.assertTrue(sampled)
        self.assertLessEqual(len(text), m.MAX_TRANSCRIPT_CHARS)
        self.assertGreater(len(text), m.MAX_TRANSCRIPT_CHARS * 0.9)
        # Every 5-minute window is there, the last one included, and lines are whole
        shown = {int(float(l[1:].split("s-")[0]) // 300) for l in text.split("\n") if l.startswith("[") and l != m.SKIPPED}
        self.assertEqual(shown, set(range(72)))
        originals = set(transcript.split("\n"))
        self.assertTrue(all(l in originals or l == m.SKIPPED for l in text.split("\n")))
        self.assertIn(m.SKIPPED, text)

    def test_quiet_parts_leave_their_room_to_busy_ones(self):
        busy, quiet = "talk " * 40, "hm"
        transcript = "\n".join(
            f"[{t}.0s-{t + 4}.0s] {(quiet if t >= 3600 else busy).strip()}" for t in range(0, 7200, 4))
        text, sampled = m.fit_transcript(transcript, limit=120_000)
        self.assertTrue(sampled)
        self.assertGreater(len(text), 110_000)
        self.assertIn("[7196.0s-7200.0s] hm", text)


class Prompt(unittest.TestCase):
    def test_the_users_choices_reach_the_prompt(self):
        prompt, stats = m.build_prompt("[0.0s-9.0s] hello", {
            "clip_count": 4, "genre": "podcast", "clip_length": "long", "auto_hook": True, "moment_prompt": "pricing",
        }, 4200)
        for part in ("4 best moments", "This is a podcast video.", "90-180 seconds long", "about: pricing",
                     "strong hook or attention-grabbing opening", "4200 seconds", "[0.0s-9.0s] hello"):
            self.assertIn(part, prompt)
        self.assertEqual(stats, {"transcript_chars": 17, "sent_chars": 17, "sampled": False})

    def test_defaults(self):
        prompt, _ = m.build_prompt("x", {}, 60)
        self.assertIn("30-120 seconds long", prompt)
        self.assertNotIn("This is a", prompt)
        self.assertNotIn("Prioritize", prompt)
        self.assertNotIn("attention-grabbing", m.build_prompt("x", {"auto_hook": "false"}, 60)[0])

    def test_a_sampled_transcript_says_so(self):
        self.assertIn("parts of the transcript are left out", m.build_prompt(lines(360), {}, 21600)[0])


class Moments(unittest.TestCase):
    def pick(self, items, duration=3600, **settings):
        return m.parse_moments(json.dumps(items), settings, duration)

    def test_best_first_and_clean(self):
        got = self.pick([{"start": 10, "end": 50, "title": "a", "score": 40},
                         {"start": "100.04", "end": 160, "title": "b", "hook_title": " hook ", "score": "91", "reason": "r"}])
        self.assertEqual([g["title"] for g in got], ["b", "a"])
        self.assertEqual(got[0], {"start": 100.0, "end": 160.0, "title": "b", "hook_title": "hook", "score": 91, "reason": "r"})

    def test_long_clips_keep_their_ending(self):
        self.assertEqual(self.pick([{"start": 0, "end": 170}], clip_length="long")[0]["end"], 170)
        self.assertEqual(self.pick([{"start": 0, "end": 400}], clip_length="long")[0]["end"], 180)
        self.assertEqual(self.pick([{"start": 0, "end": 60}], clip_length="short")[0]["end"], 60)
        self.assertEqual(self.pick([{"start": 0, "end": 170}])[0]["end"], 120)

    def test_moments_outside_the_video_are_dropped_not_replaced(self):
        got = self.pick([{"start": 5000, "end": 5060}, {"start": 3570, "end": 3700}, {"start": 5, "end": 7},
                         {"start": None, "end": 9}, {"start": "NaN", "end": 60}, "junk"], clip_count=5)
        self.assertEqual([(g["start"], g["end"]) for g in got], [(3570.0, 3600)])

    def test_an_unusable_answer_gives_nothing(self):
        for reply in ("", None, "I can't help with that.", "[{broken", "[]", '{"start": 1}'):
            self.assertEqual(m.parse_moments(reply, {}, 600), [])

    def test_code_fences_and_extra_items(self):
        reply = "```json\n" + json.dumps([{"start": i * 60, "end": i * 60 + 40, "score": i} for i in range(9)]) + "\n```"
        got = m.parse_moments(reply, {"clip_count": 3}, 3600)
        self.assertEqual([g["score"] for g in got], [8, 7, 6])

    def test_duplicates_and_audio_gaps_do_not_consume_the_limit(self):
        candidates = [dict(start=10, end=30, score=99), dict(start=12, end=32, score=92),
                      dict(start=40, end=60, score=89), dict(start=80, end=100, score=85)]
        picks = m.parse_moments(json.dumps(candidates), {"clip_count": 2}, 120,
                                gaps=[dict(start=50, end=52)])
        self.assertEqual([pick["score"] for pick in picks], [99, 85])

    def test_imprecise_words_and_rounded_picks_cannot_extend_past_the_video(self):
        words = [None, {"start":"bad", "end":7}, {"start":-1, "end":1},
                 {"start":8, "end":11, "word":"done"}]
        out = m.parse_moments('[{"start":0, "end":10.9}]', {}, 9.97, words)
        self.assertEqual([(p["start"], p["end"]) for p in out], [(0, 9.97)])

    def test_quoted_sentences_snap_and_missing_audio_is_avoided(self):
        words = [{"start":12, "end":14, "word":"Next"},
                 {"start":10, "end":11.9, "word":"done!”"}]
        picks = [{"start":0,"end":11}, {"start":13,"end":25}]
        self.assertEqual(m.refine(picks, words, 30), [{"start":0,"end":11.9},{"start":12,"end":25}])
        self.assertEqual(m.refine(picks, words, 30, gaps=[{"start":11.2,"end":12.2}]), picks)

    def test_unknown_duration_keeps_the_moments(self):
        self.assertEqual(len(self.pick([{"start": 10, "end": 50}], duration=0)), 1)


class Command(unittest.TestCase):
    def run_op(self, request):
        out = subprocess.run([sys.executable, "-I", os.path.join(HERE, "ai_clips_moments.py")],
                             input=json.dumps(request).encode(), capture_output=True, check=True)
        self.assertEqual(out.stderr, b"")
        return json.loads(out.stdout)

    def test_prompt_and_moments(self):
        r = self.run_op({"op": "prompt", "transcript": "[0.0s-3.0s] café “quoted” 日本", "settings": {"clip_count": 3}, "duration": 90})
        self.assertIn("café “quoted” 日本", r["prompt"])
        r = self.run_op({"op": "moments", "reply": '[{"start": 1, "end": 40, "title": "é"}]', "settings": {}, "duration": 90})
        self.assertEqual(r["moments"][0]["title"], "é")


if __name__ == "__main__":
    unittest.main()
