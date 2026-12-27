// Run: node --test scripts/test-caption-burn.mjs
// Runs the caption step of both burn workflows, taken straight from the YAML, with ffmpeg stubbed, and
// reads the subtitle file it makes: size, position, words at a time, timing, titles and escaping.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import yaml from "js-yaml";
import { loadTs, root } from "./harness.mjs";

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");
const needsPython = { skip: !python && "no Python 3 here" };
const { PRESETS } = loadTs("src/app/ai-clips/types.ts");
// A style saved before looks said how many words they show
const { words: _words, ...BEFORE } = { ...PRESETS.karaoke, fontSize: 77, strokeWidth: 8 };
const steps = (name) => yaml.load(fs.readFileSync(path.join(root, ".github/workflows", name), "utf8")).jobs.burn.steps;

// Without a font file the step uses its known measurements. In em: capital height and libass line.
const MONTSERRAT = { cap: 0.7, line: 1.562 };
const FFMPEG_STUB = (dir, { size, rotation, seconds }) => `
import json, subprocess, types, io
def run(cmd, **k):
    if cmd[0] == "ffmpeg": open(${JSON.stringify(`${dir}/burned.mp4`)}, "w").write("x")
    out = ""
    if "format=duration" in cmd: out = "${seconds}"
    elif "json" in cmd: out = json.dumps({"streams": [{"width": ${size[0]}, "height": ${size[1]}, "side_data_list": [{"rotation": ${rotation}}]}]})
    elif cmd[0] == "ffprobe": out = "${size.join(",")}"
    return types.SimpleNamespace(returncode=0, stderr="", stdout=out)
subprocess.run = run
class Popen:
    returncode = 0
    def __init__(self, cmd, **k): run(cmd); self.stdout = io.StringIO("")
    def wait(self): return 0
subprocess.Popen = Popen
import urllib.request
def offline(*a, **k): raise OSError("offline")
urllib.request.urlopen = offline
`;

