// Run: node --test scripts/test-caption-style.mjs
// The app's caption rules (src/lib/captionStyle.ts): saved styles, presets, and what the previews draw.
// The burn has its own copy in Python; the last tests run both on the same input and compare.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTs, root } from "./harness.mjs";

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");
const needsPython = { skip: !python && "no Python 3 here" };
// loadTs runs code in a sandbox with its own Object and Array, which deepEqual tells apart
const plain = (value) => JSON.parse(JSON.stringify(value));

const mocks = { react: React, "react/jsx-runtime": jsxRuntime, "@phosphor-icons/react/dist/ssr": {} };
const { PRESETS, DEFAULT_SUBTITLE_STYLE } = loadTs("src/app/ai-clips/types.ts");
const lib = loadTs("src/lib/captionStyle.ts");
const pref = loadTs("src/app/ai-clips/captionStylePref.ts");
const { SubtitlePreview, LiveCaption } = loadTs("src/components/ai-clips/SubtitlePreview.tsx", { mocks });
const { VideoOverlayPreview } = loadTs("src/components/uploads/VideoOverlayPreview.tsx", { mocks });
const { captionY, applyPreset, upgradeCaptionStyle, captionGroups, prepareWords, captionAt, wrapWords, frameScale, googleFontsUrl } = lib;

const html = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const fontPx = (markup) => Number(markup.match(/font-size:([\d.]+)px/)[1]);
const say = (text, each = 0.3) => text.split(" ").map((word, i) => ({ word, start: i * each, end: (i + 1) * each }));

test("every preset is 3.5 to 4.5% of the height with a proportional outline, and the default is 4%", () => {
  for (const [key, p] of Object.entries(PRESETS)) {
    assert.equal(p.styleVersion, 2, key);
    assert.ok(p.fontSize / 19.2 >= 3.5 && p.fontSize / 19.2 <= 4.5, key);
    assert.ok(p.strokeWidth <= 10, key);
  }
  assert.equal(lib.sizeLabel(DEFAULT_SUBTITLE_STYLE.fontSize), "4.0%");
  assert.equal(captionY(DEFAULT_SUBTITLE_STYLE), 0.7);
  assert.deepEqual([lib.sizeLabel(lib.MIN_SIZE), lib.sizeLabel(lib.MAX_SIZE)], ["2.5%", "6.5%"]);
});

test("a style saved before sizes changed is converted once, in this browser and in saved presets", () => {
  const store = { value: null, setItem(_k, v) { this.value = v; }, getItem() { return this.value; } };
  const load = () => pref.loadCaptionStyle(DEFAULT_SUBTITLE_STYLE, store);
  store.value = JSON.stringify({ preset: "karaoke", fontFamily: "Anton", fontSize: 80, strokeWidth: 8, position: "bottom" });
  assert.deepEqual([load().fontSize, load().fontFamily, load().sizeChosen], [77, "Anton", undefined], "the old default, never chosen");
  store.value = JSON.stringify({ preset: "custom", fontSize: 120, position: "top" });
  const big = load();
  assert.deepEqual([big.fontSize, big.sizeChosen, big.positionChosen, big.position], [115, true, true, "top"]);
  pref.saveCaptionStyle(big, store);
  assert.deepEqual(plain(load()), plain(big), "saving and loading again changes nothing");
  assert.equal(upgradeCaptionStyle({ preset: "beasty", fontSize: 44 }).fontSize, PRESETS.beasty.fontSize);
  assert.equal(upgradeCaptionStyle({}).fontSize, 77);
});

test("a preset keeps the size and position the user picked, and the title", () => {
  const chosen = { ...DEFAULT_SUBTITLE_STYLE, fontSize: 100, sizeChosen: true, position: "top", positionChosen: true, titleText: "Mine", titleBgOpacity: 0 };
  const next = applyPreset(chosen, "deep_diver");
  assert.deepEqual([next.fontSize, next.position, next.titleText, next.titleBgOpacity], [100, "top", "Mine", 0]);
  assert.deepEqual([next.preset, next.fontWeight, next.uppercase], ["deep_diver", "Bold", false]);
  assert.equal(applyPreset({ ...DEFAULT_SUBTITLE_STYLE, customCaptionY: 0.42 }, "youshaei").customCaptionY, 0.42);
  assert.equal(applyPreset(DEFAULT_SUBTITLE_STYLE, "beasty").fontSize, PRESETS.beasty.fontSize, "a size nobody picked follows the preset");
});

test("\"Use as title\" on one clip leaves the title of the others alone; the look is shared", () => {
  const { styleForClip, changeForClip } = lib;
  const start = { ...DEFAULT_SUBTITLE_STYLE, titleText: "For all" };
  const one = changeForClip(start, undefined, { ...styleForClip(start, undefined), titleText: "Only here", titleColor: "#FF0000" });
  assert.deepEqual([one.shared.titleText, one.shared.titleColor, one.ownTitle], ["For all", "#FF0000", "Only here"]);
  assert.equal(styleForClip(one.shared, undefined).titleText, "For all", "another clip");
  const look = changeForClip(one.shared, one.ownTitle, { ...styleForClip(one.shared, one.ownTitle), fontSize: 90 });
  assert.deepEqual([look.shared.fontSize, look.shared.titleText, look.ownTitle], [90, "For all", "Only here"]);
  assert.equal(changeForClip(start, undefined, { ...start, fontSize: 90 }).ownTitle, undefined, "no title of its own until one is picked");
});

