import io
import unittest
import wave
from scripts.ai_clips_moments import refine,energy_peaks


class TestSignals(unittest.TestCase):
    def test_snap_and_dedupe(self):
        picks = [{"start":1,"end":12},{"start":2,"end":11},{"start":30,"end":44}]
        words = [{"start":0,"end":5,"word":"One"},{"start":5,"end":11,"word":"end."},
                 {"start":11.1,"end":14,"word":"Another"}]
        self.assertEqual(refine(picks,words,45), [{"start":0,"end":11},{"start":30,"end":44}])

    def test_loud_signal(self):
        audio=io.BytesIO()
        with wave.open(audio,"wb") as target:
            target.setparams((1,2,16000,0,"NONE",""))
            target.writeframes(bytes(32000)*4+bytes([10,50])*16000)
        audio.seek(0)
        with wave.open(audio,"rb") as src:
            self.assertEqual(energy_peaks(src),[4])
