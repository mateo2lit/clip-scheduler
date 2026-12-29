import json
from pathlib import Path
import tempfile
from threading import Event
import unittest
from unittest.mock import patch
from scripts.ai_clips_cut import run, Closed


class Store:
    def __init__(self):
        self.ids = []
        self.published = []
        self.saving = Event()
        self.encoding = Event()

    def active(self):
        pass

    def save(self, path, index, uid):
        self.ids.append((index, uid))
        if index == 0:
            self.saving.set()
            if not self.encoding.wait(3):
                raise AssertionError("Encoding did not overlap")
        if index == 1 or len(self.ids) == 1:
            raise OSError("Connection dropped")

    def publish(self, r):
        self.published.append(list(r["result_titles"]))


class Pipeline(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        (self.folder/"moments.json").write_text(json.dumps([
            dict(start=10*i, end=10*i+10, score=i*30, title=str(i)) for i in range(3)]))
        (self.folder/"word_segments.json").write_text('[{"start":22,"end":23,"word":"hi"}]')
        self.store = Store()

    @patch("scripts.ai_clips_cut.time.sleep")
    def test_order_overlap_and_retries(self, _):
        def cut(source, path, start, end):
            if start == 6:  # second clip begins four seconds before the chosen moment
                self.assertTrue(self.store.saving.wait(3))
                self.store.encoding.set()
            path.write_bytes(b"clip")
        r = run(self.folder, self.store, cut)
        self.assertEqual(self.store.published, [["2"], ["2","0"]])
        self.assertEqual(self.store.ids[0], self.store.ids[1])
        self.assertEqual([i for i,_ in self.store.ids], [0,0,1,1,1,2])
        self.assertEqual([m["index"] for m in r["result_moments_json"]], [0,1])
        self.assertEqual(r["result_subtitles"][0][0]["word"], "hi")
        self.assertEqual(r["result_subtitles"][0][0]["start"],6)
        self.assertEqual(r["result_moments_json"][0]["media_start"],16)

    def test_cancellation_stops_new_cuts(self):
        def closed():
            raise Closed()
        self.store.active = closed
        with self.assertRaises(Closed):
            run(self.folder, self.store)
        self.assertFalse(self.store.ids)

    @patch("scripts.ai_clips_cut.time.sleep")
    @patch("scripts.ai_clips_cut.subprocess.check_output", return_value=b"27.25")
    def test_progress_outage_keeps_saved_clips_and_clamps_metadata(self, *_):
        self.store.encoding.set()
        def publish(_):
            raise OSError("offline")
        self.store.publish = publish
        results = run(self.folder, self.store, lambda _, path, a, b: path.write_bytes(b"ok"))
        self.assertEqual(results["result_titles"], ["2", "0"])
        first = results["result_moments_json"][0]
        self.assertEqual((first["end_sec"], first["media_end"]), (27.25, 27.25))
        self.assertEqual(json.loads((self.folder/"ai_clips_results.json").read_text()), results)

    @patch("scripts.ai_clips_cut.time.sleep")
    def test_closed_while_publishing_propagates(self, _):
        self.store.encoding.set()
        def publish(_):
            raise Closed()
        self.store.publish = publish
        with self.assertRaises(Closed):
            run(self.folder, self.store, lambda _, path, a, b: path.write_bytes(b"ok"))
        self.assertFalse((self.folder/"ai_clips_results.json").exists())

    @patch("scripts.ai_clips_cut.time.sleep")
    @patch("scripts.ai_clips_cut.subprocess.check_output", return_value=b"15")
    def test_incomplete_encodes_are_removed_and_out_of_range_picks_skipped(self, *_):
        starts = []
        def cut(source, path, start, end):
            starts.append(start)
            path.write_bytes(b"partial")
            raise OSError("encode interrupted")
        with self.assertRaisesRegex(ValueError, "No playable clips"):
            run(self.folder, self.store, cut)
        self.assertEqual(starts, [6]*3 + [0]*3)
        self.assertFalse(list(self.folder.glob("clip_*.mp4")))
        self.assertFalse(self.store.ids)
