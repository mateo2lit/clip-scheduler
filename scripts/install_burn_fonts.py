"""
Installs the caption and title fonts the app offers, for the video burn workflows.

The app's preview loads these families from Google Fonts, so the renders get them from the same
place: one plain TTF per family and weight. Each file is then labelled with its family name and
weight, because the subtitle renderer looks fonts up by those labels.

    python3 install_burn_fonts.py <fonts dir> [<cache dir>]

A font that can't be installed is reported as a workflow warning, and the others still install.
The cache dir is only filled with a complete set, so a partial one is never reused.

Used by .github/workflows/ai-clip-burn.yml and overlay-burn.yml.
Tests: scripts/test_install_burn_fonts.py
"""

import os
import re
import shutil
import struct
import sys
import time
import urllib.parse
import urllib.request

# Every family in SubtitleStyle["fontFamily"] except Arial (Liberation Sans, from apt), with the
# weights the preview uses: Regular 400, Bold 700, Black 900 where the family has them.
FONTS = {
    "Montserrat": (400, 700, 900),
    "Oswald": (400, 700),
    "Anton": (400,),
    "Bebas Neue": (400,),
    "Poppins": (400, 700, 900),
    "Rubik": (400, 700, 900),
}

CSS_API = "https://fonts.googleapis.com/css2"
FILE_HOST = "https://fonts.gstatic.com/"
# Browsers get split WOFF2 files; a plain client gets one whole TTF per weight.
HEADERS = {"User-Agent": "curl/8.0"}


def file_name(family, weight):
    return f"{family.replace(' ', '')}-{weight}.ttf"


def all_files():
    return [file_name(f, w) for f, weights in FONTS.items() for w in weights]


def get(url, attempts=3):
    for n in range(attempts):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=20) as resp:
                return resp.read()
        except Exception:
            if n == attempts - 1:
                raise
            time.sleep(2 * (n + 1))


def css_url(family):
    weights = ";".join(str(w) for w in FONTS[family])
    return f"{CSS_API}?family={urllib.parse.quote_plus(family)}:wght@{weights}"


def ttf_urls(css):
    """{weight: url} for the TrueType files in a Google Fonts stylesheet."""
    urls = {}
    for face in re.findall(r"@font-face\s*{(.*?)}", css, re.S):
        weight = re.search(r"font-weight:\s*(\d+)", face)
        url = re.search(r"url\((https://[^)\s]+\.ttf)\)", face)
        if weight and url and url.group(1).startswith(FILE_HOST):
            urls[int(weight.group(1))] = url.group(1)
    return urls


def _checksum(data):
    data += b"\0" * (-len(data) % 4)
    return sum(struct.unpack(f">{len(data) // 4}I", data)) & 0xFFFFFFFF


def _name_table(family, weight):
    style = "Bold" if weight == 700 else "Regular"
    full = f"{family} {weight}"
    names = {1: family, 2: style, 3: f"{full} clipdash", 4: full, 6: full.replace(" ", "-")}
    records, strings = b"", b""
    for name_id, text in names.items():
        raw = text.encode("utf-16-be")
        # Windows, Unicode BMP, US English
        records += struct.pack(">6H", 3, 1, 0x409, name_id, len(raw), len(strings))
        strings += raw
    return struct.pack(">3H", 0, len(names), 6 + len(records)) + records + strings


def label_font(data, family, weight):
    """Returns the font with its family name and weight set, so it is found as `family` at `weight`."""
    if data[:4] not in (b"\x00\x01\x00\x00", b"true", b"OTTO"):
        raise ValueError("not a TrueType font")
    count = struct.unpack(">H", data[4:6])[0]
    tables = {}
    for i in range(count):
        tag, _, offset, length = struct.unpack(">4s3I", data[12 + 16 * i: 28 + 16 * i])
        tables[tag] = data[offset: offset + length]
        if len(tables[tag]) != length:
            raise ValueError("truncated font")
    if b"fvar" in tables:
        raise ValueError("variable font, expected one weight per file")

    tables[b"name"] = _name_table(family, weight)

    os2 = bytearray(tables[b"OS/2"])
    struct.pack_into(">H", os2, 4, weight)                          # usWeightClass
    selection = struct.unpack_from(">H", os2, 62)[0] & ~0x61        # not italic, bold or regular
    struct.pack_into(">H", os2, 62, selection | (0x20 if weight == 700 else 0x40))
    tables[b"OS/2"] = bytes(os2)

    head = bytearray(tables[b"head"])
    struct.pack_into(">I", head, 8, 0)                              # checkSumAdjustment, set below
    struct.pack_into(">H", head, 44, 1 if weight == 700 else 0)     # macStyle
    tables[b"head"] = bytes(head)

    offset = 12 + 16 * len(tables)
    directory, body, head_at = b"", b"", 0
    for tag in sorted(tables):
        if tag == b"head":
            head_at = offset
        table = tables[tag]
        directory += struct.pack(">4s3I", tag, _checksum(table), offset, len(table))
        padded = table + b"\0" * (-len(table) % 4)
        body += padded
        offset += len(padded)
    font = bytearray(data[:4] + struct.pack(">H", len(tables)) + data[6:12] + directory + body)
    struct.pack_into(">I", font, head_at + 8, (0xB1B0AFBA - _checksum(bytes(font))) & 0xFFFFFFFF)
    return bytes(font)


def warn(message):
    print(f"::warning::{message}", flush=True)


def install(fonts_dir, cache_dir=None, fetch=get):
    """Returns the file names that couldn't be installed."""
    os.makedirs(fonts_dir, exist_ok=True)
    if cache_dir and all(os.path.isfile(os.path.join(cache_dir, n)) for n in all_files()):
        for name in all_files():
            shutil.copy(os.path.join(cache_dir, name), os.path.join(fonts_dir, name))
        print(f"Caption fonts: {len(all_files())} from cache", flush=True)
        return []

    missing = []
    for family, weights in FONTS.items():
        try:
            urls = ttf_urls(fetch(css_url(family)).decode("utf-8"))
        except Exception as e:
            print(f"{family}: font list not available ({type(e).__name__})", flush=True)
            urls = {}
        for weight in weights:
            name = file_name(family, weight)
            try:
                font = label_font(fetch(urls[weight]), family, weight)
                with open(os.path.join(fonts_dir, name), "wb") as f:
                    f.write(font)
            except Exception as e:
                print(f"{name}: not installed ({type(e).__name__})", flush=True)
                missing.append(name)

    if missing:
        warn(f"Caption fonts missing, text using them renders in a fallback font: {', '.join(missing)}")
    elif cache_dir:
        os.makedirs(cache_dir, exist_ok=True)
        for name in all_files():
            shutil.copy(os.path.join(fonts_dir, name), os.path.join(cache_dir, name))
    print(f"Caption fonts: {len(all_files()) - len(missing)} of {len(all_files())} installed", flush=True)
    return missing


if __name__ == "__main__":
    # A missing font is a warning, not a failure: the clip still renders
    install(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
