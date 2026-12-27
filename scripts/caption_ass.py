"""
Turns a caption style and timed words into libass subtitles, for the video burn workflows.

One definition of size: `fontSize` in a version 2 style is the height of a capital letter, in pixels
on a 1080x1920 frame, whatever the font. `frame_scale` fits that to the real frame. Titles and text
layers keep the size their editor always showed: CSS pixels on the same frame. libass measures a font
by its Windows ascent + descent instead, so every size goes through Font.ass_size().

src/lib/captionStyle.ts holds the same rules for the app's preview. scripts/test-caption-style.mjs
runs both on the same input and compares them: change one, change the other.

Used by .github/workflows/ai-clip-burn.yml and overlay-burn.yml. Standard library only.
"""

import json
import math
import os
import re
import struct
import subprocess
import unicodedata

from install_burn_fonts import FONTS, file_name

STYLE_VERSION = 2
FRAME_W, FRAME_H = 1080, 1920
MIN_SIZE, MAX_SIZE, DEFAULT_SIZE = 48, 160, 77     # capital letters: 2.5%, 8.3% and 4% of the height
MAX_OUTLINE = 20                                   # percent of the capital letter height
CAPTION_MARGIN = 0.11                              # of the frame width, on each side: clear of the apps' buttons
TITLE_MARGIN = 0.08
EDGE_MARGIN = 0.02                                 # of the frame height, top and bottom
LINE_PITCH = 1.75                                  # line to line, in capital letter heights
MAX_LINES = 3
MAX_WORDS = 6                                      # on screen at once
POSITIONS = {"top": 0.22, "middle": 0.5}           # centre of the caption; anything else is DEFAULT_Y
DEFAULT_Y = 0.70
TITLE_LINES = 4
TITLE_TOP, TITLE_BOTTOM = 0.09, 0.84               # box edge: below the apps' top bar, above their buttons
TITLE_PAD_X, TITLE_PAD_Y = 0.35, 0.15              # around the title text, em
PAUSE = 0.4                                        # a longer silence starts a new caption, seconds
HOLD = 0.8                                         # how long a caption stays up in a silence, seconds
POP = ((0, 82), (90, 107), (170, 100))             # (ms, percent) after a caption appears

# Styles saved before version 2 held a libass size in video pixels, 8 to 120, which burned at a
# quarter to 2.8% of the height. Old size -> new size: the order is kept, the old default becomes the
# new one, and nothing comes out tiny or giant.
OLD_SIZES = ((8, 48), (36, 67), (80, 77), (120, 115))
# (old, new) of the presets there were then
OLD_PRESET_SIZES = {"karaoke": (40, 77), "beasty": (44, 84), "deep_diver": (36, 68), "youshaei": (48, 84), "pod_p": (38, 68)}

# Without the font file: (capital height, Windows ascent, Windows descent, average capital width), em
KNOWN_METRICS = {
    "Montserrat": (0.7, 1.109, 0.453, 0.80), "Oswald": (0.81, 1.325, 0.377, 0.55), "Anton": (0.859, 1.404, 0.329, 0.50),
    "Bebas Neue": (0.7, 0.95, 0.35, 0.42), "Poppins": (0.698, 1.135, 0.627, 0.78), "Rubik": (0.7, 1.08, 0.46, 0.72),
    "Arial": (0.688, 0.905, 0.212, 0.74),
}
LIBERATION_DIR = "/usr/share/fonts/truetype/liberation"


# ── Reading untrusted style values ───────────────────────────────────────────

def number(value, default, low, high):
    """A finite number within limits. Styles come from the browser, so any field can hold anything."""
    try:
        n = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return max(low, min(high, n)) if math.isfinite(n) else default


def ass_color(value, default="#FFFFFF", alpha=0):
    m = re.fullmatch(r"#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})", str(value).strip())
    r, g, b = (m or re.fullmatch(r"#(..)(..)(..)", default)).groups()
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def safe_family(value, default="Montserrat"):
    """Only a font the app offers: the name goes into the subtitle file as it is."""
    return value if value in FONTS or value in ("Arial", "Liberation Sans") else default