test("choosing the preset that is already on changes nothing", () => {
  const style = { ...DEFAULT_SUBTITLE_STYLE, customCaptionY: 0.3 };
  assert.equal(applyPreset(style, "karaoke"), style);
});

test("previews draw every font with the same capital height, in proportion to the frame", () => {
  const caps = { Montserrat: 0.7, Oswald: 0.81, Anton: 0.859, "Bebas Neue": 0.7, Poppins: 0.698, Rubik: 0.7, Arial: 0.716 };
  for (const [fontFamily, cap] of Object.entries(caps)) {
    for (const [width, height] of [[180, 320], [320, (320 * 16) / 9], [249, 140]]) {
      const markup = html(SubtitlePreview, { style: { ...PRESETS.karaoke, fontFamily }, words: say("hi"), width, height });
      assert.ok(Math.abs((fontPx(markup) * cap) / height - 77 / 1920) < 0.0002, `${fontFamily} ${width}x${height}`);
    }
  }
});

test("the live preview shows the burned captions: the same words, held through short pauses", () => {
  const words = [{ word: "one", start: 0, end: 0.3 }, { word: "two.", start: 0.3, end: 0.6 }, { word: "three", start: 1.2, end: 1.5 }];
  const at = (currentTime) => html(LiveCaption, { style: PRESETS.karaoke, words, currentTime, width: 180, height: 320 }).replace(/<[^>]*>/g, "");
  assert.deepEqual([0.1, 0.4, 1, 1.3, 2.2, 2.4].map(at), ["ONE TWO", "ONE TWO", "ONE TWO", "THREE", "THREE", ""]);
});

test("the Enhance panel preview uses the same caption, and asks only for font weights that exist", () => {
  const render = (fontFamily, over = {}) => html(VideoOverlayPreview, {
    config: { captions: { enabled: true, style: { ...PRESETS.karaoke, fontFamily } }, layers: [], mode: "landscape" },
    videoWidth: 1080, videoHeight: 1920, previewHeight: 260, ...over,
  });
  const markup = render("Anton");
  assert.ok(markup.includes(html(SubtitlePreview, { style: { ...PRESETS.karaoke, fontFamily: "Anton" }, width: 146, height: 260 })));
  assert.match(markup, /paint-order:stroke fill/);
  assert.match(markup, /family=Anton:wght@400&(amp;)?display/);
  assert.match(googleFontsUrl(["Oswald", "Arial", "Bebas Neue"]), /family=Oswald:wght@400;700&family=Bebas%20Neue:wght@400&display=swap$/);
  assert.equal(googleFontsUrl(["Arial"]), null);
  const fourK = render("Montserrat", { videoWidth: 2160, videoHeight: 3840 });
  assert.equal(fontPx(fourK), fontPx(render("Montserrat")), "4K looks the same");
});

