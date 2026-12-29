// src/lib/services/videoProbe.ts
// Checks on an uploaded video that read only a few bytes of it:
// - sniffContainer: is the first chunk an MP4/MOV/M4V or a WebM/MKV container (and not a
//   HEIF/AVIF still image or a raw photo, which also start with "ftyp")?
// - probeMp4: best-effort duration and frame size, read from two byte ranges (head and tail)
//   so the whole file is never buffered (a worker that buffered a 192 MB video was killed).
//
// probeMp4 walks ISO-BMFF boxes by hand instead of using mp4box: mp4box parses every box it is
// given, and a crafted ~80-byte file (an stsz box declaring 2^31 samples) made it fill a huge
// array synchronously, which no timeout can interrupt. This reader only looks at
// moov/mvhd, moov/trak/tkhd and moov/trak/mdia/hdlr, never allocates from a size or count
// declared in the file, and caps how many boxes it visits.
// A probe failure is not an error: the fields stay null.

export type VideoContainer = "mp4" | "webm";

export type ProbeResult = {
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
};

/**
 * Reads bytes `start..end` of the file, both inclusive (an HTTP Range request). `signal` is
 * aborted when the probe gives up (timeout), so a reader that honours it can stop downloading.
 */
export type FetchRange = (start: number, end: number, signal?: AbortSignal) => Promise<Uint8Array>;

export type ProbeOptions = { headBytes?: number; tailBytes?: number; timeoutMs?: number };

const DEFAULT_HEAD_BYTES = 2 * 1024 * 1024;
const DEFAULT_TAIL_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TOP_LEVEL_BOXES = 1024;
const MAX_CHILD_BOXES = 4096;
// Values outside these are crafted or broken headers: reported as unknown (null), never stored.
const MAX_DURATION_SECONDS = 86_400;
const MIN_DIMENSION = 2;
const MAX_DIMENSION = 16_384;

// ── Container sniffing ────────────────────────────────────────────────────────

const VIDEO_BRANDS = new Set([
  "isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "M4VH", "M4VP",
  "qt  ", "3gp4", "3gp5", "3gp6", "3g2a",
]);
// HEIF/AVIF still images and image sequences, and Canon raw photos.
const IMAGE_BRANDS = new Set([
  "heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "mif2", "msf1", "avif", "avis", "crx ",
]);

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

function sniffFtyp(head: Uint8Array): "mp4" | null {
  const declared = u32(head, 0);
  const headerLength = declared === 1 ? 16 : 8;
  if (head.length < headerLength + 4) return null; // no readable major brand
  const end = declared >= headerLength + 8 ? Math.min(declared, head.length) : head.length;
  const brands = [ascii(head, headerLength, 4)];
  for (let at = headerLength + 8; at + 4 <= end; at += 4) brands.push(ascii(head, at, 4));
  if (brands.some((b) => IMAGE_BRANDS.has(b)) && !brands.some((b) => VIDEO_BRANDS.has(b))) return null;
  return "mp4";
}

/** An EBML variable-length integer at `at`: its length and value (marker bit removed), or null. */
function ebmlVint(b: Uint8Array, at: number): { length: number; value: number; allOnes: boolean } | null {
  if (at >= b.length || b[at] === 0) return null;
  const length = Math.clz32(b[at]) - 23; // 1..8
  if (at + length > b.length) return null;
  let value = b[at] & (0xff >> length);
  let allOnes = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  return { length, value, allOnes };
}

/** The EBML header's DocType when it lies inside `head`, else null. */
function ebmlDocType(head: Uint8Array): string | null {
  const headerSize = ebmlVint(head, 4);
  if (!headerSize || headerSize.allOnes) return null;
  let at = 4 + headerSize.length;
  const end = Math.min(head.length, at + headerSize.value);
  for (let n = 0; n < 32 && at < end; n++) {
    const id = ebmlVint(head, at);
    if (!id) return null;
    const size = ebmlVint(head, at + id.length);
    if (!size || size.allOnes) return null;
    const dataAt = at + id.length + size.length;
    if (id.length === 2 && head[at] === 0x42 && head[at + 1] === 0x82) {
      if (size.value > 16) return "?"; // longer than any DocType we accept
      return dataAt + size.value <= head.length ? ascii(head, dataAt, size.value).replace(/\0+$/, "") : null;
    }
    at = dataAt + size.value;
  }
  return null;
}