def esc(text):
    """Text that libass draws as it is written: no override tags, line breaks or extra events."""
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Zl", "Zp") else c for c in str(text))
    # libass has no escape for a backslash; a word joiner after it stops \N, \h and \{ from forming
    return text.replace("\\", "\\\u2060").replace("{", "\\{").replace("}", "\\}")


def esc_lines(text):
    return "\\N".join(esc(line) for line in re.split(r"\r\n|\r|\n", str(text)))


def fmt_time(s):
    # H:MM:SS.cs, with a period: the fields of a Dialogue line are separated by commas
    cs = max(0, round(float(s) * 100))
    return f"{cs // 360000}:{cs % 360000 // 6000:02d}:{cs % 6000 // 100:02d}.{cs % 100:02d}"


# ── Frame ────────────────────────────────────────────────────────────────────

def frame_size(path):
    """(width, height) as the video is shown. Phones often store an upright video sideways with a
    rotation flag; ffmpeg turns it before the captions go on, so sizes must use the turned frame."""
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "json", path],
        capture_output=True, text=True)
    try:
        stream = json.loads(probe.stdout)["streams"][0]
        w, h = int(stream["width"]), int(stream["height"])
    except Exception:
        return FRAME_H, FRAME_W
    turns = [d["rotation"] for d in stream.get("side_data_list") or [] if "rotation" in d]
    turns.append((stream.get("tags") or {}).get("rotate", 0))
    return (h, w) if round(number(turns[0], 0, -3600, 3600)) % 180 == 90 else (w, h)


def frame_scale(w, h):
    """Real pixels per pixel of the 1080x1920 frame. Sizes follow the height, so a caption is the same
    share of a portrait, square or landscape video; a frame narrower than 9:16 follows its width."""
    return min(w / FRAME_W, h / FRAME_H)


# ── Fonts ────────────────────────────────────────────────────────────────────

def real_weight(family, weight):
    """The heaviest weight the family really has, up to `weight`. Asking for more makes libass fake it."""
    have = FONTS.get(family, (400, 700))   # Arial, which is Liberation Sans here
    return max((w for w in have if w <= weight), default=min(have))


