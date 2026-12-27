import assert from "node:assert/strict";
import { DEFAULT_PREVIEW_VOLUME, loadPreviewVolume, playerVolume, savePreviewVolume } from "../src/app/ai-clips/previewVolume.ts";

const store = (value = null) => ({ value, getItem() { return this.value; }, setItem(_k, v) { this.value = v; } });

assert.equal(playerVolume({ level: 100, muted: false }), 1);
assert.equal(playerVolume({ level: 50, muted: false }), 0.25);
assert.equal(playerVolume({ level: 80, muted: true }), 0);
assert.equal(playerVolume({ level: 900, muted: false }), 1, "the player throws above 1");

const s = store();
savePreviewVolume({ level: 15, muted: true }, s);
assert.deepEqual(loadPreviewVolume(s), { level: 15, muted: true });
assert.deepEqual(loadPreviewVolume(store('{"level":-5}')), { level: 0, muted: false });
for (const bad of [null, "nope", "{}", '{"level":"loud"}']) assert.deepEqual(loadPreviewVolume(store(bad)), DEFAULT_PREVIEW_VOLUME);
savePreviewVolume({ level: 1, muted: false }, { setItem() { throw new Error("blocked"); } });

console.log("ok - ai clip preview volume");
