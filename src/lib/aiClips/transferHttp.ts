/** Browser-only transfer helpers. Slow connections are fine, silent hangs aren't. */
export class TransferError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
  get transient() { return !this.status || [408, 429].includes(this.status) || this.status >= 500; }
}

export async function retryTransfer<T>(
  send: () => Promise<T>, signal?: AbortSignal, attempts = 3,
): Promise<T> {
  for (let i = 1; ; i++) {
    signal?.throwIfAborted();
    try { return await send(); }
    catch (e) {
      signal?.throwIfAborted();
      if (i >= attempts || !(e instanceof TransferError && e.transient)) throw e;
      await new Promise<void>((resolve, reject) => {
        const offline = typeof window !== "undefined" && window.navigator.onLine === false;
        const timer = setTimeout(done, offline ? 60_000 : i * 1000);
        function done() {
          clearTimeout(timer);
          signal?.removeEventListener("abort", done);
          if (offline) window.removeEventListener("online", done);
          if (signal?.aborted) reject(signal.reason);
          else resolve();
        }
        signal?.addEventListener("abort", done, { once: true });
        if (offline) window.addEventListener("online", done, { once: true });
      });
    }
  }
}

/** Bounded JSON or form POST. Only explicit retries at idempotent call sites. */
export async function postTransfer(url: string, body: object, signal?: AbortSignal, token?: string) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });
  const form = body instanceof FormData;
  const timer = setTimeout(cancel, form ? 180_000 : 60_000);
  try {
    const response = await fetch(url, {
      method: "POST", signal: controller.signal,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(form ? {} : { "Content-Type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.ok) {
      // Only surface actionable refusals, never proxy HTML or storage/DB failures.
      const message = response.status === 401 ? "Sign in again to continue." :
        [403, 409, 429].includes(response.status) && typeof json?.error === "string" ? json.error :
        "Couldn't save your upload. Check your connection and try again.";
      throw new TransferError(message, response.ok ? 0 : response.status);
    }
    return json;
  } catch (e) {
    signal?.throwIfAborted();
    if (e instanceof TransferError) throw e;
    throw new TransferError("Can't reach Clip Dash. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export function putFile(url: string, blob: Blob, signal: AbortSignal, progress: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => xhr.abort();
    function finish(error?: unknown) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve();
    }
    function reset() {
      clearTimeout(timer);
      timer = setTimeout(cancel, 120_000);
    }
    xhr.upload.onprogress = (e) => {
      reset();
      if (e.lengthComputable && e.total > 0) progress(e.loaded / e.total);
    };
    xhr.onload = () => finish(xhr.status >= 200 && xhr.status < 300 ? undefined :
      new TransferError("The upload didn't finish. Please try again.", xhr.status));
    xhr.onerror = xhr.onabort = () => finish(signal.aborted ? signal.reason :
      new TransferError("The upload stopped. Check your connection and try again."));
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", blob.type || "video/mp4");
    signal.addEventListener("abort", cancel, { once: true });
    reset();
    try { xhr.send(blob); } catch (e) { finish(e); }
  });
}
