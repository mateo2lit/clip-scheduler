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

const mocks = { react: React, "react/jsx-runtime": jsxRuntime, "@phosphor-icons/react/dist/ssr": { Check: () => null } };
const { PRESETS, PRESET_LABELS, DEFAULT_SUBTITLE_STYLE } = loadTs("src/app/ai-clips/types.ts");
const lib = loadTs("src/lib/captionStyle.ts");
const pref = loadTs("src/app/ai-clips/captionStylePref.ts");
const { SubtitlePreview, LiveCaption } = loadTs("src/components/ai-clips/SubtitlePreview.tsx", { mocks });
const { LookCard, WordsOnScreen } = loadTs("src/components/ai-clips/SubtitleStylePicker.tsx", { mocks: { ...mocks, "@/app/login/supabaseClient": {} } });
const { VideoOverlayPreview } = loadTs("src/components/uploads/VideoOverlayPreview.tsx", { mocks });
const { captionY, applyPreset, upgradeCaptionStyle, captionGroups, prepareWords, captionAt, wrapWords, frameScale, googleFontsUrl } = lib;

const html = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const fontPx = (markup) => Number(markup.match(/font-size:([\d.]+)px/)[1]);
const say = (text, each = 0.3) => text.split(" ").map((word, i) => ({ word, start: i * each, end: (i + 1) * each }));

// Styles as they were saved before looks said how many words they show
const { words: _words, ...BEFORE } = { ...PRESETS.karaoke, fontSize: 77, strokeWidth: 8 };
const DEEP_DIVER = { ...BEFORE, preset: "deep_diver", fontSize: 68, fontWeight: "Bold", uppercase: false, strokeWidth: 7, shadowEnabled: false, highlightColor: "#00FFFF", position: "middle", lines: 3 };
const YOUSHAEI = { ...BEFORE, preset: "youshaei", fontFamily: "Oswald", fontSize: 84, fontWeight: "Bold", primaryColor: "#04F827", highlightColor: "#FFFD03" };
const storage = (value = null) => ({ value: value && JSON.stringify(value), setItem(_k, v) { this.value = v; }, getItem() { return this.value; } });
const reload = (style, fallback = DEFAULT_SUBTITLE_STYLE) => pref.loadCaptionStyle(fallback, storage(style));

test("the looks: Gold first after none, all 70% down, 3 to 6.5% of the height, only in weights the font has", () => {
  assert.deepEqual(Object.keys(PRESETS), ["none", "beasty", "one_word", "yellow", "karaoke", "orange", "clean", "pod_p"]);
  assert.deepEqual(Object.keys(PRESET_LABELS), Object.keys(PRESETS));
  const weights = { Montserrat: ["Regular", "Bold", "Black"], Poppins: ["Regular", "Bold", "Black"], Anton: ["Regular"] };
  for (const [key, p] of Object.entries(PRESETS)) {
    assert.deepEqual([p.preset, p.styleVersion, captionY(p)], [key, 2, 0.7]);
    assert.ok(p.fontSize / 19.2 >= 3 && p.fontSize / 19.2 <= 6.5, key);
    assert.ok(p.strokeWidth <= 10, key);
    assert.ok(weights[p.fontFamily].includes(p.fontWeight), key);
  }
  assert.deepEqual([DEFAULT_SUBTITLE_STYLE.preset, DEFAULT_SUBTITLE_STYLE.highlightColor, DEFAULT_SUBTITLE_STYLE.titleFontSize], ["beasty", "#FFE000", 48]);
  assert.deepEqual([lib.sizeLabel(lib.MIN_SIZE), lib.sizeLabel(lib.MAX_SIZE)], ["2.5%", "8.3%"]);
});