class Font:
    """The measurements of one font file, in em, or the known ones when the file isn't there."""

    def __init__(self, family="Montserrat", weight=400, dirs=()):
        self.advances, self.path = None, None
        self.weight = real_weight(family, weight)
        self.cap, self.ascent, self.descent, self.average = KNOWN_METRICS.get(family, KNOWN_METRICS["Arial"])
        if family in FONTS:
            name = file_name(family, self.weight)
        else:
            name = "LiberationSans-Bold.ttf" if self.weight >= 700 else "LiberationSans-Regular.ttf"
        for folder in (*dirs, LIBERATION_DIR):
            path = os.path.join(folder, name)
            if os.path.isfile(path):
                try:
                    self._read(path)
                    self.path = path
                    break
                except (struct.error, KeyError, IndexError, ZeroDivisionError, ValueError) as e:
                    print(f"{name}: can't be measured ({type(e).__name__}), using known sizes", flush=True)

    def _read(self, path):
        with open(path, "rb") as f:
            data = f.read()
        t = {}
        for i in range(struct.unpack_from(">H", data, 4)[0]):
            tag, _, offset, length = struct.unpack_from(">4s3I", data, 12 + 16 * i)
            t[tag] = data[offset: offset + length]
        em = struct.unpack_from(">H", t[b"head"], 18)[0]
        ascent, descent = struct.unpack_from(">2H", t[b"OS/2"], 74)
        cap = struct.unpack_from(">h", t[b"OS/2"], 88)[0] if struct.unpack_from(">H", t[b"OS/2"])[0] >= 2 else 0
        if ascent + descent <= 0:
            raise ValueError("no Windows metrics")
        count = struct.unpack_from(">H", t[b"hhea"], 34)[0]
        widths = [struct.unpack_from(">H", t[b"hmtx"], 4 * i)[0] / em for i in range(count)]
        self.advances = {char: widths[min(glyph, count - 1)] for char, glyph in self._cmap(t[b"cmap"]).items()}
        self.cap, self.ascent, self.descent = (cap / em if cap > 0 else self.cap), ascent / em, descent / em

    @staticmethod
    def _cmap(t):
        """{character code: glyph number} of the Unicode table."""
        tables = {}
        for i in range(struct.unpack_from(">H", t, 2)[0]):
            platform, encoding, at = struct.unpack_from(">2HI", t, 4 + 8 * i)
            if platform in (0, 3):
                tables[struct.unpack_from(">H", t, at)[0]] = at
        chars = {}
        if 12 in tables:
            at = tables[12]
            for i in range(struct.unpack_from(">I", t, at + 12)[0]):
                first, last, glyph = struct.unpack_from(">3I", t, at + 16 + 12 * i)
                for c in range(first, min(last, first + 0xFFFF) + 1):
                    chars[c] = glyph + c - first
        else:
            at = tables[4]
            n = struct.unpack_from(">H", t, at + 6)[0] // 2
            row = lambda k, sign: struct.unpack_from(f">{n}{sign}", t, at + 14 + 2 * n * k + (2 if k else 0))  # noqa: E731
            ends, starts, deltas, offsets = row(0, "H"), row(1, "H"), row(2, "h"), row(3, "H")
            for i in range(n):
                for c in range(starts[i], ends[i] + 1):
                    if c == 0xFFFF:
                        continue
                    glyph = c
                    if offsets[i]:
                        glyph = struct.unpack_from(">H", t, at + 16 + 6 * n + 2 * i + offsets[i] + 2 * (c - starts[i]))[0]
                        if glyph == 0:
                            continue
                    chars[c] = (glyph + deltas[i]) & 0xFFFF
        return chars

    def width(self, text):
        """The width of `text` in em. Characters the font lacks count as a full square."""
        if self.advances is None:
            return sum(self.average * (0.75 if c.islower() else 1) for c in text)
        return sum(0 if unicodedata.combining(c) else self.advances.get(ord(c), 1.0) for c in text)

    def ass_size(self, em_px):
        """The libass font size that draws this font at `em_px` CSS pixels."""
        return em_px * (self.ascent + self.descent)

    def center_offset(self, em_px):
        """From the middle of the capital letters down to the middle of libass's line box."""
        return em_px * (self.cap - self.ascent + self.descent) / 2


def text_size(font, em_px, text, room):
    """`em_px`, or less when the longest word of `text` would be wider than `room`."""
    longest = max((font.width(w) for w in text.split()), default=0) * em_px
    return em_px * room / longest if longest > room else em_px


# ── Caption style ────────────────────────────────────────────────────────────

def upgrade_size(preset, size):
    """A size saved before version 2, as a version 2 size."""
    old, new = OLD_PRESET_SIZES.get(preset, (None, None)) if isinstance(preset, str) else (None, None)
    if size == old:
        return new
    size = max(OLD_SIZES[0][0], min(OLD_SIZES[-1][0], size))
    for (a, to_a), (b, to_b) in zip(OLD_SIZES, OLD_SIZES[1:]):
        if size <= b:
            return math.floor(to_a + (size - a) / (b - a) * (to_b - to_a) + 0.5)


def words_per_caption(s):
    """The most words on screen at once. Styles saved before `words` go by `lines`."""
    words = s.get("words")
    words = number(words, None, 1, MAX_WORDS) if isinstance(words, (int, float)) and not isinstance(words, bool) else None
    if words is None:
        return 3 if number(s.get("lines"), 1, 0, 9) <= 1 else 6
    return math.floor(words)


