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
export function uploadWithProgress(opts: {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
  bucket: string;
  path: string;
  file: Blob;
  onProgress: (fraction: number) => void;
  /** Aborting it cancels the upload. */
  signal?: AbortSignal;
}): Promise<void> {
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
