/** The upload goes ahead when the check takes longer than this. */
const CHECK_TIMEOUT_MS = 10_000;

/**
 * Asks before a video is uploaded whether it may be: why not, or null to go ahead. A check that
 * can't be made, or that fails on the server, never stops an upload; the server checks again when the upload is registered.
 */
export async function uploadRefusal(fileSize: number, accessToken: string, timeoutMs = CHECK_TIMEOUT_MS, signal?: AbortSignal): Promise<string | null> {
  const abort = new AbortController();
  if (signal?.aborted) return null;
  const stop = () => abort.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, timeoutMs);
  try {
    const res = await fetch("/api/uploads/check", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ file_size: fileSize }),
      signal: abort.signal,
    });
    // Only these two say something about the video or the plan
    if (res.status !== 400 && res.status !== 403) return null;
    const json = await res.json();
    return json?.ok === false ? json.error || "This video can't be uploaded right now." : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
