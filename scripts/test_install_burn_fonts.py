"""Run: python -m unittest scripts/test_install_burn_fonts.py
Caption fonts for the burn workflows: every family the app offers is installed under its own name
and weight, and a font that can't be installed is reported. No network."""

import contextlib
import io
import os
import re
import struct
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import install_burn_fonts as f  # noqa: E402


def fake_font(extra=()):
    tables = {b"head": bytes(54), b"OS/2": struct.pack(">hH", 0, 100) + bytes(74), b"name": b"old", b"glyf": b"12345", **dict(extra)}
    directory, body, offset = b"", b"", 12 + 16 * len(tables)
    for tag, data in tables.items():
        directory += struct.pack(">4s3I", tag, 0, offset + len(body), len(data))
        body += data
    return b"\x00\x01\x00\x00" + struct.pack(">4H", len(tables), 0, 0, 0) + directory + body


def read_font(data):
    tables = {}
    for i in range(struct.unpack(">H", data[4:6])[0]):
        tag, checksum, offset, length = struct.unpack(">4s3I", data[12 + 16 * i: 28 + 16 * i])
        tables[tag] = data[offset: offset + length]
        if tag != b"head":
            assert checksum == f._checksum(tables[tag])
    _, count, strings = struct.unpack(">3H", tables[b"name"][:6])
    names = {}
    for i in range(count):
        *_, name_id, length, at = struct.unpack(">6H", tables[b"name"][6 + 12 * i: 18 + 12 * i])
        names[name_id] = tables[b"name"][strings + at: strings + at + length].decode("utf-16-be")
    return tables, names


def css(family):
    return "".join(
        f"@font-face {{ font-family: '{family}'; font-weight: {w}; src: url(https://fonts.gstatic.com/s/x/{family.replace(' ', '')}{w}.ttf) format('truetype'); }}\n"
        for w in f.FONTS[family]).encode()


def fetch_ok(url):
    if url.startswith(f.CSS_API):
        family = re.search(r"family=([^:]+)", url).group(1).replace("+", " ")
        return css(family)
    assert url.startswith(f.FILE_HOST)
    return fake_font()


class Fonts(unittest.TestCase):
    def install(self, fetch, cache=None):
        out = io.StringIO()
        d = tempfile.mkdtemp()
        with contextlib.redirect_stdout(out):
            missing = f.install(d, cache, fetch)
        return d, missing, out.getvalue()

    def test_every_family_the_app_offers_is_installed(self):
        with open(os.path.join(HERE, "../src/app/ai-clips/types.ts"), encoding="utf-8") as t:
            offered = re.findall(r'"([^"]+)"', re.search(r"fontFamily: ([^;]+);", t.read()).group(1))
        self.assertEqual(set(offered) - {"Arial"}, set(f.FONTS))  # Arial is Liberation Sans, from apt
        d, missing, _ = self.install(fetch_ok)
        self.assertEqual(missing, [])
        self.assertEqual(sorted(os.listdir(d)), sorted(f.all_files()))

    def test_fonts_are_labelled_with_family_and_weight(self):
        tables, names = read_font(f.label_font(fake_font(), "Montserrat", 900))
        self.assertEqual(names[1], "Montserrat")
        self.assertEqual(struct.unpack_from(">H", tables[b"OS/2"], 4)[0], 900)
        self.assertEqual(tables[b"glyf"], b"12345")
        _, names = read_font(f.label_font(fake_font(), "Bebas Neue", 400))
        self.assertEqual((names[1], names[6]), ("Bebas Neue", "Bebas-Neue-400"))

    def test_the_file_checksum_is_valid(self):
        self.assertEqual(f._checksum(f.label_font(fake_font(), "Oswald", 700)), 0xB1B0AFBA)

    def test_error_pages_and_variable_fonts_are_refused(self):
        with self.assertRaises(ValueError):
            f.label_font(b"<!DOCTYPE html>404", "Oswald", 400)
        with self.assertRaises(ValueError):
            f.label_font(fake_font([(b"fvar", b"x")]), "Oswald", 400)

    def test_only_font_files_from_google_are_used(self):
        self.assertEqual(f.ttf_urls("@font-face { font-weight: 400; src: url(https://other.example/a.ttf) }"), {})

    def test_a_missing_font_warns_and_the_rest_still_install(self):
        def fetch(url):
            if "Montserrat900" in url:
                raise OSError("404")
            return fetch_ok(url)
        cache = os.path.join(tempfile.mkdtemp(), "cache")
        d, missing, log = self.install(fetch, cache)
        self.assertEqual(missing, ["Montserrat-900.ttf"])
        self.assertRegex(log, r"::warning::.*Montserrat-900\.ttf")
        self.assertEqual(len(os.listdir(d)), len(f.all_files()) - 1)
        self.assertFalse(os.path.exists(cache), "an incomplete set must not be cached")

    def test_a_complete_cache_is_reused_without_downloads(self):
        cache = os.path.join(tempfile.mkdtemp(), "cache")
        self.install(fetch_ok, cache)

        def no_network(url):
            raise AssertionError("downloaded " + url)
        d, missing, _ = self.install(no_network, cache)
        self.assertEqual((missing, len(os.listdir(d))), ([], len(f.all_files())))


if __name__ == "__main__":
    unittest.main()
