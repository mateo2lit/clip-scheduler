// Run: node --test scripts/test-clip-style-box.mjs
// The Clip style box and the clip preview on an AI Clips project: the shape that is picked and
// remembered, which posts are rendered, how the preview's frame and captions sit, and dragging.
import ts from "typescript";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTs, root } from "./harness.mjs";

const icons = new Proxy({}, { get: () => () => null });
const mocks = { react: React, "react/jsx-runtime": jsxRuntime, "@phosphor-icons/react/dist/ssr": icons, "@/app/login/supabaseClient": {} };
const types = loadTs("src/app/ai-clips/types.ts");
const { CONVERT_MODE_OPTIONS, DEFAULT_CONVERT_MODE, DEFAULT_SUBTITLE_STYLE: STYLE } = types;
const lib = loadTs("src/lib/captionStyle.ts");
const frames = loadTs("src/lib/clipFrame.ts");
const prefs = loadTs("src/app/ai-clips/clipPrefs.ts");
const { ClipStyleBox } = loadTs("src/components/ai-clips/ClipStyleBox.tsx", { mocks });
const { SubtitleStylePicker } = loadTs("src/components/ai-clips/SubtitleStylePicker.tsx", { mocks });

const MODES = CONVERT_MODE_OPTIONS.map((o) => o.value);
const CARD = { width: 180, height: 320 };
const WIDE = { width: 1280, height: 720 };
const TALL = { width: 1080, height: 1920 };
const plain = (value) => JSON.parse(JSON.stringify(value));
const store = (value = null) => ({ value, getItem() { return this.value; }, setItem(_k, v) { this.value = v; } });
const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
const html = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const box = (over = {}, shape = "portrait_blur") => html(ClipStyleBox, { style: { ...STYLE, ...over }, onChange() {}, shape, onShape() {} });

test("the whole video over a blur is the first shape and the default; the choice is remembered", () => {
  assert.equal(DEFAULT_CONVERT_MODE, "portrait_blur");
  assert.deepEqual([...MODES], ["portrait_blur", "portrait_auto", "portrait_crop", "portrait_45", "square", "landscape"]);
  assert.equal(prefs.loadVideoShape(store()), "portrait_blur");
  for (const mode of MODES) {
    const s = store();
    prefs.saveVideoShape(mode, s);
    assert.equal(prefs.loadVideoShape(s), mode);
  }
});

test("a stored shape that doesn't exist, or blocked storage, gives the default", () => {
  for (const bad of ["", "null", "9:16", "constructor", "__proto__", '"square"', "SQUARE", "{}"]) assert.equal(prefs.loadVideoShape(store(bad)), "portrait_blur", bad);
  assert.equal(prefs.loadVideoShape(blocked), "portrait_blur");
  prefs.saveVideoShape("square", blocked);
});

test("the drag hint goes away for good after the first drag", () => {
  const s = store();
  assert.equal(prefs.loadHasDragged(s), false);
  prefs.saveHasDragged(s);
  assert.equal(prefs.loadHasDragged(s), true);
  assert.equal(prefs.loadHasDragged(blocked), false);
  prefs.saveHasDragged(blocked);
});

test("only Original with no captions and no title goes out as it is", () => {
  const untouched = [];
  for (const mode of MODES) for (const title of [true, false]) for (const animation of ["word_highlight", "line", "none"]) for (const words of [true, false]) {
    if (!frames.needsBurn({ ...STYLE, titleEnabled: title, animation }, words, mode)) untouched.push([mode, title, animation, words].join());
  }
  assert.deepEqual(untouched, [
    "landscape,false,word_highlight,false", "landscape,false,line,false", "landscape,false,none,true", "landscape,false,none,false",
  ], "without words there are no captions, whatever the look");
  assert.equal(frames.needsBurn({ ...STYLE, titleEnabled: undefined, animation: "none" }, false, "landscape"), true, "the title is on unless it was turned off");
});

test("posting and downloading go by that one rule, and leaving out captions keeps the shape and title", () => {
  const card = fs.readFileSync(path.join(root, "src/components/ai-clips/ClipCard.tsx"), "utf8");
  assert.match(card, /const needsBurn = clipNeedsBurn\(subtitleStyle, hasRealWords, convertMode\)/, "download");
  const schedule = card.slice(card.indexOf("async function handleSchedule"));
  assert.match(schedule, /withCaptions \? subtitleStyle : \{ \.\.\.subtitleStyle, animation: "none" \}/);
  assert.match(schedule, /if \(!clipNeedsBurn\(style, hasRealWords, convertMode\)\)/);
  assert.match(schedule, /subtitle_style: style, mode: convertMode/);
  const page = fs.readFileSync(path.join(root, "src/app/ai-clips/[id]/page.tsx"), "utf8");
  assert.match(page, /handleScheduled\(uid, t, render\)/, "the dialog passes on that the clip is still rendering");
});

