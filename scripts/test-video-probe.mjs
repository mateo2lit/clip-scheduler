// Run: node --test scripts/test-video-probe.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";
const plain = (x) => JSON.parse(JSON.stringify(x));

const probe = () => loadTs("src/lib/services/videoProbe.ts");
const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const ranged = (bytes) => async (start, end) => bytes.slice(start, end + 1);

test("sniff: ftyp at byte 4 is MP4/MOV/M4V, EBML is WebM/MKV, anything else is not a video", () => {
  const p = probe();
  assert.equal(p.sniffContainer(demo.slice(0, 64)), "mp4");
  assert.equal(p.sniffContainer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])), "webm");
  assert.equal(p.sniffContainer(new TextEncoder().encode("hello, this is a text file")), null);
  assert.equal(p.sniffContainer(new Uint8Array([0, 0, 0])), null);
});

test("probe reads duration and size from a fast-start MP4", async () => {
  const out = await probe().probeMp4(demo.length, ranged(demo));
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { duration_seconds: 8, width: 1080, height: 1920 });
});

test("probe finds moov at the end of the file through the tail range", async () => {
  const b = Buffer.from(demo);
  const moovAtEnd = new Uint8Array(Buffer.concat([b.subarray(0, 32), b.subarray(10093), b.subarray(32, 32 + 10053)]));
  const out = await probe().probeMp4(moovAtEnd.length, ranged(moovAtEnd), { headBytes: 4096, tailBytes: 16384 });
  assert.equal(out.duration_seconds, 8);
});

test("probe gives nulls instead of throwing on garbage", async () => {
  const junk = new Uint8Array(5000).fill(7);
  assert.deepEqual(JSON.parse(JSON.stringify(await probe().probeMp4(junk.length, ranged(junk), { timeoutMs: 200 }))), { duration_seconds: null, width: null, height: null });
});

// ── Fix round 1: hand-written ISO-BMFF reader, hostile files, brands, EBML DocType ──
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(8 + body.length), Buffer.from(type, "latin1"), body]); };
const full = (type, version, ...parts) => box(type, Buffer.from([version, 0, 0, 0]), ...parts);
const mvhd = (version, timescale, duration) => version === 0
  ? full("mvhd", 0, u32(0), u32(0), u32(timescale), u32(duration), Buffer.alloc(80))
  : full("mvhd", 1, Buffer.alloc(16), u32(timescale), u64(duration), Buffer.alloc(80));
const IDENTITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const ROT90 = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000];
const tkhd = (w, h, matrix = IDENTITY) => full("tkhd", 0, Buffer.alloc(20), Buffer.alloc(8), Buffer.alloc(8), Buffer.concat(matrix.map(u32)), u32(w * 65536), u32(h * 65536));
const hdlr = (handler) => full("hdlr", 0, u32(0), Buffer.from(handler, "latin1"), Buffer.alloc(12), Buffer.from([0]));
const trak = (handler, w, h, matrix) => box("trak", tkhd(w, h, matrix), box("mdia", hdlr(handler)));
const ftyp = (major = "isom", compat = ["isom", "iso2", "avc1", "mp41"]) => box("ftyp", Buffer.from(major, "latin1"), u32(512), ...compat.map((c) => Buffer.from(c, "latin1")));
const mp4 = (...moovChildren) => new Uint8Array(Buffer.concat([ftyp(), box("moov", ...moovChildren), box("mdat", Buffer.alloc(100))]));
const nulls = { duration_seconds: null, width: null, height: null };

test("probe: version-1 mvhd (64-bit duration)", async () => {
  const f = mp4(mvhd(1, 1000, 12_500), trak("vide", 1280, 720));
  assert.deepEqual(plain(await probe().probeMp4(f.length, ranged(f))), { duration_seconds: 12.5, width: 1280, height: 720 });
});

test("probe: implausible values become null (duration over 24 h, sizes over 16384 or under 2 px)", async () => {
  const run = async (...children) => { const f = mp4(...children); return plain(await probe().probeMp4(f.length, ranged(f))); };
  assert.deepEqual(await run(mvhd(0, 1, 0xfffffffe), trak("vide", 1280, 720)), { duration_seconds: null, width: 1280, height: 720 });
  assert.deepEqual(await run(mvhd(0, 1, 86_400), trak("vide", 1280, 720)), { duration_seconds: 86_400, width: 1280, height: 720 });
  assert.deepEqual(await run(mvhd(0, 1, 86_401), trak("vide", 16_384, 2)), { duration_seconds: null, width: 16_384, height: 2 });
  assert.deepEqual(await run(mvhd(0, 1000, 5000), trak("vide", 0xffff, 720)), { duration_seconds: 5, width: null, height: null }); // tkhd width 0xFFFF0000
  assert.deepEqual(await run(mvhd(0, 1000, 5000), trak("vide", 1280, 16_385)), { duration_seconds: 5, width: null, height: null });
  assert.deepEqual(await run(mvhd(0, 1000, 5000), trak("vide", 0.5, 720)), { duration_seconds: 5, width: null, height: null });
});

test("probe: an audio track before the video track does not hide the video size", async () => {
  const f = mp4(mvhd(0, 600, 1800), trak("soun", 0, 0), trak("vide", 720, 1280));
  assert.deepEqual(plain(await probe().probeMp4(f.length, ranged(f))), { duration_seconds: 3, width: 720, height: 1280 });
});

test("probe: a 90° rotation matrix swaps width and height; a zero-size video track falls back to a sized one", async () => {
  const rotated = mp4(mvhd(0, 1000, 1000), trak("vide", 1920, 1080, ROT90));
  assert.deepEqual(plain(await probe().probeMp4(rotated.length, ranged(rotated))), { duration_seconds: 1, width: 1080, height: 1920 });
  const zero = mp4(mvhd(0, 1000, 1000), trak("vide", 0, 0), trak("text", 640, 360));
  assert.deepEqual(plain(await probe().probeMp4(zero.length, ranged(zero))), { duration_seconds: 1, width: 640, height: 360 });
});