export function sniffContainer(head: Uint8Array): VideoContainer | null {
  if (head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) return sniffFtyp(head); // "ftyp"
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) { // EBML
    const docType = ebmlDocType(head);
    return docType === null || docType === "webm" || docType === "matroska" ? "webm" : null;
  }
  return null;
}

// ── MP4 probe ─────────────────────────────────────────────────────────────────

const UNKNOWN: ProbeResult = { duration_seconds: null, width: null, height: null };

/** Bytes held in memory, by their offset in the file. */
type Piece = { start: number; bytes: Uint8Array };

/** The piece holding file bytes [start, start + length), or null. */
function locate(pieces: Piece[], start: number, length: number): { piece: Piece; at: number } | null {
  for (const p of pieces) {
    if (start >= p.start && start + length <= p.start + p.bytes.length) return { piece: p, at: start - p.start };
  }
  return null;
}

type Box = { type: string; start: number; end: number; body: number }; // offsets within one buffer

/** One box header at `at` inside `b`, limited to `limit`; null when it does not fit. */
function readBox(b: Uint8Array, at: number, limit: number): Box | null {
  if (at + 8 > limit) return null;
  let size = u32(b, at);
  let body = at + 8;
  if (size === 1) {
    if (at + 16 > limit) return null;
    const hi = u32(b, at + 8);
    if (hi > 0x1fffff) return null; // beyond Number.MAX_SAFE_INTEGER
    size = hi * 2 ** 32 + u32(b, at + 12);
    body = at + 16;
  } else if (size === 0) {
    size = limit - at;
  }
  if (size < body - at || at + size > limit) return null;
  return { type: ascii(b, at + 4, 4), start: at, end: at + size, body };
}

/** Children of a box, bounded by a shared visit budget. */
function* children(b: Uint8Array, parent: Box, budget: { left: number }): Generator<Box> {
  let at = parent.body;
  while (at < parent.end && budget.left-- > 0) {
    const child = readBox(b, at, parent.end);
    if (!child) return;
    yield child;
    at = child.end;
  }
}

const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : null);
const i32 = (b: Uint8Array, at: number) => u32(b, at) | 0;

function mvhdDuration(b: Uint8Array, box: Box): number | null {
  const v = box.body;
  const version = b[v];
  const need = version === 1 ? 32 : 20;
  if (v + need > box.end) return null;
  if (version === 1) {
    const timescale = u32(b, v + 20);
    const hi = u32(b, v + 24);
    const lo = u32(b, v + 28);
    if (hi === 0xffffffff && lo === 0xffffffff) return null; // unknown duration
    const t = positive(timescale);
    return t === null ? null : positive((hi * 2 ** 32 + lo) / t);
  }
  const timescale = positive(u32(b, v + 12));
  const duration = u32(b, v + 16);
  if (timescale === null || duration === 0xffffffff) return null;
  return positive(duration / timescale);
}

/** tkhd width/height (16.16 fixed point), swapped when the matrix turns the picture 90° or 270°. */
function tkhdSize(b: Uint8Array, box: Box): { width: number; height: number } | null {
  const v = box.body;
  const widthAt = v + (b[v] === 1 ? 88 : 76);
  if (widthAt + 8 > box.end) return null;
  const width = u32(b, widthAt) / 65536;
  const height = u32(b, widthAt + 4) / 65536;
  const matrixAt = widthAt - 36;
  const [a, bb, c, d] = [i32(b, matrixAt), i32(b, matrixAt + 4), i32(b, matrixAt + 12), i32(b, matrixAt + 16)];
  const quarterTurn = a === 0 && d === 0 && bb !== 0 && c !== 0;
  return quarterTurn ? { width: height, height: width } : { width, height };
}

