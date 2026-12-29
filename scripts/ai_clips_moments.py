"""
Picks the best moments for AI Clips: the transcript that goes to Claude, the prompt, and
the check of its answer. One module, so small files (ai-clips.yml, imports it) and large
files (ai-clips-merge.yml, runs it as a command) ask for the same thing in the same way.

As a command it reads one JSON request on stdin and writes one JSON reply on stdout:
    {"op": "prompt", "transcript": ..., "settings": {...}, "duration": 7200}
        -> {"prompt": "...", "stats": {...}}
    {"op": "moments", "reply": ..., "settings": {...}, "duration": 7200}
        -> {"moments": [...]}
Nothing here logs the transcript or the prompt: run logs are public.

Tests: scripts/test_ai_clips_moments.py
"""

from bisect import bisect_left
import json
import math
import re
import sys

# About 3 to 4 hours of speech with timestamps. The cap keeps one request to Claude Sonnet 5.6 to
# very roughly 100,000 tokens, so about $0.20 of input for the longest videos.
MAX_TRANSCRIPT_CHARS = 200_000

# A longer transcript is sampled from every window of this length, never cut at the end.
SAMPLE_WINDOW_SECS = 300

CLIP_LENGTHS = {"short": (15, 45), "medium": (45, 90), "long": (90, 180)}
DEFAULT_CLIP_LENGTH = (30, 120)
MIN_CLIP_SECS = 5

SKIPPED = "[part of the transcript left out]"
_LINE_START = re.compile(r"^\[(\d+(?:\.\d+)?)s-")


def length_range(clip_length):
    """(min, max) seconds asked for by the Clip Length setting."""
    return CLIP_LENGTHS.get(clip_length, DEFAULT_CLIP_LENGTH)


def longest_clip(clip_length):
    """Longest clip that is kept whole. Clips a little over the setting are fine; 2 minutes always is."""
    return max(120, length_range(clip_length)[1])


