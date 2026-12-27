"""Run: python -m unittest scripts/test_caption_ass.py
The font measurements behind the burned caption size. No network, no real font files needed."""

import os
import struct
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import caption_ass as c  # noqa: E402


def font_file(cap=800, win=(1500, 500), widths=(500, 600, 700, 250), chars="AB C", cmap_format=4):
    """A font with 1000 units per em. `chars` are glyphs 0, 1, 2... of `widths`; ' ' uses the third."""
    codes = sorted((ord(ch), i) for i, ch in enumerate(chars))
    if cmap_format == 12:
        sub = struct.pack(">HH3I", 12, 0, 16 + 12 * len(codes), 0, len(codes)) + b"".join(struct.pack(">3I", k, k, g) for k, g in codes)
    else:
        seg = codes + [(0xFFFF, 0)]
        n = len(seg)
        sub = (struct.pack(">7H", 4, 16 + 8 * n, 0, 2 * n, 0, 0, 0) + b"".join(struct.pack(">H", k) for k, _ in seg) + b"\0\0"
               + b"".join(struct.pack(">H", k) for k, _ in seg) + b"".join(struct.pack(">H", (g - k) & 0xFFFF) for k, g in seg) + bytes(2 * n))
    os2 = bytearray(96)
    struct.pack_into(">H", os2, 0, 4)
    struct.pack_into(">2H", os2, 74, *win)
    struct.pack_into(">h", os2, 88, cap)
    tables = {
        b"OS/2": bytes(os2), b"cmap": struct.pack(">2H2HI", 0, 1, 3, 1, 12) + sub, b"head": bytes(18) + struct.pack(">H", 1000) + bytes(34),
        b"hhea": bytes(34) + struct.pack(">H", len(widths)), b"hmtx": b"".join(struct.pack(">Hh", w, 0) for w in widths),
    }
    directory, body, offset = b"", b"", 12 + 16 * len(tables)
    for tag, data in tables.items():
        directory += struct.pack(">4s3I", tag, 0, offset + len(body), len(data))
        body += data
    return b"\x00\x01\x00\x00" + struct.pack(">4H", len(tables), 0, 0, 0) + directory + body


class FontTest(unittest.TestCase):
    def load(self, family="Poppins", weight=900, name="Poppins-900.ttf", **k):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, name), "wb") as f:
                f.write(k.pop("data", None) or font_file(**k))
            return c.Font(family, weight, [d])

    def test_the_size_comes_from_the_installed_file(self):
        for fmt in (4, 12):
            font = self.load(cmap_format=fmt)
            self.assertEqual((font.cap, font.ascent, font.descent), (0.8, 1.5, 0.5))
            # libass makes ascent + descent equal to its size, so 100 CSS px need twice that here
            self.assertAlmostEqual(font.ass_size(100), 200)
            self.assertAlmostEqual(font.width("AB C"), 0.5 + 0.6 + 0.7 + 0.25)
            self.assertAlmostEqual(font.width("A\u4e00"), 1.5)

    def test_the_burned_capital_height_is_the_chosen_one_for_any_font(self):
        for cap, win in ((800, (1500, 500)), (700, (900, 300)), (500, (2000, 900))):
            with tempfile.TemporaryDirectory() as d:
                with open(os.path.join(d, "Rubik-900.ttf"), "wb") as f:
                    f.write(font_file(cap=cap, win=win))
                style = {"styleVersion": 2, "fontSize": 96, "fontFamily": "Rubik", "fontWeight": "Black"}
                (line,), _ = c.captions(style, [{"word": "A", "start": 0, "end": 1}], 1080, 1920, [d])
            self.assertAlmostEqual(float(line.split(",")[2]) / (sum(win) / 1000) * cap / 1000, 96, places=1)

    def test_a_missing_or_broken_file_falls_back_to_known_sizes(self):
        self.assertEqual(c.Font("Poppins", 900, []).cap, c.KNOWN_METRICS["Poppins"][0])
        font = self.load(data=font_file()[:200])
        self.assertIsNone(font.path)
        self.assertGreater(font.width("HELLO"), 2)

    def test_a_weight_the_family_lacks_uses_the_nearest_lighter_one(self):
        self.assertIsNotNone(self.load("Oswald", 900, "Oswald-700.ttf").path)
        self.assertIsNotNone(self.load("Anton", 700, "Anton-400.ttf").path)
        self.assertIsNotNone(self.load("Arial", 700, "LiberationSans-Bold.ttf").path)

    def test_only_weights_the_family_has_are_asked_for(self):
        for family, weights in {"Anton": (400, 400, 400), "Bebas Neue": (400, 400, 400), "Oswald": (400, 700, 700), "Arial": (400, 700, 700), "Poppins": (400, 700, 900)}.items():
            self.assertEqual(tuple(c.real_weight(family, w) for w in (400, 700, 900)), weights, family)
        for family, bold in (("Anton", "0"), ("Montserrat", "1")):
            (style,), _ = c.title("Hi", 1080, 1920, family=family, bold=True)
            self.assertEqual(style.split(",")[7], bold, family)

    def test_every_font_the_app_offers_has_known_sizes(self):
        self.assertEqual(set(c.KNOWN_METRICS), {*c.FONTS, "Arial"})


class NumberTest(unittest.TestCase):
    def test_anything_that_is_not_a_finite_number_is_the_default(self):
        for bad in (None, "x", [], {}, float("nan"), float("inf"), "1e999"):
            self.assertEqual(c.number(bad, 5, 0, 9), 5)
        self.assertEqual((c.number("3", 5, 0, 9), c.number(99, 5, 0, 9), c.number(0, 5, 0, 9)), (3, 9, 0))


class WordsTest(unittest.TestCase):
    def words(self, **style):
        return c.read_style(style)["words"]

    def test_styles_saved_before_words_keep_three_or_six(self):
        self.assertEqual((self.words(), self.words(lines=1), self.words(lines=3)), (3, 3, 6))
        for bad in (None, "2", "", True, [2], {}, float("nan"), float("inf"), 10 ** 400):
            self.assertEqual((self.words(words=bad, lines=1), self.words(words=bad, lines=3)), (3, 6), bad)

    def test_words_are_a_whole_number_from_one_to_six(self):
        for given, used in ((1, 1), (2, 2), (6, 6), (0, 1), (-4, 1), (2.9, 2), (7, 6), (1e9, 6)):
            words = self.words(words=given, lines=3)
            self.assertEqual((words, type(words)), (used, int), given)


if __name__ == "__main__":
    unittest.main()