def read_style(raw):
    """A caption style, new, old or damaged, as complete and safe version 2 values."""
    s = raw if isinstance(raw, dict) else {}
    if number(s.get("styleVersion"), 0, 0, 99) >= STYLE_VERSION:
        size = number(s.get("fontSize"), DEFAULT_SIZE, MIN_SIZE, MAX_SIZE)
    else:
        size = upgrade_size(s.get("preset"), number(s.get("fontSize"), 80, 0, 999))
    custom_y = s.get("customCaptionY")
    y = POSITIONS.get(s.get("position"), DEFAULT_Y) if isinstance(s.get("position"), str) else DEFAULT_Y
    return {
        "animation": s.get("animation") if s.get("animation") in ("line", "none") else "word_highlight",
        "family": safe_family(s.get("fontFamily")),
        "weight": {"Regular": 400, "Bold": 700}.get(str(s.get("fontWeight")), 900),
        "italic": bool(s.get("italic", False)),
        "underline": bool(s.get("underline", False)),
        "uppercase": bool(s.get("uppercase", True)),
        "size": size,
        # Percent of the capital height. Old pixel widths carry over as they are: 8 px becomes 8%.
        "outline": number(s.get("strokeWidth"), 8, 0, MAX_OUTLINE),
        "shadow": number(s.get("shadowY"), 2, 0, 20) if s.get("shadowEnabled") else 0,
        "color": ass_color(s.get("primaryColor"), "#FFFFFF"),
        "highlight": ass_color(s.get("highlightColor"), "#04F827"),
        "stroke_color": ass_color(s.get("strokeColor"), "#000000"),
        "y": y if custom_y is None else number(custom_y, y, 0, 1),
        "words": words_per_caption(s),
    }


# ── Words, groups and timing ─────────────────────────────────────────────────

_EDGES = ".,!?;:\"'\u2018\u2019\u201c\u201d`\u2014\u2013\u2026-"
_ANNOTATION = re.compile(r"\[.*\]|\(.*\)", re.S)
_SENTENCE_END = re.compile(r"[.!?\u2026][\"'\u2019\u201d)\]]*$")


def prepare_words(raw):
    """Clean words in time order: no [Music] or (laughter), no punctuation around a word."""
    words = []
    for w in raw if isinstance(raw, list) else []:
        if not isinstance(w, dict):
            continue
        text = " ".join(str(w.get("word") or "").split())
        start, end = number(w.get("start"), None, 0, 1e6), number(w.get("end"), None, 0, 1e6)
        clean = "" if _ANNOTATION.fullmatch(text) else text.strip(_EDGES + " ")
        if clean and start is not None and end is not None:
            words.append({"word": clean, "start": start, "end": max(start, end), "stop": bool(_SENTENCE_END.search(text))})
    return sorted(words, key=lambda w: w["start"])


def caption_groups(words, per_group, clip_end=math.inf):
    """[{words, start, end}]: what is on screen together. A pause or the end of a sentence always starts
    a new caption; in between, words are shared out evenly, so none is left alone if it can be helped.
    A caption stays until the next one, or for HOLD seconds of silence."""
    runs = []
    for w in words:
        if runs and not runs[-1][-1]["stop"] and w["start"] - runs[-1][-1]["end"] <= PAUSE:
            runs[-1].append(w)
        else:
            runs.append([w])
    groups = []
    for run in runs:
        best = [(0, 0)] * (len(run) + 1)   # (cost of the rest, size of the next group) from each word
        for i in range(len(run) - 1, -1, -1):
            sizes = range(min(per_group, len(run) - i), 0, -1)
            best[i] = min((((per_group - n) ** 2 + best[i + n][0], -n) for n in sizes))
        i = 0
        while i < len(run):
            n = -best[i][1]
            groups.append(run[i: i + n])
            i += n
    out = []
    for g, following in zip(groups, groups[1:] + [None]):
        start = g[0]["start"]
        end = min(max(w["end"] for w in g) + HOLD, following[0]["start"] if following else clip_end, clip_end)
        if end > start:
            out.append({"words": g, "start": start, "end": end})
    return out