def fit_transcript(transcript, limit=MAX_TRANSCRIPT_CHARS):
    """
    Returns (text, was_sampled). A transcript within the limit is returned unchanged. A longer one
    ("[12.3s-20.1s] text" lines) is sampled: each 5-minute window of the video keeps the same
    amount of text, and what quiet windows don't use goes to the busy ones.
    """
    if len(transcript) <= limit:
        return transcript, False

    windows = {}
    current = 0
    for line in transcript.split("\n"):
        m = _LINE_START.match(line)
        if m:
            current = int(float(m.group(1)) // SAMPLE_WINDOW_SECS)
        windows.setdefault(current, []).append(line)

    # Room for one "left out" marker per window
    budget = limit - len(windows) * (len(SKIPPED) + 1)
    sizes = {w: sum(len(l) + 1 for l in lines) for w, lines in windows.items()}
    share = {}
    left = budget
    for n, w in enumerate(sorted(sizes, key=sizes.get)):
        share[w] = max(0, min(sizes[w], left // (len(sizes) - n)))
        left -= share[w]

    out = []
    for w in sorted(windows):
        used = 0
        for line in windows[w]:
            if used + len(line) + 1 > share[w]:
                out.append(SKIPPED)
                break
            out.append(line)
            used += len(line) + 1
    return "\n".join(out), True


def _settings(raw):
    raw = raw or {}
    try:
        count = int(raw.get("clip_count") or 5)
    except (TypeError, ValueError):
        count = 5
    hook = raw.get("auto_hook")
    if isinstance(hook, str):
        hook = hook.lower() in ("true", "1", "yes")
    return {
        "clip_count": max(1, count),
        "genre": str(raw.get("genre") or "auto"),
        "clip_length": str(raw.get("clip_length") or "auto"),
        # A missing auto_hook has always meant on
        "auto_hook": True if hook is None else bool(hook),
        "moment_prompt": str(raw.get("moment_prompt") or "").strip(),
    }


def build_prompt(transcript, settings, duration):
    """Returns (prompt, stats). The stats hold sizes only, so they are safe to log."""
    s = _settings(settings)
    count = s["clip_count"]
    min_secs, max_secs = length_range(s["clip_length"])
    text, sampled = fit_transcript(transcript)

    genre_context = f"This is a {s['genre']} video. " if s["genre"] != "auto" else ""
    sampled_note = (
        f'The video is long, so parts of the transcript are left out, marked "{SKIPPED}". '
        "Pick moments only from the text you can see.\n" if sampled else ""
    )
    hook_rule = "- At least one clip should begin with a strong hook or attention-grabbing opening\n" if s["auto_hook"] else ""
    moment_rule = f"- Prioritize finding moments about: {s['moment_prompt']}\n" if s["moment_prompt"] else ""

    prompt = (
        f"You are analyzing a video transcript to find the {count} best moments for short-form social media clips (TikTok, Instagram Reels, YouTube Shorts).\n"
        f"{genre_context}\n"
        f"Video duration: {duration:.0f} seconds\n"
        f"{sampled_note}"
        f"Transcript (format: [start-end] text):\n"
        f"{text}\n\n"
        f"Find up to {count} distinct, engaging moments. Each clip must be {min_secs}-{max_secs} seconds long.\n\n"
        "Rules:\n"
        "- Clips must not overlap\n"
        f"- Start/end times must be within 0 to {duration:.0f} seconds, taken from the transcript timestamps\n"
        "- Consider the whole video, not just the beginning\n"
        "- Prefer: high energy moments, key insights, funny/surprising moments, strong hooks\n"
        f"{hook_rule}"
        f"{moment_rule}"
        "- Only select moments supported by the transcript or timing cues. Return fewer if needed. Never invent dialogue or events\n"
        "- A clip should be self-contained: it must make sense to someone who has not seen the rest of the video\n"
        "- Start the clip at the beginning of a thought, not mid-sentence\n\n"
        "For each moment return these fields:\n"
        '- "start" / "end": seconds (numbers)\n'
        '- "title": 5-10 words, descriptive, suitable as a social media post title\n'
        '- "hook_title": a punchy on-screen hook of AT MOST 8 words, written to stop a scroll. '
        "Curiosity, conflict, a number, or a bold claim. This is overlay text, not a sentence — no trailing period.\n"
        '- "score": an integer 0-100 rating the opening, payoff and clarity of the clip on its own. Do not predict views.\n'
        '- "reason": ONE short sentence explaining the score.\n\n'
        "Score honestly and use the whole range — a flat list of 80s is useless. Calibrate roughly like this:\n"
        "- 85-100: a genuinely strong hook in the first 3 seconds, a clear payoff, and it stands alone with no missing context\n"
        "- 65-84: interesting and self-contained, but the opening is slow or the payoff is mild\n"
        "- 40-64: decent content that needs setup the viewer will not have, or it meanders\n"
        "- 0-39: filler, small talk, or a section with no discernible hook at all\n"
        "If the transcript is sparse or silent, score honestly low rather than inventing enthusiasm.\n\n"
        "Order the array from HIGHEST score to LOWEST — the best clip must be first.\n\n"
        "Respond with ONLY valid JSON (no markdown, no code blocks):\n"
        '[{"start": 45.2, "end": 98.7, "title": "Compelling title here", '
        '"hook_title": "He lost $40k in one trade", "score": 87, '
        '"reason": "Opens on a concrete number and pays off within ten seconds."}, ...]\n\n'
        f"Return at most {count} items, or [] if there is no usable evidence."
    )
    return prompt, {"transcript_chars": len(transcript), "sent_chars": len(text), "sampled": sampled}


def _number(value):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def clamp_score(raw):
    """Score is advisory, so a missing or junk value must never fail the run: it falls back to
    50 (neutral) rather than 0, which would read as a verdict."""
    n = _number(raw)
    return 50 if n is None else max(0, min(100, int(round(n))))


def parse_moments(reply, settings, duration, words=(), gaps=()):
    """
    Claude's answer as clean moments, best first, at most clip_count of them. Only moments that are
    really in the video come back: an unusable answer gives [], and a short answer is not padded.
    """
    s = _settings(settings)
    longest = longest_clip(s["clip_length"])
    video_end = duration if duration > 0 else math.inf
    m = re.search(r"\[[\s\S]*\]", reply or "")
    try:
        raw = json.loads(m.group(0)) if m else []
    except ValueError:
        raw = []

    moments = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        start, end = _number(item.get("start")), _number(item.get("end"))
        if start is None or end is None:
            continue
        start = round(max(0.0, start), 1)
        end = min(video_end, round(end, 1), start + longest)
        if end - start < MIN_CLIP_SECS:
            continue
        moments.append({
            "start": start,
            "end": end,
            "title": str(item.get("title") or f"Clip {len(moments) + 1}")[:200],
            "hook_title": str(item.get("hook_title") or "").strip()[:100],
            "score": clamp_score(item.get("score")),
            "reason": str(item.get("reason") or "").strip()[:300],
        })

    # Claude is asked to answer best first; sorting guarantees it. Index 0 is the top clip everywhere.
    moments.sort(key=lambda x: x["score"], reverse=True)
    return refine(moments, words, longest, video_end, gaps, s["clip_count"])


def refine(moments, words, longest, video_end=math.inf, gaps=(), limit=None):
    """Choose natural boundaries before applying the clip count and resolving duplicates."""
    timed = []
    for w in words:
        if not isinstance(w, dict):
            continue
        a, b = _number(w.get("start")), _number(w.get("end"))
        if a is None or b is None or not 0 <= a < min(b, video_end):
            continue
        timed.append((a, min(b, video_end), str(w.get("word", "")).rstrip(' ”’"\')]}')))
    timed.sort()
    starts, ends = [], []
    for i, (start, _, _) in enumerate(timed):
        previous = timed[i-1]
        if i == 0 or start - previous[1] >= .35 or previous[2].endswith((".", "!", "?", "。", "！", "？")):
            starts.append(start)
            if i:
                ends.append(previous[1])
    if timed:
        ends.append(timed[-1][1])
        ends.sort()

    def snap(t, options):
        pos = bisect_left(options, t)
        near = min(options[max(0, pos-1):pos+1], key=lambda v: abs(t-v), default=t)
        return near if abs(t-near) <= 2.5 else t

    def usable(a, b):
        return (MIN_CLIP_SECS <= b-a <= longest and
                not any(a < gap["end"] and b > gap["start"] for gap in gaps))

    chosen = []
    for m in moments:
        a, b = snap(m["start"], starts), snap(m["end"], ends)
        if not usable(a, b):
            a, b = m["start"], m["end"]
            if not usable(a, b):
                continue
        if any((min(b,p["end"])-max(a,p["start"])) >= .55 * min(b-a,p["end"]-p["start"]) for p in chosen):
            continue
        chosen.append({**m, "start":a, "end":b})
        if limit is not None and len(chosen) >= limit:
            break
    return chosen


def energy_peaks(samples, rate=16000):
    import math
    levels = []
    while True:
        block = samples.readframes(rate)
        if not block:
            break
        values = memoryview(block).cast("h")[::16]
        levels.append(math.sqrt(sum(x*x for x in values)/max(1, len(values))))
    if not levels:
        return []
    floor = sorted(levels)[len(levels)//2]
    peaks = []
    for i in sorted(range(len(levels)), key=levels.__getitem__, reverse=True):
        if levels[i] < max(350, floor*1.45) or len(peaks) >= 25:
            break
        if all(abs(i-p)>6 for p in peaks):
            peaks.append(i)
    return sorted(peaks)


def signal_notes(wav, scenes):
    import wave
    try:
        with wave.open(wav, "rb") as audio:
            peaks = energy_peaks(audio,audio.getframerate())
    except (OSError, wave.Error, EOFError, ValueError, TypeError):
        peaks = []
    try:
        with open(scenes, errors="replace") as log:
            cuts = [round(float(t),1) for t in re.findall(r"pts_time:([0-9.]+)",log.read())]
            cuts = cuts[::max(1,math.ceil(len(cuts)/50))]
    except (OSError, ValueError):
        cuts = []
    if not cuts and not peaks:
        return ""
    return (f"\nLoud moments in seconds: {peaks}. Visual changes in seconds: {cuts}. "
            "Consider reactions and quiet action near these times. A change alone does not prove what "
            "happened. Describe only what is supported, and include setup and payoff.")


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    req = json.load(sys.stdin)
    duration = _number(req.get("duration")) or 0.0
    if req["op"] == "prompt":
        prompt, stats = build_prompt(req.get("transcript") or "", req.get("settings"), duration)
        json.dump({"prompt": prompt, "stats": stats}, sys.stdout)
    elif req["op"] == "moments":
        picks = parse_moments(req.get("reply"), req.get("settings"), duration,
                              req.get("words") or [], req.get("gaps") or [])
        json.dump({"moments": picks}, sys.stdout)
    else:
        sys.exit("unknown op")


if __name__ == "__main__":
    main()
