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
