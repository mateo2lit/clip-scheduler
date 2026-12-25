// Run: node --test scripts/test-ownership.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { sameOwner, isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "../src/lib/ownership.ts";
import { getUploadsBucket } from "../src/lib/uploadsBucket.ts";

test("sameOwner: when both rows have a team, the teams must match", () => {
  assert.equal(sameOwner({ team_id: "t", user_id: "u" }, { team_id: "t", user_id: "u2" }), true);
  assert.equal(sameOwner({ team_id: "t", user_id: "u" }, { team_id: "t2", user_id: "u" }), false);
});

test("sameOwner: a missing team on either side falls back to the same user (legacy rows)", () => {
  assert.equal(sameOwner({ team_id: null, user_id: "u" }, { team_id: "t", user_id: "u" }), true);
  assert.equal(sameOwner({ team_id: "t", user_id: "u" }, { team_id: null, user_id: "u" }), true);
  assert.equal(sameOwner({ team_id: null, user_id: "u" }, { team_id: "t", user_id: "u2" }), false);
  assert.equal(sameOwner({ team_id: "", user_id: "u" }, { user_id: "u2" }), false);
  assert.equal(sameOwner({ team_id: null, user_id: null }, { team_id: null, user_id: null }), false);
});

const ctx = { teamId: "t", userId: "u" };
test("isOwnStoragePath accepts the team folder and the caller's own folder", () => {
  for (const p of ["t/1-a.mp4", "t/thumbnails/1-auto.jpg", "t/brand/x.png", "u/1-a.mp4", "u/thumbnails/x.jpg"]) {
    assert.equal(isOwnStoragePath(p, ctx), true, p);
  }
});

test("isOwnStoragePath refuses other folders, traversal and odd input", () => {
  for (const p of ["t2/x.mp4", "u2/x.mp4", "tt/x.mp4", "t", "t/", "/t/x.mp4", "t//x.mp4", "t/../t2/x.mp4", "t/a%2Fx.mp4", "t/..%5cx.mp4",
    "t/./x.mp4", "t\\x.mp4", "t/x\n.mp4", "t/" + "a".repeat(1030), "", null, undefined, 42]) {
    assert.equal(isOwnStoragePath(p, ctx), false, String(p));
  }
  assert.equal(isOwnStoragePath("x.mp4", { teamId: "", userId: "" }), false);
  assert.equal(FOREIGN_PATH_MESSAGE, "That file isn't in your team's storage.");
});

test("isOwnStoragePath treats encoded dots like plain dots", () => {
  for (const p of ["t/%2e%2e/t2/s.mp4", "t/.%2e/t2/s.mp4", "t/x/%2E%2e/%2e./t2/s.mp4", "t/%2E/x.mp4"]) {
    assert.equal(isOwnStoragePath(p, ctx), false, p);
  }
});

test("isOwnStoragePath keeps %, ? and # allowed in file names", () => {
  for (const p of ["t/100%25 win #3.mp4", "t/a%2eb.mp4", "t/what?.mp4", "t/%2e%2e%2e.mp4"]) {
    assert.equal(isOwnStoragePath(p, ctx), true, p);
  }
});

test("getUploadsBucket resolves like the composer and ignores the worker's UPLOADS_BUCKET", () => {
  const keys = ["NEXT_PUBLIC_UPLOADS_BUCKET", "NEXT_PUBLIC_STORAGE_BUCKET", "UPLOADS_BUCKET"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    assert.equal(getUploadsBucket(), "clips");
    process.env.UPLOADS_BUCKET = "uploads";
    assert.equal(getUploadsBucket(), "clips");
    process.env.NEXT_PUBLIC_STORAGE_BUCKET = "b2";
    assert.equal(getUploadsBucket(), "b2");
    process.env.NEXT_PUBLIC_UPLOADS_BUCKET = "b1";
    assert.equal(getUploadsBucket(), "b1");
  } finally {
    for (const k of keys) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  }
});