function readMoov(b: Uint8Array, moov: Box): ProbeResult {
  const budget = { left: MAX_CHILD_BOXES };
  let duration: number | null = null;
  let video: { width: number; height: number } | null = null;
  let sized: { width: number; height: number } | null = null;
  for (const box of children(b, moov, budget)) {
    if (box.type === "mvhd") duration = mvhdDuration(b, box);
    if (box.type !== "trak") continue;
    let size: { width: number; height: number } | null = null;
    let handler: string | null = null;
    for (const t of children(b, box, budget)) {
      if (t.type === "tkhd") size = tkhdSize(b, t);
      if (t.type !== "mdia") continue;
      for (const m of children(b, t, budget)) {
        if (m.type === "hdlr" && m.body + 12 <= m.end) handler = ascii(b, m.body + 8, 4);
      }
    }
    const hasSize = size !== null && size.width > 0 && size.height > 0;
    if (hasSize && handler === "vide" && video === null) video = size;
    if (hasSize && sized === null) sized = size;
  }
  const picked = video ?? sized;
  const plausibleSize = !!picked && [picked.width, picked.height].every((n) => n >= MIN_DIMENSION && n <= MAX_DIMENSION);
  return {
    duration_seconds: duration !== null && duration <= MAX_DURATION_SECONDS ? duration : null,
    width: plausibleSize ? Math.round(picked.width) : null,
    height: plausibleSize ? Math.round(picked.height) : null,
  };
}

/** Walks the top-level boxes from offset 0 through the bytes in hand; reads moov if it is all there. */
async function probeFromPieces(size: number, head: Piece, loadTail: () => Promise<Piece | null>): Promise<ProbeResult> {
  const pieces: Piece[] = [head];
  let tailTried = false;
  let pos = 0;
  for (let n = 0; n < MAX_TOP_LEVEL_BOXES && pos < size; n++) {
    let header = locate(pieces, pos, Math.min(16, size - pos));
    if (!header && !tailTried) {
      tailTried = true;
      const tail = await loadTail();
      if (tail) pieces.push(tail);
      header = locate(pieces, pos, Math.min(16, size - pos));
    }
    if (!header) return { ...UNKNOWN };
    const { piece, at } = header;
    // Sizes are checked against the end of the FILE (in this buffer's coordinates), so a box may
    // run past the bytes in hand (mdat usually does) but never past the file.
    const box = readBox(piece.bytes, at, size - piece.start);
    if (!box) return { ...UNKNOWN };
    if (box.type === "moov") {
      // moov must lie whole inside one buffer; the head and tail are never stitched together.
      return box.end <= piece.bytes.length ? readMoov(piece.bytes, box) : { ...UNKNOWN };
    }
    pos = piece.start + box.end;
  }
  return { ...UNKNOWN };
}

export async function probeMp4(size: number, fetchRange: FetchRange, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const headBytes = opts.headBytes ?? DEFAULT_HEAD_BYTES;
  const tailBytes = opts.tailBytes ?? DEFAULT_TAIL_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(size) || size <= 0 || !(headBytes > 0) || !(tailBytes >= 0)) return { ...UNKNOWN };

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ProbeResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ...UNKNOWN });
    }, timeoutMs);
  });

  // Half-open ranges: the head [0, min(size, headBytes)), then the tail when the file is larger.
  const read = async (start: number, end: number): Promise<Piece> => ({ start, bytes: await fetchRange(start, end - 1, controller.signal) });
  const work = (async () => {
    try {
      const head = await read(0, Math.min(size, headBytes));
      const loadTail = async () => (size > headBytes ? read(Math.max(headBytes, size - tailBytes), size) : null);
      return await probeFromPieces(size, head, loadTail);
    } catch {
      return { ...UNKNOWN };
    }
  })();

  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