/** Runs a burn step and returns its subtitle file, parsed. `kind` is "ai" or "overlay". */
function burn(kind, { style = {}, words = [], mode = "landscape", size = [1080, 1920], rotation = 0, seconds = 30, title = "", layers = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cap-")).replaceAll("\\", "/");
  try {
    const write = (name, value) => fs.writeFileSync(`${dir}/${name}`, typeof value === "string" ? value : JSON.stringify(value));
    if (kind === "ai") {
      write("subtitle_data.json", words); write("subtitle_style.json", style); write("clip_title.txt", title); write("burn_mode.txt", mode);
      write("clip.mp4", "x");
    } else {
      write("overlay_config.json", { mode, layers, captions: { enabled: true, style } }); write("word_segments.json", words); write("downloaded_images.json", []);
      write("source.mp4", "x");
    }
    const [file, step, out] = kind === "ai"
      ? ["ai-clip-burn.yml", "Generate ASS subtitle file and burn", "subtitles.ass"] : ["overlay-burn.yml", "Generate ASS and run FFmpeg", "overlays.ass"];
    const source = steps(file).find((s) => s.name === step).run.replaceAll("\r\n", "\n").match(/<<'PYEOF'\n([\s\S]*?)\nPYEOF\n/)[1].replaceAll("/tmp/", `${dir}/`);
    const ran = spawnSync(python, ["-B", "-"], {
      input: `${FFMPEG_STUB(dir, { size, rotation, seconds })}\n${source}`, encoding: "utf8",
      env: { ...process.env, PYTHONUTF8: "1", GITHUB_WORKSPACE: root, SUPABASE_URL: "http://x", SERVICE_KEY: "x", BURN_JOB_ID: "x" },
    });
    assert.equal(ran.status, 0, ran.stderr);
    return parseAss(fs.readFileSync(`${dir}/${out}`, "utf8").replaceAll("\r\n", "\n"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const secs = (t) => t.split(":").reduce((a, b) => a * 60 + Number(b), 0);

function parseAss(ass) {
  const keys = ass.match(/Format: (Name.*)/)[1].split(", ");
  const styles = Object.fromEntries([...ass.matchAll(/^Style: (.*)$/gm)].map((m) => m[1].split(",")).map((v) => [v[0], Object.fromEntries(keys.map((k, i) => [k, v[i]]))]));
  const events = [...ass.matchAll(/^Dialogue: (.*)$/gm)].map(([, line]) => {
    const f = line.split(",");
    const text = f.slice(9).join(",");
    return {
      style: f[3], start: secs(f[1]), end: secs(f[2]), raw: text, text: text.replace(/(?<!\\)\{.*?(?<!\\)\}/g, ""),
      y: Number(text.match(/\\pos\([\d.]+,([\d.]+)\)/)?.[1]), fs: Number(text.match(/\\fs([\d.]+)/)?.[1]),
    };
  });
  const num = (key) => Number(ass.match(new RegExp(`${key}: (\\d+)`))[1]);
  return { ass, styles, events, captions: events.filter((e) => e.style === "Default"), width: num("PlayResX"), height: num("PlayResY") };
}

/** Capital height as a percentage of the frame, from the libass size. */
const capPercent = (out, font = MONTSERRAT) => ((Number(out.styles.Default.Fontsize) / font.line) * font.cap / out.height) * 100;
const near = (actual, expected, by, what) => assert.ok(Math.abs(actual - expected) <= by, `${what}: ${actual}, expected ${expected}`);
const say = (text, { each = 0.3, from = 0 } = {}) => text.split(" ").map((word, i) => ({ word, start: from + i * each, end: from + (i + 1) * each }));
/** The captions on screen one after another, lines joined. */
const shown = (out) => [...new Map(out.captions.map((e) => [e.start, out.captions.filter((o) => o.start === e.start).map((o) => o.text).join(" ")])).values()]
  .filter((t, i, all) => t !== all[i - 1]);

for (const kind of ["ai", "overlay"]) {
  test(`${kind}: capital letters are the chosen share of the height, at every video size`, needsPython, () => {
    for (const size of [[1080, 1920], [720, 1280], [2160, 3840], [1920, 1080], [1080, 1080]]) {
      near(capPercent(burn(kind, { style: BEFORE, words: say("hello"), size })), 4, 0.05, size.join("x"));
    }
    near(capPercent(burn(kind, { style: { ...PRESETS.karaoke, fontSize: 160 }, words: say("hello") })), 8.33, 0.05, "largest");
    for (const [key, style] of Object.entries(PRESETS)) {
      if (style.animation === "none" || style.fontFamily !== "Montserrat") continue;
      const cap = capPercent(burn(kind, { style, words: say("hello") }));
      near(cap, style.fontSize / 19.2, 0.05, key);
    }
  });

  test(`${kind}: a style saved before, a missing one and a damaged one all burn at a normal size`, needsPython, () => {
    const old = (fontSize, preset = "custom") => ({ animation: "word_highlight", fontFamily: "Montserrat", fontWeight: "Black", fontSize, strokeWidth: 8, preset });
    const caps = [8, 20, 36, 40, 80, 100, 120].map((size) => capPercent(burn(kind, { style: old(size), words: say("hello") })));
    assert.ok(caps.every((c, i) => c >= 2.4 && c <= 6.6 && (i === 0 || c > caps[i - 1])), caps.join(", "));
    near(caps[4], 4, 0.05, "the old default becomes the new default");
    near(capPercent(burn(kind, { style: old(44, "beasty"), words: say("hello") })), 4.4, 0.05, "an old preset becomes the new one");
    for (const style of [{}, { fontSize: "abc", strokeWidth: null, shadowEnabled: true, shadowY: "x", lines: [], position: 7, customCaptionY: "x", primaryColor: 5 }]) {
      near(capPercent(burn(kind, { style, words: say("hello") })), 4, 0.05, JSON.stringify(style));
    }
  });

  test(`${kind}: captions sit 70% down, or where they were put, and never leave the frame`, needsPython, () => {
    const y = (style) => { const out = burn(kind, { style: { ...PRESETS.karaoke, ...style }, words: say("hello") }); return out.captions[0].y / out.height; };
    near(y({}), 0.7, 0.01, "default");
    near(y({ position: "auto" }), 0.7, 0.01, "auto");
    near(y({ position: "middle" }), 0.5, 0.01, "middle");
    assert.ok(y({ position: "top" }) > 0.08 && y({ position: "top" }) < 0.25);
    near(y({ customCaptionY: 0.33 }), 0.33, 0.01, "dragged");
    assert.ok(y({ customCaptionY: 0 }) > 0.04 && y({ customCaptionY: 1 }) < 0.96, "kept inside");
  });

  test(`${kind}: two or three words at a time, broken at pauses and sentence ends`, needsPython, () => {
    assert.deepEqual(shown(burn(kind, { style: PRESETS.karaoke, words: say("a b c d e f g") })), ["A B C", "D E", "F G"]);
    const words = [...say("so this is it. Now you see"), ...say("the end", { from: 4 })];
    assert.deepEqual(shown(burn(kind, { style: PRESETS.karaoke, words })), ["SO THIS", "IS IT", "NOW YOU SEE", "THE END"]);
    assert.deepEqual(shown(burn(kind, { style: { ...PRESETS.karaoke, words: undefined, lines: 3 }, words: say("a b c d e f g h") })), ["A B C D", "E F G H"]);
  });

  test(`${kind}: the chosen number of words is on screen at once, still broken at pauses and sentence ends`, needsPython, () => {
    const spoken = [...say("so this is it. Now you see"), ...say("the end", { from: 4 })];
    const at = (words, over = {}) => shown(burn(kind, { style: { ...PRESETS.karaoke, words, ...over }, words: spoken }));
    const alone = ["SO", "THIS", "IS", "IT", "NOW", "YOU", "SEE", "THE", "END"];
    assert.deepEqual(at(1), alone);
    assert.deepEqual(at(1, { animation: "line" }), alone);
    assert.deepEqual(at(2), ["SO THIS", "IS IT", "NOW YOU", "SEE", "THE END"]);
    assert.deepEqual(at(6), ["SO THIS IS IT", "NOW YOU SEE", "THE END"]);
    assert.deepEqual([at(0), at(99), at("x")], [at(1), at(6), at(3)], "out of range, and not a number");
  });

  test(`${kind}: one word at a time, fast words follow each other without a gap or an overlap`, needsPython, () => {
    for (const animation of ["word_highlight", "line"]) {
      const { captions } = burn(kind, { style: { ...PRESETS.karaoke, words: 1, animation }, words: say("i am going to say this very fast", { each: 0.073 }) });
      assert.equal(captions.length, 8, animation);
      captions.slice(1).forEach((e, i) => assert.equal(e.start, captions[i].end, `${animation}: ${e.text}`));
      captions.forEach((e, i) => near(e.start, i * 0.073, 0.0051, `${animation}: ${e.text} starts when it is said`));
    }
  });

  test(`${kind}: a caption holds through a short pause, clears in a long one, and never overlaps the next`, needsPython, () => {
    const words = [{ word: "one", start: 0, end: 0.3 }, { word: "two", start: 0.6, end: 0.8 }, { word: "three", start: 1.4, end: 1.6 }, { word: "four", start: 5, end: 5.2 }];
    for (const animation of ["word_highlight", "line"]) {
      const { captions } = burn(kind, { style: { ...PRESETS.karaoke, animation }, words });
      const slots = [...new Map(captions.map((e) => [e.start, e])).values()];
      slots.slice(1).forEach((e, i) => assert.ok(e.start >= slots[i].end, `${animation}: overlap at ${e.start}`));
      const on = (t) => captions.some((e) => t >= e.start && t < e.end);
      for (let t = 0; t < 2.35; t += 0.05) assert.ok(on(t), `${animation}: blank at ${t.toFixed(2)}`);
      assert.ok(!on(3) && !on(4.9), `${animation}: still up in a long pause`);
      assert.ok(captions.every((e) => e.end <= 6.01));
    }
    const late = burn(kind, { style: PRESETS.karaoke, words: say("bye"), seconds: 0.5 });
    assert.equal(late.captions.at(-1).end, 0.5, "ends with the video");
  });

  test(`${kind}: the outline is thin and grows with the text`, needsPython, () => {
    const ratio = (over) => { const { styles: { Default: s } } = burn(kind, { style: { ...PRESETS.karaoke, ...over }, words: say("hello") }); return s.Outline / s.Fontsize; };
    near(ratio({ fontSize: 120 }), ratio({ fontSize: 50 }), 0.001, "same share of the size");
    assert.ok(ratio({}) > 0.02 && ratio({}) < 0.06, String(ratio({})));
  });

  test(`${kind}: long words shrink to fit between the side margins`, needsPython, () => {
    const out = burn(kind, { style: { ...PRESETS.karaoke, fontSize: 160 }, words: say("Internationalization") });
    const em = out.captions[0].fs / MONTSERRAT.line;
    near(em * 0.8 * "Internationalization".length, 1080 * 0.78, 1, "as wide as captions may be");
  });

  test(`${kind}: every look burns with its own font, colours and words, and never a faked bold`, needsPython, () => {
    const bgr = (hex) => `&H00${hex.slice(5)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;
    for (const [key, style] of Object.entries(PRESETS)) {
      const out = burn(kind, { style, words: say("a b c d e f") });
      if (key === "none") { assert.equal(out.captions.length, 0); continue; }
      const { Default: s } = out.styles;
      assert.deepEqual([s.Fontname, s.Bold, s.PrimaryColour], [style.fontFamily, style.fontFamily === "Anton" ? "0" : "1", bgr(style.primaryColor)], key);
      assert.equal(out.captions.every((e) => e.raw.includes("{\\b900}")), style.fontWeight === "Black", key);
      assert.equal(out.captions[0].raw.includes(bgr(style.highlightColor)), style.animation === "word_highlight", key);
      assert.equal(shown(out)[0].split(" ").length, style.words === 4 ? 3 : style.words, key);
    }
    for (const [fontFamily, fontWeight, bold] of [["Anton", "Black", "0"], ["Bebas Neue", "Bold", "0"], ["Oswald", "Black", "1"], ["Rubik", "Bold", "1"], ["Rubik", "Regular", "0"]]) {
      const out = burn(kind, { style: { ...BEFORE, fontFamily, fontWeight }, words: say("hello") });
      assert.deepEqual([out.styles.Default.Bold, /\\b900/.test(out.captions[0].raw)], [bold, false], `${fontFamily} ${fontWeight}`);
    }
  });

  test(`${kind}: looks that left the picker burn as they were saved`, needsPython, () => {
    const saved = { ...BEFORE, preset: "deep_diver", fontSize: 68, fontWeight: "Bold", uppercase: false, highlightColor: "#00FFFF", position: "middle", lines: 3 };
    const out = burn(kind, { style: saved, words: say("a b c d e f") });
    near(capPercent(out), 68 / 19.2, 0.05, "size");
    assert.deepEqual(shown(out), ["a b c d e f"]);
    near(capPercent(burn(kind, { style: { ...saved, styleVersion: undefined, fontSize: 36 }, words: say("a") })), 68 / 19.2, 0.05, "saved before sizes changed");
  });

  test(`${kind}: a clip stored sideways with a rotation flag is measured as it is shown`, needsPython, () => {
    const out = burn(kind, { style: PRESETS.karaoke, words: say("hello"), size: [1920, 1080], rotation: -90 });
    assert.deepEqual([out.width, out.height], [1080, 1920]);
  });

  test(`${kind}: spoken text and style values can't add tags, lines or events`, needsPython, () => {
    const nasty = "{\\pos(1,1)}x\nDialogue: 0,0:00:00.00,0:00:09.00,Default,,0,0,0,,HACK\\Ny";
    const out = burn(kind, {
      style: { ...PRESETS.karaoke, uppercase: false, fontFamily: "Arial,1\n[Events]", primaryColor: "1,2\n3" }, words: [{ word: nasty, start: 0, end: 1 }],
      title: nasty, layers: [{ type: "title", text: nasty, font: "x,y" }, { type: "text", text: nasty }],
    });
    assert.equal((out.ass.match(/^\[Events\]/gm) ?? []).length, 1);
    assert.equal(out.styles.Default.Fontname, "Montserrat");
    assert.match(out.styles.Default.PrimaryColour, /^&H00FFFFFF$/);
    assert.ok(!out.events.some((e) => e.raw.startsWith("HACK")));
    for (const e of out.events) assert.ok(!/(?<!\\)\{\\pos\(1,1\)/.test(e.raw), e.raw);
    assert.ok(!out.captions.some((e) => /\\N/.test(e.raw)));
  });
}

test("Bounce pops each new caption, also when its first word is very short", needsPython, () => {
  const words = [{ word: "I", start: 1, end: 1.05 }, { word: "am", start: 1.05, end: 1.5 }];
  const [first, second] = burn("ai", { style: PRESETS.karaoke, words }).captions;
  assert.match(first.raw, /\\fscx82\\fscy82\\t\(0,90,\\fscx107\\fscy107\)\\t\(90,170,\\fscx100\\fscy100\)/);
  assert.match(second.raw, /\\fscx96\\fscy96\\t\(0,40,\\fscx107\\fscy107\)\\t\(40,120,\\fscx100\\fscy100\)/, "goes on where the first event stopped");
  assert.doesNotMatch(burn("ai", { style: { ...PRESETS.karaoke, animation: "line" }, words }).captions[0].raw, /fscx/);
});

const titled = (kind, over, size) => kind === "ai"
  ? burn("ai", { style: { ...PRESETS.none, titleText: over.text ?? "Hi", titleFontSize: over.size, titleBgOpacity: over.opacity, titlePosition: over.position, titleCustomY: over.y }, size })
  : burn("overlay", { size, layers: [{ type: "title", text: over.text ?? "Hi", fontSize: over.size, position: over.position, customY: over.y ?? null, background: { enabled: true, color: "#FFFFFF", opacity: over.opacity ?? 100 } }] });
const box = (out) => {
  const [, x, y, alpha, w, h] = out.events.map((e) => e.raw.match(/\\pos\(([\d.]+),([\d.]+)\).*\\1a&H(..)&\\p1\}m 0 0 l ([\d.]+) 0 [\d.]+ ([\d.]+)/)).find(Boolean) ?? [];
  return x === undefined ? null : { x: Number(x), y: Number(y), alpha, w: Number(w), h: Number(h) };
};
const titleLines = (out) => out.events.filter((e) => !e.raw.includes("\\p1")).map((e) => e.text);

for (const kind of ["ai", "overlay"]) {
  test(`${kind}: a title has the size its editor shows, and its box is not drawn when it is invisible`, needsPython, () => {
    const size = (...args) => Number(Object.values(titled(kind, ...args).styles)[0].Fontsize);
    near(size({ size: 48 }), 48 * MONTSERRAT.line, 0.1, "48 CSS px");
    near(size({ size: 48 }, [2160, 3840]), 96 * MONTSERRAT.line, 0.1, "4K");
    assert.equal(box(titled(kind, { opacity: 0 })), null);
    assert.deepEqual([box(titled(kind, { opacity: 50 })).alpha, box(titled(kind, {})).alpha], ["80", "00"]);
  });

  test(`${kind}: a title stays clear of the apps' top bar and buttons, or where it was dragged`, needsPython, () => {
    for (const size of [[1080, 1920], [1920, 1080]]) {
      for (const text of ["Hi", "How to actually get captions people read"]) {
        const top = box(titled(kind, { text, position: "top" }, size));
        near(top.y / size[1], 0.09, 0.001, `top ${size}`);
        const bottom = box(titled(kind, { text, position: "bottom" }, size));
        near((bottom.y + bottom.h) / size[1], 0.84, 0.001, `bottom ${size}`);
      }
    }
    const dragged = box(titled(kind, { y: 0.4 }));
    near((dragged.y + dragged.h / 2) / 1920, 0.4, 0.001, "dragged");
    assert.ok(box(titled(kind, { y: 1 })).y + box(titled(kind, { y: 1 })).h < 1900, "kept inside");
  });

  test(`${kind}: long titles wrap evenly and one very long word shrinks, inside the side margins`, needsPython, () => {
    const wide = titled(kind, { text: "How to actually get captions people read" });
    assert.deepEqual(titleLines(wide), ["How to actually get", "captions people read"]);
    assert.deepEqual(titleLines(titled(kind, { text: "Short title" })), ["Short title"]);
    const word = titled(kind, { text: "Supercalifragilisticexpialidocious", size: 120 });
    assert.equal(titleLines(word).length, 1);
    for (const out of [wide, word]) assert.ok(box(out).x > 0 && box(out).x + box(out).w < 1080 && box(out).w < 1080 * 0.92, JSON.stringify(box(out)));
  });
}

test("a clip posted without captions renders in every shape, with its title or with nothing drawn on it", needsPython, () => {
  const words = [{ word: "hello", start: 0, end: 1 }];
  const texts = (mode, titleEnabled) => burn("ai", { style: { ...PRESETS.beasty, animation: "none", titleEnabled }, words, mode, size: [1280, 720], title: "My clip" }).events.map((e) => e.text);
  for (const mode of ["portrait_blur", "portrait_auto", "portrait_crop", "portrait_45", "square", "landscape"]) assert.deepEqual(texts(mode, false), [], mode);
  const titled = texts("portrait_blur", true).join();
  assert.ok(titled.includes("My clip") && !/hello/i.test(titled), titled);
});

test("every multi-input render drops the rotation flag, or an upright phone clip would play sideways", () => {
  for (const [name, renders] of [["ai-clip-burn.yml", 1], ["overlay-burn.yml", 2]]) {
    const run = steps(name).map((s) => s.run ?? "").join("\n");
    assert.equal(run.match(/overlay=\(W-w\)\/2:\(H-h\)\/2,(sidedata=mode=delete:type=DISPLAYMATRIX|\{UPRIGHT\})\[out\]|\[0:v\]\{UPRIGHT\}/g)?.length, renders, name);
  }
});

test("both burn jobs check out the caption code they run", () => {
  for (const name of ["ai-clip-burn.yml", "overlay-burn.yml"]) {
    const files = steps(name).find((s) => s.uses?.startsWith("actions/checkout@")).with["sparse-checkout"].split("\n");
    for (const file of ["scripts/caption_ass.py", "scripts/install_burn_fonts.py"]) assert.ok(files.includes(file), `${name}: ${file}`);
  }
});
