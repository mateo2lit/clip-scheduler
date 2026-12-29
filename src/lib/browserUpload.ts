// Browser-side file uploads to Supabase Storage. Client only.

/** A file name Storage accepts as part of a key: plain letters, digits, dot, dash and underscore. */
export function storageFileName(name: string): string {
  const clean = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/\.{2,}/g, ".");
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 ? clean.slice(dot).slice(0, 10) : "";
  const stem = (dot > 0 ? clean.slice(0, dot) : clean).replace(/^[._-]+|[._-]+$/g, "").slice(0, 80);
  return `${stem || "file"}${ext}`;
}

/**
 * The same request supabase-js makes for `storage.from(bucket).upload(path, file)`, sent with
 * XMLHttpRequest because fetch can't report upload progress. Rejects with a readable message.
 */
type UploadOptions = {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
  bucket: string;
  path: string;
  file: Blob;
  onProgress: (fraction: number) => void;
  /** Aborting it cancels the upload. */
  signal?: AbortSignal;
  currentToken?: () => Promise<string | null>;
  onReconnect?: (waiting: boolean) => void;
};

export function uploadWithProgress(opts: UploadOptions): Promise<void> {
  if (opts.currentToken) return resumeUpload(opts);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${opts.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/${opts.bucket}/${opts.path}`);
    xhr.setRequestHeader("Authorization", `Bearer ${opts.accessToken}`);
    xhr.setRequestHeader("apikey", opts.anonKey);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts.onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = "";
      try {
        const body = JSON.parse(xhr.responseText);
        message = body?.message || body?.error || "";
      } catch {}
      reject(new Error(message || `Upload failed (${xhr.status}). Please try again.`));
    };
    xhr.onerror = () => reject(new Error("The connection dropped during the upload. Check your internet and upload the video again."));
    xhr.onabort = () => reject(new Error("The upload was cancelled."));

    opts.signal?.addEventListener("abort", () => xhr.abort());

    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", opts.file);
    xhr.send(form);
  });
}

const PART = 6 * 1024 * 1024;
const stopped = () => new Error("The upload was cancelled.");
class StorageRefusal extends Error {}

function waitToRetry(signal: AbortSignal | undefined, ms: number) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort",finish);
      globalThis.removeEventListener?.("online",finish);
      if (signal?.aborted) reject(stopped());
      else resolve();
    };
    // Offline attempts do not consume retries. Let the online event wake us
    // immediately and probe occasionally if the browser misses that event.
    const timer = setTimeout(finish, globalThis.navigator?.onLine === false ? 30_000 : ms);
    signal?.addEventListener("abort",finish,{once:true});
    globalThis.addEventListener?.("online",finish,{once:true});
  });
}

/** Session refresh itself can wait on a network connection or another tab. */
export function waitForUploadSession<T>(session: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return session;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(stopped());
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    session.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

function retryable(status: number) {
  return [408, 423, 429].includes(status) || status >= 500;
}

/** A definitive refusal clears the composer's pending registration. */
export class RegistrationRefused extends Error {}

/** Retry only the receipt for a video already stored. A lost response must
 * never create a second upload, even if the first request is still running. */
export async function registerCompletedUpload(opts: {
  bucket: string;
  path: string;
  fileSize: number;
  registrationId: string;
  currentToken: () => Promise<string | null>;
  onReconnect: (waiting: boolean) => void;
  signal: AbortSignal;
}): Promise<string> {
  const { signal } = opts;
  const body = JSON.stringify({
    bucket: opts.bucket, file_path: opts.path, file_size: opts.fileSize, registration_id: opts.registrationId,
  });
  let failures = 0;
  while (!signal.aborted) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(cancel, 30_000);
    try {
      const token = await waitForUploadSession(opts.currentToken(), controller.signal);
      if (!token) throw new Error("Waiting for your session");
      const response = await fetch("/api/uploads/create", {
        method: "POST", signal: controller.signal, body,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      });
      const result = await response.json().catch(() => null);
      // Older servers assign their own ID. A confirmed success must never be retried.
      if (response.ok && result?.ok && typeof result.id === "string" && result.id) {
        opts.onReconnect(false);
        return result.id;
      }
      if (!response.ok && response.status !== 401 && !retryable(response.status)) {
        throw new RegistrationRefused(result?.error || "Could not save your video. Please try again.");
      }
    } catch (error) {
      if (error instanceof RegistrationRefused) throw error;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }
    if (signal.aborted) throw stopped();
    if (globalThis.navigator?.onLine !== false && ++failures > 5) {
      throw new Error("Your video uploaded. Keep this tab open and choose Finish saving to retry.");
    }
    opts.onReconnect(true);
    await waitToRetry(signal, 500 * 2 ** Math.max(0, failures - 1));
  }
  throw stopped();
}

/** One in-memory TUS session. After any lost reply, Storage's offset wins.
 * No file, upload link or access token is saved to local storage. */
export async function resumeUpload(opts: UploadOptions) {
  const project = new URL(opts.supabaseUrl);
  const storage = new URL("/storage/v1/upload/resumable", project);
  if (/^[a-z0-9-]+[.]supabase[.]co$/.test(project.hostname)) {
    storage.hostname = project.hostname.replace(".supabase.co",".storage.supabase.co");
  }
  const metadata = Object.entries({
    bucketName:opts.bucket, objectName:opts.path, contentType:opts.file.type || "video/mp4", cacheControl:"3600",
  }).map(([name,value]) => name+" "+btoa(String.fromCharCode(...new TextEncoder().encode(value)))).join(",");
  let session: URL | undefined;
  let offset = 0;
  let check = false;
  let failures = 0;
  const request = async (method: string, headers: Record<string,string>, body?: Blob) => {
    const token = opts.currentToken ? await waitForUploadSession(opts.currentToken(), opts.signal) : opts.accessToken;
    if (!token) {
      if (globalThis.navigator?.onLine === false) throw new Error("Offline");
      throw new StorageRefusal("Sign in again to upload your video.");
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (opts.signal?.aborted) throw stopped();
    opts.signal?.addEventListener("abort",cancel,{once:true});
    const timeout = setTimeout(cancel, 180_000);
    try {
      const response = await fetch(session || storage,{
        method, redirect:"error", cache:"no-store", signal:controller.signal, body,
        headers:{ "Tus-Resumable":"1.0.0", apikey:opts.anonKey, Authorization:"Bearer "+token, ...headers },
      });
      if (response.ok) return response;
      if (response.status === 409 || retryable(response.status)) throw new Error("Retry");
      throw new StorageRefusal(response.status === 413 ? "The file is too large for storage." :
        "Storage could not continue this upload ("+response.status+"). Choose the file again.");
    } finally {
      clearTimeout(timeout);
      opts.signal?.removeEventListener("abort",cancel);
    }
  };
  while (offset < opts.file.size) {
    if (opts.signal?.aborted) throw stopped();
    try {
      if (!session) {
        const response = await request("POST",{
          "Upload-Length":String(opts.file.size),"Upload-Metadata":metadata,"x-upsert":"false",
        });
        const location = response.headers.get("Location");
        if (!location) throw new StorageRefusal("Storage did not provide an upload address.");
        const next = new URL(location,storage);
        if (![storage.origin,project.origin].includes(next.origin) || !next.pathname.startsWith(storage.pathname+"/") ||
            next.username || next.password || next.hash) throw new StorageRefusal("Unexpected upload address.");
        session = next;
      }
      const end = Math.min(opts.file.size, offset + PART);
      const res = check ? await request("HEAD",{}) : await request("PATCH",{
        "Content-Type":"application/offset+octet-stream","Upload-Offset":String(offset),
      },opts.file.slice(offset,end));
      const raw = res.headers.get("Upload-Offset");
      const next = Number(raw);
      if (!raw || !Number.isSafeInteger(next) || next < offset || next > end || (!check && next !== end)) {
        throw new StorageRefusal("Storage could not verify the uploaded part. Choose the file again.");
      }
      if (next > offset) failures = 0;
      offset = next;
      check = false;
      opts.onReconnect?.(false);
      opts.onProgress(offset / opts.file.size);
    } catch (err) {
      if (opts.signal?.aborted) throw stopped();
      if (err instanceof StorageRefusal) throw err;
      check = !!session;
      opts.onReconnect?.(true);
      if (globalThis.navigator?.onLine !== false && ++failures > 12) {
        throw new Error("Storage is still unavailable. Check your connection and try again.");
      }
      await waitToRetry(opts.signal, Math.min(30000,500 * 2 ** Math.max(0,failures-1)));
    }
  }
}

/** YouTube takes thumbnails up to 2 MB and Instagram takes covers only as JPEG. */
const THUMBNAIL_MAX_BYTES = 2_000_000;

/** The picked thumbnail as a JPEG every platform accepts, or the original if it can't be converted. */
export async function toJpegThumbnail(file: File): Promise<Blob> {
  if (file.type === "image/jpeg" && file.size <= THUMBNAIL_MAX_BYTES) return file;
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1920 / Math.max(image.width, image.height), 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // JPEG has no transparency; without this, transparent areas would turn black.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= THUMBNAIL_MAX_BYTES) return blob;
    }
    return file;
  } catch {
    return file;
  }
}