def wrap(widths, space, room, max_lines=MAX_LINES):
    """(words per line, shrink). The fewest lines that fit `room`, as even as possible; when a word is
    too long for any line, `shrink` says how much smaller the text has to be."""
    n = len(widths)
    shrink = min(1.0, room / max(widths))   # the longest word fits first, then the lines
    upto = [0]
    for w in widths:
        upto.append(upto[-1] + w)
    line = lambda a, b: upto[b] - upto[a] + space * (b - a - 1)  # noqa: E731
    # best[i] is (widest line, words per line) for the words from i on, at the current number of lines
    best = [(line(i, n), [n - i]) for i in range(n)]
    for count in range(1, min(max_lines, n) + 1):
        if count > 1:
            shorter, best = best, [None] * n
            for i in range(n - count + 1):
                for first in range(1, n - i - count + 2):
                    rest = shorter[i + first]
                    widest = max(line(i, i + first), rest[0])
                    if best[i] is None or widest < best[i][0] - 1e-9:
                        best[i] = (widest, [first, *rest[1]])
        if best[0][0] * shrink <= room + 1e-9:
            return best[0][1], shrink
    return best[0][1], room / best[0][0]


# ── ASS output ───────────────────────────────────────────────────────────────

STYLE_FORMAT = ("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, "
                "Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
                "MarginL, MarginR, MarginV, Encoding")
EVENT_FORMAT = "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"


def px(value):
    return f"{value:.2f}".rstrip("0").rstrip(".")


def pop_tags(since_ms):
    """The scale animation of a caption that appeared `since_ms` ago, for an event starting now."""
    if since_ms >= POP[-1][0]:
        return ""
    at = next(i for i, (t, _) in enumerate(POP) if t > since_ms)
    (t0, a), (t1, b) = POP[at - 1], POP[at]
    now = round(a + (b - a) * (since_ms - t0) / (t1 - t0))
    tags, start = f"\\fscx{now}\\fscy{now}", 0
    for t, scale in POP[at:]:
        tags += f"\\t({start},{t - since_ms},\\fscx{scale}\\fscy{scale})"
        start = t - since_ms
    return "{" + tags + "}"


def captions(raw_style, raw_words, frame_w, frame_h, font_dirs=(), clip_end=math.inf):
    """(style lines, event lines) for a frame of that size. The style is called Default."""
    s = read_style(raw_style)
    if s["animation"] == "none":
        return [], []
    font = Font(s["family"], s["weight"], font_dirs)
    cap = s["size"] * frame_scale(frame_w, frame_h)
    em, outline = cap / font.cap, cap * s["outline"] / 100
    shadow = s["shadow"] * frame_scale(frame_w, frame_h)
    style = (f"Style: Default,{s['family']},{px(font.ass_size(em))},{s['color']},&H000000FF,{s['stroke_color']},&H80000000,"
             f"{int(font.weight >= 700)},{int(s['italic'])},{int(s['underline'])},0,100,100,0,0,1,"
             f"{px(outline)},{px(shadow)},5,0,0,0,1")
    # A style only knows bold or not bold; the 900 weight needs a tag, for the families that have one
    weight_tag = "{\\b900}" if font.weight == 900 else ""

    room = frame_w * (1 - 2 * CAPTION_MARGIN)
    events = []
    for group in caption_groups(prepare_words(raw_words), s["words"], clip_end):
        texts = [w["word"].upper() if s["uppercase"] else w["word"] for w in group["words"]]
        per_line, shrink = wrap([font.width(t) * em for t in texts], font.width(" ") * em, room)
        pitch = cap * shrink * LINE_PITCH
        half, edge = len(per_line) * pitch / 2, frame_h * EDGE_MARGIN
        middle = max(half + edge, min(frame_h - half - edge, s["y"] * frame_h))
        size_tag = "" if shrink == 1 else f"\\fs{px(font.ass_size(em * shrink))}\\bord{px(outline * shrink)}"

        if s["animation"] == "line":
            shown = [(None, group["start"], group["end"])]
        else:
            starts = [group["start"]] + [min(max(w["start"], group["start"]), group["end"]) for w in group["words"][1:]]
            shown = list(zip(range(len(starts)), starts, starts[1:] + [group["end"]]))
        for active, start, end in shown:
            if fmt_time(start) == fmt_time(end):
                continue
            pop = "" if active is None else pop_tags(round((start - group["start"]) * 1000))
            first = 0
            for line, count in enumerate(per_line):
                y = middle + (line - (len(per_line) - 1) / 2) * pitch + font.center_offset(em * shrink)
                parts = [f"{{\\c{s['highlight']}}}{esc(t)}{{\\c{s['color']}}}" if first + i == active else esc(t)
                         for i, t in enumerate(texts[first: first + count])]
                events.append(f"Dialogue: 1,{fmt_time(start)},{fmt_time(end)},Default,,0,0,0,,"
                              f"{{\\an5\\q2\\pos({px(frame_w / 2)},{px(y)}){size_tag}}}{weight_tag}{pop}{' '.join(parts)}")
                first += count
    return [style], events