test("the preview and the burn agree on sizes, words at a time, timing and line breaks", needsPython, () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const speech = Array.from({ length: 40 }, () => {
    let t = random();
    return Array.from({ length: 1 + Math.floor(random() * 25) }, () => {
      t += random() < 0.2 ? random() * 1.5 : 0.01;
      const start = t;
      t += 0.05 + random() * 0.5;
      return { word: "abcdefghijklmnop".slice(0, 1 + Math.floor(random() * 15)) + (random() < 0.15 ? "." : random() < 0.1 ? "?!" : ""), start, end: t };
    });
  });
  speech.push([{ word: "[Music]", start: 0, end: 1 }, { word: "\u201cdon't\u201d", start: 2, end: 1 }, { word: "b", start: 1, end: 4 }, { word: "c", start: null, end: 4 }, null, { word: "\u2014", start: 1, end: 2 }]);
  const lines = speech.map((words) => ({ widths: words.filter(Boolean).slice(0, 6).map((w) => w.word.length * 60), room: 700 }));
  const sizes = [];
  for (const preset of ["custom", "karaoke", "beasty", "deep_diver", "youshaei", "pod_p", "none"]) for (let s = 0; s <= 130; s += 1) sizes.push([preset, s]);
  const frames = [[1080, 1920], [720, 1280], [1920, 1080], [1080, 1080], [1080, 2400]];
  const styles = [{}, { position: "top" }, { position: "middle", lines: 3 }, { position: "auto", customCaptionY: 0.2 }];

  const out = spawnSync(python, ["-B", "-c", `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(root, "scripts"))})
import caption_ass as c
d = json.load(sys.stdin)
print(json.dumps({
  "groups": [[[[w["word"] for w in g["words"]], g["start"], g["end"]] for g in c.caption_groups(c.prepare_words(s), n, 30)] for s in d["speech"] for n in (3, 6)],
  "wraps": [c.wrap(l["widths"], 20, l["room"]) for l in d["lines"]],
  "sizes": [c.upgrade_size(p, float(s)) for p, s in d["sizes"]],
  "scales": [c.frame_scale(*f) for f in d["frames"]],
  "styles": [[c.read_style(dict(s, styleVersion=2))["y"], c.read_style(s)["words"]] for s in d["styles"]],
  "limits": [c.MIN_SIZE, c.MAX_SIZE, c.MAX_OUTLINE, c.STYLE_VERSION, [list(p) for p in c.POP]],
}))`], { input: JSON.stringify({ speech, lines, sizes, frames, styles }), encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
  assert.equal(out.status, 0, out.stderr);
  const py = JSON.parse(out.stdout);

  assert.deepEqual(plain(speech.flatMap((s) => [3, 6].map((n) => captionGroups(prepareWords(s), n, 30).map((g) => [g.words.map((w) => w.word), g.start, g.end])))), py.groups);
  lines.forEach((l, i) => {
    const { perLine, shrink } = wrapWords(l.widths, 20, l.room);
    assert.deepEqual(plain(perLine), py.wraps[i][0]);
    assert.ok(Math.abs(shrink - py.wraps[i][1]) < 1e-9);
  });
  assert.deepEqual(sizes.map(([preset, fontSize]) => upgradeCaptionStyle({ preset, fontSize }).fontSize), py.sizes);
  assert.deepEqual(frames.map((f) => frameScale(...f)), py.scales);
  assert.deepEqual(styles.map((s) => [captionY(s), lib.wordsPerCaption({ lines: 1, ...s })]), py.styles);
  assert.deepEqual(plain([lib.MIN_SIZE, lib.MAX_SIZE, lib.MAX_OUTLINE, lib.STYLE_VERSION, lib.POP]), py.limits);
});

test("Top and Bottom move a caption or title that was dragged", () => {
  const dragged = { ...DEFAULT_SUBTITLE_STYLE, customCaptionY: 0.3, titleCustomY: 0.4 };
  const bottom = lib.changeStyle(dragged, "titlePosition", "bottom");
  assert.deepEqual([bottom.titleCustomY, bottom.titlePosition, bottom.customCaptionY], [undefined, "bottom", 0.3]);
  const top = lib.changeStyle(dragged, "position", "top");
  assert.deepEqual([captionY(top), top.titleCustomY, top.positionChosen], [0.22, 0.4, true]);
});

test("titles break into the same lines, at the same size and place, in the preview and the burn", needsPython, () => {
  const texts = ["Hi", "Short title", "How to actually get captions people read", "Supercalifragilisticexpialidocious", "An incomprehensibilities-of-everything word in a title",
    "This one is a very long title that keeps going until it needs four lines or has to get smaller to fit the frame", "  odd \n spacing\there "];
  const cases = [];
  for (const text of texts) for (const size of [12, 48, 80, 120]) for (const frame of [[1080, 1920], [1920, 1080], [1080, 1080], [720, 1280]]) {
    for (const place of [{ position: "top" }, { position: "bottom" }, { position: "top", customY: 0.5 }, { position: "top", customY: 1 }]) cases.push({ text, size, frame, ...place });
  }
  const out = spawnSync(python, ["-B", "-c", `
import json, re, sys
sys.path.insert(0, ${JSON.stringify(path.join(root, "scripts"))})
import caption_ass as c
result = []
for t in json.load(sys.stdin):
    styles, events = c.title(t["text"], *t["frame"], size=t["size"], position=t["position"], custom_y=t.get("customY"), box="&H00FFFFFF", end=5)
    x, y, w, h = map(float, re.search(r"pos\\(([\\d.]+),([\\d.]+)\\).* l ([\\d.]+) 0 [\\d.]+ ([\\d.]+)", events[0]).groups())
    result.append([[re.sub(r"^.*}", "", e) for e in events[1:]], float(styles[0].split(",")[2]) / 1.562, w, h, y + h / 2])
print(json.dumps(result))`], { input: JSON.stringify(cases), encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
  assert.equal(out.status, 0, out.stderr);
  JSON.parse(out.stdout).forEach(([lines, ...numbers], i) => {
    const title = { family: "Montserrat", bold: true, color: "#FFFFFF", box: "#FFFFFF", boxOpacity: 100, strokeColor: "#000000", stroke: 0, ...cases[i] };
    const l = lib.titleLayout(title, ...cases[i].frame);
    assert.deepEqual(plain(l.lines), lines, JSON.stringify(cases[i]));
    [l.fontSize, l.width, l.height, l.y].forEach((n, k) => assert.ok(Math.abs(n - numbers[k]) < 0.03, `${JSON.stringify(cases[i])}: ${n}, ${numbers[k]}`));
  });
});

test("captionAt gives nothing between captions", () => {
  const groups = captionGroups(prepareWords([{ word: "a", start: 1, end: 1.2 }, { word: "b", start: 9, end: 9.2 }]), 3);
  assert.equal(captionAt(groups, 0.5), null);
  assert.equal(captionAt(groups, 5), null);
  assert.equal(captionAt(groups, 1.9).active, 0);
});