test("the preview knows the sizes the burn makes", () => {
  const targets = fs.readFileSync(path.join(root, ".github/workflows/ai-clip-burn.yml"), "utf8").match(/TARGETS = \{([\s\S]*?)\n\s*\}/)[1];
  const real = Object.fromEntries([...targets.matchAll(/"(\w+)":\s*\((\d+), (\d+)\)/g)].map(([, mode, width, height]) => [mode, { width: +width, height: +height }]));
  assert.deepEqual(plain(frames.OUTPUT_SIZES), real);
});

test("each shape's frame, as large as fits the card, for a wide clip", () => {
  const got = Object.fromEntries(MODES.map((mode) => { const f = frames.previewFrame(mode, WIDE, CARD); return [mode, [f.width, f.height, f.fit, f.blurredBars]]; }));
  assert.deepEqual(got, {
    portrait_blur: [180, 320, "contain", true],
    portrait_auto: [180, 320, "cover", false],
    portrait_crop: [180, 320, "cover", false],
    portrait_45: [180, 225, "cover", false],
    square: [180, 180, "cover", false],
    landscape: [180, 101.25, "cover", false],
  });
});

test("a vertical clip fills every 9:16 shape and Original, with no bars", () => {
  for (const clip of [TALL, { width: 606, height: 1080 }, { width: 1080, height: 2400 }]) {
    for (const mode of ["portrait_blur", "portrait_auto", "portrait_crop"]) assert.deepEqual(plain(frames.previewFrame(mode, clip, CARD)), { ...CARD, fit: "cover", blurredBars: false }, `${mode} ${clip.height}`);
  }
  assert.deepEqual(plain(frames.previewFrame("landscape", TALL, CARD)), { ...CARD, fit: "cover", blurredBars: false });
  assert.equal(frames.previewFrame("portrait_blur", { width: 1080, height: 1350 }, CARD).blurredBars, true, "4:5 leaves bars");
  assert.deepEqual(plain(frames.previewFrame("landscape", null, CARD)), { ...CARD, fit: "cover", blurredBars: false }, "before its size is known");
});

test("behind the blur is the middle of the clip, cut to the frame", () => {
  assert.deepEqual(plain(frames.coverCrop({ width: 1600, height: 900 }, { width: 36, height: 64 })), { x: 546.875, y: 0, width: 506.25, height: 900 });
  assert.deepEqual(plain(frames.coverCrop({ width: 900, height: 3200 }, { width: 36, height: 64 })), { x: 0, y: 800, width: 900, height: 1600 });
});