test("a saved look gets today's values when it loads; what was picked by hand and the title stay", () => {
  const { titleText: _title, ...karaoke } = applyPreset(DEFAULT_SUBTITLE_STYLE, "karaoke");
  assert.deepEqual(plain(reload({ ...karaoke, ...BEFORE })), { ...plain(karaoke), titleText: "" }, "Karaoke is Green now");
  const mine = reload({ ...BEFORE, fontSize: 110, sizeChosen: true, position: "top", positionChosen: true, words: 2, wordsChosen: true, titleColor: "#123456" });
  assert.deepEqual([mine.preset, mine.fontSize, mine.position, mine.words, mine.titleColor, mine.strokeWidth], ["karaoke", 110, "top", 2, "#123456", 10]);
  const custom = { ...BEFORE, preset: "custom", highlightColor: "#ABCDEF" };
  const loaded = reload(custom);
  for (const key of Object.keys(custom)) assert.equal(loaded[key], custom[key], `custom: ${key}`);
});

test("looks that left the picker still load and draw as saved, and no look is marked", () => {
  for (const [style, words] of [[DEEP_DIVER, 6], [YOUSHAEI, 3]]) {
    const loaded = reload(style);
    for (const key of Object.keys(style)) assert.equal(loaded[key], style[key], `${style.preset}: ${key}`);
    assert.equal(lib.wordsPerCaption(loaded), words);
    assert.ok(!Object.hasOwn(PRESETS, loaded.preset));
    const size = { words: say("hi"), width: 180, height: 320 };
    assert.equal(html(SubtitlePreview, { style: loaded, ...size }), html(SubtitlePreview, { style, ...size }));
    assert.equal(applyPreset(loaded, "clean").fontFamily, "Poppins");
  }
});