def title(text, frame_w, frame_h, name="Title", family=None, bold=True, size=48, color=None, box=None,
          stroke_color=None, stroke=0, position="top", custom_y=None, font_dirs=(), end=0):
    """(style lines, event lines) of a title shown for the whole video. `size` is CSS pixels on a
    1080x1920 frame and `box` an ASS colour, or None. The box is drawn here, not by libass, whose own
    one depends on the font: this way it is what the preview shows."""
    words = str(text).split()
    if not words:
        return [], []
    scale, family = frame_scale(frame_w, frame_h), safe_family(family)
    font = Font(family, 700 if bold else 400, font_dirs)
    em = number(size, 48, 8, 200) * scale
    per_line, shrink = wrap([font.width(w) * em for w in words], font.width(" ") * em, frame_w * (1 - 2 * TITLE_MARGIN), TITLE_LINES)
    em *= shrink
    lines, first = [], 0
    for count in per_line:
        lines.append(" ".join(words[first: first + count]))
        first += count

    pitch = em * font.cap * LINE_PITCH
    width = max(font.width(line) for line in lines) * em + 2 * TITLE_PAD_X * em
    height = len(lines) * pitch + 2 * TITLE_PAD_Y * em
    middle = TITLE_BOTTOM * frame_h - height / 2 if position == "bottom" else TITLE_TOP * frame_h + height / 2
    if custom_y is not None:
        middle = number(custom_y, middle / frame_h, 0, 1) * frame_h
    edge = height / 2 + EDGE_MARGIN * frame_h
    middle = max(edge, min(frame_h - edge, middle))

    outline = number(stroke, 0, 0, 40) * scale
    style = (f"Style: {name},{family},{px(font.ass_size(em))},{ass_color(color, '#FFFFFF')},&H000000FF,"
             f"{ass_color(stroke_color, '#000000')},&HFF000000,{int(font.weight >= 700)},0,0,0,100,100,0,0,1,{px(outline)},0,5,0,0,0,1")
    show = f"Dialogue: 0,{fmt_time(0)},{fmt_time(end)},{name},,0,0,0,,"
    events = []
    if box:
        w, h = px(width), px(height)
        events.append(f"{show}{{\\an7\\pos({px((frame_w - width) / 2)},{px(middle - height / 2)})\\bord0\\shad0"
                      f"\\1c&H{box[4:]}&\\1a&H{box[2:4]}&\\p1}}m 0 0 l {w} 0 {w} {h} 0 {h}")
    for i, line in enumerate(lines):
        y = middle + (i - (len(lines) - 1) / 2) * pitch + font.center_offset(em)
        events.append(f"{show}{{\\an5\\q2\\pos({px(frame_w / 2)},{px(y)})}}{esc(line)}")
    return [style], events


def ass_file(frame_w, frame_h, styles, events):
    return "\n".join([
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {frame_w}", f"PlayResY: {frame_h}",
        "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]", STYLE_FORMAT, *styles, "",
        "[Events]", EVENT_FORMAT, "", *events,
    ])
