/**
 * A lightweight guard against accidentally resuming with another recording.
 * Store only a digest of a few file slices, never a name, path or media bytes.
 * The server still enforces project and upload ownership.
 */
const key = (id: string) => "ai-source:" + id;
const WRONG_FILE = "This looks like a different recording. Pick the original video you used for this project.";

async function fingerprint(file: Blob): Promise<string> {
  const width = 4096;
  const last = Math.max(0, file.size - width);
  const sample = new Blob([String(file.size), ...[0, 0.25, 0.5, 0.75, 1].map(fraction => {
    const start = Math.floor(last * fraction);
    return file.slice(start, start + width);
  })]);
  const digest = await crypto.subtle.digest("SHA-256", await sample.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function rememberSource(id: string, file: Blob) {
  // Local storage and Web Crypto can be disabled. Duration checks still apply.
  try { localStorage.setItem(key(id), await fingerprint(file)); } catch {}
}

export function forgetSource(id: string) {
  try { localStorage.removeItem(key(id)); } catch {}
}

export function hasSource(id: string) {
  try { return !!localStorage.getItem(key(id)); } catch { return false; }
}

export async function checkSource(id: string, file: Blob, durationSec?: number, minutes?: number) {
  // Declared lengths round up to tenths of a minute.
  if (minutes && durationSec !== undefined && Math.abs(durationSec - minutes * 60) > 6.1) throw new Error(WRONG_FILE);
  if (hasSource(id)) {
    if (localStorage.getItem(key(id)) !== await fingerprint(file)) throw new Error(WRONG_FILE);
  } else if (durationSec === undefined) throw new Error("Pick the recording in the browser that started this project.");
}