test("each look's card is drawn in its own font, colors and case, with its plain name for screen readers", () => {
  const card = (look, active = false) => html(LookCard, { look, active, onClick() {} });
  assert.match(card("yellow"), /aria-hidden="true"[^>]*font-family:&#x27;Anton&#x27;[^>]*font-weight:400[^>]*text-transform:uppercase[^>]*color:#FFE81A.*>All Yellow</s);
  assert.match(card("beasty", true), /aria-pressed="true".*font-weight:900.*color:#FFFFFF.*>Like <span style="color:#FFE000">this<.*>Gold</s);
  assert.match(card("clean"), /font-weight:700[^>]*text-transform:none[^>]*color:#FFFFFF/);
  assert.match(card("one_word"), />Like<\/span>/, "one word shows one word");
});

test("nothing asks for a weight the font doesn't have", () => {
  const drawn = (family) => ["Regular", "Bold", "Black"].map((w) => lib.cssWeight(family, w));
  assert.deepEqual(["Anton", "Bebas Neue", "Oswald", "Arial", "Poppins"].map(drawn), [[400, 400, 400], [400, 400, 400], [400, 700, 700], [400, 700, 700], [400, 700, 900]]);
  const layer = (over) => html(VideoOverlayPreview, { config: { captions: { enabled: false, style: BEFORE }, mode: "landscape", layers: [{ text: "Hi", bold: true, x: 0.5, y: 0.5, fontSize: 48, color: "#FFFFFF", background: { enabled: false }, stroke: { enabled: false, color: "#000000", width: 0 }, ...over }] }, videoWidth: 1080, videoHeight: 1920 });
  for (const type of ["title", "text"]) {
    assert.match(layer({ type, font: "Anton" }), /font-weight:400/, type);
    assert.match(layer({ type, font: "Montserrat" }), /font-weight:700/, type);
  }
});

test("captions keep 11% of the width clear on each side, and one long word shrinks to fit, at the largest size too", () => {
  for (const [width, height] of [[1080, 1920], [1920, 1080]]) for (const words of [["Internationalization"], "going to be so good today".split(" ")]) {
    const layout = lib.captionLayout({ ...PRESETS.karaoke, fontSize: 160 }, words, width, height, (text) => text.length * 0.8);
    const widest = Math.max(...layout.lines.map((l) => l.join(" ").length)) * 0.8 * layout.fontSize;
    assert.ok(widest <= width * 0.78 + 0.01, `${words} ${width}: ${widest}`);
  }
  assert.ok(lib.captionLayout({ ...PRESETS.karaoke, fontSize: 160 }, ["Internationalization"], 1080, 1920, (t) => t.length * 0.8).fontSize * 0.8 * 20 > 1080 * 0.77);
  assert.equal(lib.captionLayout({ ...PRESETS.karaoke, fontSize: 999 }, ["a"], 1080, 1920).fontSize * 0.7, 160);
});

test("a style saved before sizes changed is converted once, in this browser and in saved presets", () => {
  const store = { value: null, setItem(_k, v) { this.value = v; }, getItem() { return this.value; } };
  const load = () => pref.loadCaptionStyle(DEFAULT_SUBTITLE_STYLE, store);
  store.value = JSON.stringify({ preset: "deep_diver", fontFamily: "Anton", fontSize: 80, strokeWidth: 8, position: "bottom" });
  assert.deepEqual([load().fontSize, load().fontFamily, load().sizeChosen], [77, "Anton", undefined], "the old default, never chosen");
  store.value = JSON.stringify({ preset: "custom", fontSize: 120, position: "top" });
  const big = load();
  assert.deepEqual([big.fontSize, big.sizeChosen, big.positionChosen, big.position], [115, true, true, "top"]);
  pref.saveCaptionStyle(big, store);
  assert.deepEqual(plain(load()), plain(big), "saving and loading again changes nothing");
  assert.equal(upgradeCaptionStyle({ preset: "beasty", fontSize: 44 }).fontSize, 84, "the size that preset had then");
  store.value = JSON.stringify({ preset: "beasty", fontSize: 44 });
  assert.equal(load().fontSize, PRESETS.beasty.fontSize, "the remembered look takes today's size");
  assert.equal(upgradeCaptionStyle({}).fontSize, 77);
  assert.deepEqual(plain([upgradeCaptionStyle({ preset: "deep_diver", fontSize: 36 }), upgradeCaptionStyle({ preset: "youshaei", fontSize: 48 })].map((s) => s.fontSize)), [68, 84], "retired looks");
});

test("a preset keeps the size and position the user picked, and the title", () => {
  const chosen = { ...DEFAULT_SUBTITLE_STYLE, fontSize: 100, sizeChosen: true, position: "top", positionChosen: true, titleText: "Mine", titleBgOpacity: 0 };
  const next = applyPreset(chosen, "clean");
  assert.deepEqual([next.fontSize, next.position, next.titleText, next.titleBgOpacity], [100, "top", "Mine", 0]);
  assert.deepEqual([next.preset, next.fontWeight, next.uppercase], ["clean", "Bold", false]);
  assert.equal(applyPreset({ ...DEFAULT_SUBTITLE_STYLE, customCaptionY: 0.42 }, "orange").customCaptionY, 0.42);
  assert.equal(applyPreset(DEFAULT_SUBTITLE_STYLE, "one_word").fontSize, PRESETS.one_word.fontSize, "a size nobody picked follows the preset");
});

test("words on screen: old styles keep three or six, anything else is a whole number from 1 to 6", () => {
  const words = (over) => lib.wordsPerCaption({ ...BEFORE, ...over });
  assert.deepEqual([words({}), words({ lines: 3 })], [3, 6], "saved before");
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => words({ lines: 3, words: n })), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([0, -4, 2.9, 7, 1e9].map((n) => words({ words: n })), [1, 1, 2, 6, 6]);
  for (const bad of [null, undefined, NaN, Infinity, "2", "", true, [2], {}]) assert.deepEqual([words({ words: bad }), words({ words: bad, lines: 3 })], [3, 6], String(bad));
});

test("a preset keeps the number of words the user picked, and brings its own when they didn't", () => {
  const picked = lib.changeStyle(DEFAULT_SUBTITLE_STYLE, "words", 2);
  assert.deepEqual([picked.words, picked.wordsChosen, picked.preset], [2, true, "beasty"], "the look stays selected");
  for (const key of Object.keys(PRESETS)) assert.equal(lib.wordsPerCaption(applyPreset(picked, key)), key === "one_word" ? 1 : 2, key);
  const oneWord = applyPreset(picked, "one_word");
  assert.equal(reload(lib.changeStyle(oneWord, "words", 2)).words, 2, "two words picked on One Word stay after a reload");
  assert.equal(lib.changeStyle(picked, "primaryColor", "#123456").preset, "custom", "a new colour is a new look");
  assert.equal(applyPreset(reload(picked), "pod_p").words, 2, "also after a reload");
  assert.equal(lib.wordsPerCaption(applyPreset({ ...DEFAULT_SUBTITLE_STYLE, words: 1 }, "pod_p")), 6, "words nobody picked follow the preset");
  assert.equal(lib.wordsPerCaption(reload({ ...BEFORE, preset: "custom", lines: 3 })), 6, "a style saved before keeps its six, whatever the default is");
});

test("the words buttons mark the number in use, for old styles too, and the sample text follows it", () => {
  const pressed = (style) => [...html(WordsOnScreen, { style, onPick() {}, buttonClass: () => "" }).matchAll(/aria-pressed="(true|false)"[^>]*>(\d)</g)].map(([, on, n]) => (on === "true" ? `[${n}]` : n)).join(" ");
  assert.equal(pressed(BEFORE), "1 2 [3] 4 5 6");
  assert.equal(pressed(DEEP_DIVER), "1 2 3 4 5 [6]");
  assert.equal(pressed({ ...PRESETS.karaoke, words: 1 }), "[1] 2 3 4 5 6");
  const sample = (words) => (html(SubtitlePreview, { style: { ...PRESETS.karaoke, words }, width: 180, height: 320 }).match(/<span style="color/g) ?? []).length;
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(sample), [1, 2, 3, 4, 5, 6]);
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
  assert.equal(applyPreset(style, "beasty"), style);
});

test("previews draw every font with the same capital height, in proportion to the frame", () => {
  const caps = { Montserrat: 0.7, Oswald: 0.81, Anton: 0.859, "Bebas Neue": 0.7, Poppins: 0.698, Rubik: 0.7, Arial: 0.716 };
  for (const [fontFamily, cap] of Object.entries(caps)) {
    for (const [width, height] of [[180, 320], [320, (320 * 16) / 9], [249, 140]]) {
      const markup = html(SubtitlePreview, { style: { ...PRESETS.karaoke, fontFamily }, words: say("hi"), width, height });
      assert.ok(Math.abs((fontPx(markup) * cap) / height - PRESETS.karaoke.fontSize / 1920) < 0.0002, `${fontFamily} ${width}x${height}`);
    }
  }
});

test("the live preview shows the burned captions: the same words, held through short pauses", () => {
  const words = [{ word: "one", start: 0, end: 0.3 }, { word: "two.", start: 0.3, end: 0.6 }, { word: "three", start: 1.2, end: 1.5 }];
  const at = (currentTime) => html(LiveCaption, { style: PRESETS.karaoke, words, currentTime, width: 180, height: 320 }).replace(/<[^>]*>/g, "");
  assert.deepEqual([0.1, 0.4, 1, 1.3, 2.2, 2.4].map(at), ["ONE TWO", "ONE TWO", "ONE TWO", "THREE", "THREE", ""]);
});

test("one word at a time, the live preview shows each word on its own with nothing in between", () => {
  const style = { ...PRESETS.karaoke, words: 1 };
  const at = (currentTime) => html(LiveCaption, { style, words: say("this is quick", 0.08), currentTime, width: 180, height: 320 }).replace(/<[^>]*>/g, "");
  assert.deepEqual([0, 0.07, 0.08, 0.15, 0.17, 0.9].map(at), ["THIS", "THIS", "IS", "IS", "QUICK", "QUICK"]);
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
  const families = ["Montserrat", "Oswald", "Anton", "Bebas Neue", "Poppins", "Rubik", "Arial"];
  const sizes = [];
  for (const preset of ["custom", "karaoke", "beasty", "deep_diver", "youshaei", "pod_p", "none"]) for (let s = 0; s <= 130; s += 1) sizes.push([preset, s]);
  const frames = [[1080, 1920], [720, 1280], [1920, 1080], [1080, 1080], [1080, 2400]];
  const styles = [{}, { position: "top" }, { position: "middle", lines: 3 }, { position: "auto", customCaptionY: 0.2 },
    ...[1, 2, 3, 4, 5, 6, 0, -4, 2.9, 7, 1e9, null, "2", "", true, [2], {}].flatMap((words) => [{ words }, { words, lines: 3 }])];

  const out = spawnSync(python, ["-B", "-c", `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(root, "scripts"))})
import caption_ass as c
d = json.load(sys.stdin)
print(json.dumps({
  "groups": [[[[w["word"] for w in g["words"]], g["start"], g["end"]] for g in c.caption_groups(c.prepare_words(s), n, 30)] for s in d["speech"] for n in range(1, 7)],
  "wraps": [c.wrap(l["widths"], 20, l["room"]) for l in d["lines"]],
  "sizes": [c.upgrade_size(p, float(s)) for p, s in d["sizes"]],
  "scales": [c.frame_scale(*f) for f in d["frames"]],
  "styles": [[c.read_style(dict(s, styleVersion=2))["y"], c.read_style(s)["words"]] for s in d["styles"]],
  "weights": [[c.real_weight(f, w) for w in (400, 700, 900)] for f in d["families"]],
  "limits": [c.MIN_SIZE, c.MAX_SIZE, c.MAX_OUTLINE, c.STYLE_VERSION, [list(p) for p in c.POP]],
}))`], { input: JSON.stringify({ speech, lines, sizes, frames, styles, families }), encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
  assert.equal(out.status, 0, out.stderr);
  const py = JSON.parse(out.stdout);

  assert.deepEqual(plain(speech.flatMap((s) => [1, 2, 3, 4, 5, 6].map((n) => captionGroups(prepareWords(s), n, 30).map((g) => [g.words.map((w) => w.word), g.start, g.end])))), py.groups);
  lines.forEach((l, i) => {
    const { perLine, shrink } = wrapWords(l.widths, 20, l.room);
    assert.deepEqual(plain(perLine), py.wraps[i][0]);
    assert.ok(Math.abs(shrink - py.wraps[i][1]) < 1e-9);
  });
  assert.deepEqual(sizes.map(([preset, fontSize]) => upgradeCaptionStyle({ preset, fontSize }).fontSize), py.sizes);
  assert.deepEqual(frames.map((f) => frameScale(...f)), py.scales);
  assert.deepEqual(styles.map((s) => [captionY(s), lib.wordsPerCaption({ lines: 1, ...s })]), py.styles);
  assert.deepEqual(families.map((f) => ["Regular", "Bold", "Black"].map((w) => lib.cssWeight(f, w))), py.weights);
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

test("paused editing keeps the complete timed caption and the active word",()=>{
  const props={style:PRESETS.karaoke,words:say("hold this moment",.3),currentTime:.4,width:180,height:320};
  const still=html(LiveCaption,{...props,paused:true});
  assert.equal(still,html(LiveCaption,props));
  assert.match(still,/this/i);
  assert.match(html(LiveCaption,{...props,paused:true,children:"Drag"}),/Drag/);
  assert.equal(html(LiveCaption,{...props,paused:true,currentTime:10,children:"Drag"}),"");
});

test("the SRT follows the selected trim, word groups and cleaned caption text",()=>{
  const {captionFile,transcriptText}=loadTs("src/lib/aiClips/transcript.ts");
  const edit={start:1.5,end:3,words:[
    {start:0,end:1,word:"outside"},{start:1.3,end:1.7,word:"New"},
    {start:1.7,end:2,word:"line!"},{start:2,end:2.1,word:""},
    {start:2.1,end:3.1,word:"<end>"},{start:3,end:4,word:"after"},
  ]};
  assert.equal(transcriptText(edit),"New line! <end>");
  const srt=captionFile(edit,3);
  assert.match(srt,/^1\r\n00:00:00,000 --> .+\r\nNew line\r\n\r\n2\r\n00:00:00,600 --> 00:00:01,500\r\n&lt;end&gt;\r\n$/);
  assert.equal(captionFile(edit,1).split(" --> ").length,4);
  assert.equal(captionFile({...edit,words:[]},1),"");
});