test("captions sit at the same share of every shape's frame, in the size the burn gives them", () => {
  for (const mode of MODES) {
    const f = frames.previewFrame(mode, WIDE, CARD);
    const burned = mode === "landscape" ? WIDE : frames.OUTPUT_SIZES[mode];
    const shown = lib.captionLayout(STYLE, ["hi", "all"], f.width, f.height);
    const real = lib.captionLayout(STYLE, ["hi", "all"], burned.width, burned.height);
    const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${mode} ${what}: ${a} ${b}`);
    close(shown.y / f.height, 0.7, "position");
    close(shown.y / f.height, real.y / burned.height, "position in the burn");
    close(shown.fontSize / f.height, real.fontSize / burned.height, "size");
  }
});

test("dragging stays on the frame, and the arrow keys move in small steps", () => {
  assert.deepEqual([-3, 0, 0.5, 0.98, 7].map(frames.clampSpot), [0.01, 0.01, 0.5, 0.98, 0.98]);
  const key = (k, y) => { const next = frames.spotForKey(k, y); return next === null ? null : Number(next.toFixed(3)); };
  assert.deepEqual([key("ArrowUp", 0.7), key("ArrowDown", 0.7), key("PageUp", 0.7), key("PageDown", 0.7)], [0.69, 0.71, 0.6, 0.8]);
  assert.deepEqual([key("ArrowUp", 0.01), key("PageDown", 0.95)], [0.01, 0.98]);
  for (const other of ["Tab", "Enter", " ", "ArrowLeft", "toString"]) assert.equal(key(other, 0.5), null, other);
});

test("Top, Middle and Bottom: none is marked after a drag, and picking one lets go of the dragged spot", () => {
  const marked = (style) => [...box(style).match(/aria-label="Caption position"[\s\S]*?<\/div>/)[0].matchAll(/aria-pressed="true"[^>]*>(\w+)</g)].map((m) => m[1]);
  assert.deepEqual(marked({}), ["Bottom"]);
  assert.deepEqual(marked({ position: "auto" }), ["Bottom"], "auto is the same place");
  assert.deepEqual(marked({ position: "top" }), ["Top"]);
  const dragged = { ...STYLE, position: "top", customCaptionY: 0.33 };
  assert.deepEqual(marked(dragged), []);
  const picked = lib.changeStyle(dragged, "position", "top");
  assert.equal(picked.customCaptionY, undefined);
  assert.equal(lib.captionY(picked), 0.22);
  assert.equal(lib.pickedPosition(picked), "top");
});

test("the box marks the look and shape in use, and hides the caption controls without captions", () => {
  const pressed = (markup) => [...markup.matchAll(/<button[^>]*aria-pressed="true"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<svg[\s\S]*<\/svg>/g, "").replace(/<span aria-hidden="true"[\s\S]*?<\/span>(<\/span>)?/, "").replace(/<[^>]+>/g, "").trim());
  assert.deepEqual(pressed(box()).filter((t) => !/^\d$/.test(t)), ["Gold", "Bottom", "Full video + blur"]);
  const off = box(lib.applyPreset(STYLE, "none"), "square");
  assert.deepEqual(pressed(off), ["No captions", "Square"]);
  assert.doesNotMatch(off, /Words at a time|Caption size|drag the captions/);
  assert.match(box(), /Words at a time.*Caption size.*or drag the captions on any clip/s);
  assert.doesNotMatch(box(), /\d%</, "no percentage on screen");
  assert.match(box({ titleEnabled: false }), /role="switch" aria-checked="false" aria-label="Show title"/);
  for (const { value, hint } of CONVERT_MODE_OPTIONS) assert.ok(box({}, value).includes(hint.replaceAll("'", "&#x27;")), value);
});

test("the full settings leave out the built-in looks only under the box", () => {
  const picker = (props) => html(SubtitleStylePicker, { style: STYLE, onChange() {}, ...props });
  assert.match(picker(), />Looks<.*Gold.*Podcast.*Your saved looks/s);
  const under = picker({ savedLooksOnly: true });
  assert.match(under, />Saved looks</);
  assert.doesNotMatch(under, /Gold|Podcast/);
  assert.match(under, /Caption font/, "opens on the fonts");
  assert.doesNotMatch(picker() + under, /preset/i);
});

test("a late Post reply cannot move the creator away from another clip or a closed editor", async () => {
  const card = fs.readFileSync(path.join(root, "src/components/ai-clips/ClipCard.tsx"), "utf8");
  const handler = card.slice(card.indexOf("async function handleSchedule("), card.indexOf("const captionHandle ="));
  const js = ts.transpileModule(handler, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const composerRequest = {current:null}, navigations=[], errors=[];
  const open = (uploadId) => {
    const pending=Promise.withResolvers();
    const opening={current:null};
    const scope={
      composerRequest, opening, uploadId, visible:true, index:1, token:"fixture", title:"Sample",
      jobId:"job", convertMode:"portrait_blur", hasRealWords:true, subtitleStyle:STYLE,
      clipNeedsBurn:()=>true, setBurnError:value=>{if(value) errors.push(value);}, setBurning(){},
      fetch:()=>pending.promise, onScheduled:id=>navigations.push(id),
    };
    const start = new Function(...Object.keys(scope), js+"\nreturn handleSchedule;")(...Object.values(scope));
    const done = start(true);
    return {close:()=>opening.current.abort(), finish:async()=>{
      pending.resolve({ok:true,json:async()=>({ok:true,burnJobId:"job",uploadId})});
      await done;
    }};
  };
  const first=open("first"), second=open("second");
  await first.finish();
  assert.deepEqual(navigations,[]);
  second.close();
  await second.finish();
  assert.deepEqual(navigations,[]);
  await open("last").finish();
  assert.deepEqual(navigations,["last"]);
  assert.deepEqual(errors,[]);
  assert.equal(composerRequest.current,null);
});