test("probe: a crafted stsz with a huge sample_count returns nulls quickly without a large allocation", async () => {
  const stsz = full("stsz", 0, u32(1), u32(0xffffffff)); // sample_size != 0, ~2^32 samples declared, no data
  const hostile = new Uint8Array(Buffer.concat([ftyp(), box("moov", box("trak", box("mdia", box("minf", box("stbl", stsz)))))]));
  assert.ok(hostile.length < 200);
  // Loaded before the clock starts, so only the probe itself is timed.
  const { probeMp4 } = probe();
  let reads = 0;
  const read = ranged(hostile);
  const counted = async (start, end) => (reads++, read(start, end));
  const heapBefore = process.memoryUsage().heapUsed;
  const started = Date.now();
  const out = plain(await probeMp4(hostile.length, counted));
  assert.deepEqual(out, nulls);
  // The work does not grow with the declared count: a few reads, and well under the seconds that
  // even an empty loop over ~2^32 samples takes. The bound is ~100x the normal time, so a busy
  // machine cannot make it flake.
  assert.ok(reads <= 20, `bounded reads (${reads})`);
  assert.ok(Date.now() - started < 3000, "returns quickly");
  assert.ok(process.memoryUsage().heapUsed - heapBefore < 100 * 1024 * 1024, "no large allocation");
});

test("probe: box sizes 0, 1 (largesize) and beyond the buffer are handled; moov missing gives nulls", async () => {
  // largesize mdat before moov
  const big = Buffer.concat([u32(1), Buffer.from("mdat"), u64(16 + 50), Buffer.alloc(50)]);
  const withLarge = new Uint8Array(Buffer.concat([ftyp(), big, box("moov", mvhd(0, 10, 50), trak("vide", 320, 240))]));
  assert.deepEqual(plain(await probe().probeMp4(withLarge.length, ranged(withLarge))), { duration_seconds: 5, width: 320, height: 240 });
  // size 0 = "to the end of the file" on the last box (moov)
  const moov = box("moov", mvhd(0, 10, 20), trak("vide", 2, 2));
  moov.writeUInt32BE(0, 0);
  const sizeZero = new Uint8Array(Buffer.concat([ftyp(), moov]));
  assert.equal((await probe().probeMp4(sizeZero.length, ranged(sizeZero))).duration_seconds, 2);
  // a box claiming more bytes than the file has
  const lying = new Uint8Array(Buffer.concat([ftyp(), u32(0x7ffffff0), Buffer.from("moov"), mvhd(0, 10, 20)]));
  assert.deepEqual(plain(await probe().probeMp4(lying.length, ranged(lying))), nulls);
  // no moov at all
  const none = new Uint8Array(Buffer.concat([ftyp(), box("mdat", Buffer.alloc(64))]));
  assert.deepEqual(plain(await probe().probeMp4(none.length, ranged(none))), nulls);
});

test("probe: a rejecting fetchRange gives nulls", async () => {
  assert.deepEqual(plain(await probe().probeMp4(demo.length, async () => { throw new Error("network"); })), nulls);
});

test("probe: on timeout it gives nulls and aborts the signal it passed to fetchRange", async () => {
  let signal;
  const hang = (start, end, s) => { signal = s; return new Promise(() => {}); };
  const out = plain(await probe().probeMp4(demo.length, hang, { timeoutMs: 50 }));
  assert.deepEqual(out, nulls);
  assert.equal(signal?.aborted, true);
});

test("sniff: still-image and raw-photo brands are refused unless a video brand is also listed", () => {
  const p = probe();
  const head = (major, compat) => new Uint8Array(ftyp(major, compat)).slice(0, 64);
  assert.equal(p.sniffContainer(head("heic", ["mif1", "heic"])), null);
  assert.equal(p.sniffContainer(head("mif1", ["mif1", "miaf"])), null);
  assert.equal(p.sniffContainer(head("avif", ["avif", "mif1", "miaf"])), null);
  assert.equal(p.sniffContainer(head("crx ", ["crx ", "isom"])), "mp4", "a video brand wins");
  assert.equal(p.sniffContainer(head("crx ", ["crx "])), null);
  assert.equal(p.sniffContainer(head("msf1", ["msf1", "iso8"])), null);
  for (const major of ["qt  ", "M4V ", "3gp4", "mp42", "isom"]) assert.equal(p.sniffContainer(head(major, [major])), "mp4", major);
  assert.equal(p.sniffContainer(new Uint8Array(0)), null);
  assert.equal(p.sniffContainer(new Uint8Array(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))), null, "ftyp without a readable brand");
});

test("sniff: EBML needs DocType webm or matroska when the DocType is readable", () => {
  const p = probe();
  const ebml = (docType) => {
    const el = (id, data) => Buffer.concat([Buffer.from(id), Buffer.from([0x80 | data.length]), data]);
    const body = Buffer.concat([el([0x42, 0x86], Buffer.from([1])), el([0x42, 0x82], Buffer.from(docType, "latin1")), el([0x42, 0x87], Buffer.from([4]))]);
    return new Uint8Array(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | body.length]), body]));
  };
  assert.equal(p.sniffContainer(ebml("webm")), "webm");
  assert.equal(p.sniffContainer(ebml("matroska")), "webm");
  assert.equal(p.sniffContainer(ebml("xyz")), null);
  assert.equal(p.sniffContainer(ebml("webm").slice(0, 7)), "webm", "DocType not readable in the head: the magic decides");
});
