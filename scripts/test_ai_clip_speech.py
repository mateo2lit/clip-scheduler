import io
import json
import tempfile
import wave
import unittest
from pathlib import Path
from scripts.ai_clips_speech import transcribe


class TestSpeech(unittest.TestCase):
    def test_word_offsets_across_requests(self):
        with tempfile.TemporaryDirectory() as folder:
            file = str(Path(folder)/"input.wav")
            with wave.open(file,"wb") as target:
                target.setparams((1,2,100,0,"NONE",""))
                target.writeframes(bytes(200*602))
            def send(req,timeout):
                self.assertIn(b"whisper-large-v3-turbo",req.data)
                return io.BytesIO(json.dumps({"words":[dict(start=0,end=1,word="hi")],
                              "segments":[dict(start=0,end=1,text="hi")]}).encode())
            words,lines=transcribe(file,"test",send)
            self.assertEqual([w["start"] for w in words],[0,600])
            self.assertIn("600.0s",lines[1])

    def test_incomplete_audio_fails_before_sending_or_repeating_a_chunk(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"short.wav"
            with wave.open(str(path), "wb") as target:
                target.setparams((1, 2, 100, 0, "NONE", ""))
                target.writeframes(bytes(200))
            path.write_bytes(path.read_bytes()[:-10])
            with self.assertRaisesRegex(ValueError, "Incomplete audio"):
                transcribe(str(path), "test", lambda *a, **kw: self.fail("Incomplete audio sent"))

    def test_timestamps_stay_inside_audio_and_missing_words_trigger_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder)/"short.wav")
            with wave.open(path, "wb") as target:
                target.setparams((1, 2, 100, 0, "NONE", ""))
                target.writeframes(bytes(200))
            answer = {"words": [dict(start=-0.1,end=1.2,word="hi")],
                      "segments": [dict(start=-0.2,end=1.2,text="hi")]}
            def send(req, timeout):
                return io.BytesIO(json.dumps(answer).encode())
            self.assertEqual(transcribe(path,"test",send),
                             ([{"start":0,"end":1,"word":"hi"}], ["[0.0s-1.0s] hi"]))
            answer["words"] = []
            with self.assertRaisesRegex(ValueError, "Missing usable"):
                transcribe(path,"test",send)
            answer["segments"] = []
            self.assertEqual(transcribe(path,"test",send), ([], []))
