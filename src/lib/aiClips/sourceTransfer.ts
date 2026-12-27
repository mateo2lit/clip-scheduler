import { supabase } from "@/app/login/supabaseClient";
import { chunkSecondsFor } from "@/lib/aiClips/chunkPlan";
import type { ChunkUploadToken } from "@/types/aiClipsLarge";

type Transfer = {
  file: File; uploadUrl?: string; chunkUploadToken?: ChunkUploadToken; minutes: number;
  controller: AbortController; progress: number; started?: number; sent?: boolean; error?: string;
};
// File handles and signed links stay in the originating tab, even across internal navigation.
const transfers = new Map<string, Transfer>();
export function stageFile(id: string, transfer: Pick<Transfer,"file"|"uploadUrl"|"chunkUploadToken"|"minutes">) {
  transfers.set(id, {...transfer, controller: new AbortController(), progress: 0});
}
export function releaseFile(id: string) {
  transfers.get(id)?.controller.abort();
  transfers.delete(id);
}
export function transferFor(id: string) { return transfers.get(id); }

function uploadFileWithProgress(file: File, signedUrl: string, signal: AbortSignal, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => { if (xhr.status >= 200 && xhr.status < 300) resolve(); else reject(new Error(`Upload failed: ${xhr.status}`)); };
    xhr.onerror = () => reject(new Error("Upload network error"));
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("Content-Type", file.type || "video/mp4");
    xhr.onabort = () => reject(new Error("Upload stopped."));
    signal.addEventListener("abort", () => xhr.abort(), {once:true});
    xhr.send(file);
  });
}

/** The current sign-in token. Supabase renews it about hourly, so long jobs ask again each time. */
async function freshToken(fallback: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? fallback;
}

// Chrome's wording for a file it lost access to mid-read ("The requested file could not
// be read, typically due to permission problems...") tells the user nothing actionable.
function describeSubmitError(e: any): string {
  if (e?.name === "NotReadableError" || e?.name === "NotFoundError") {
    return "Your browser lost access to the video file while reading it. Make sure it has finished downloading and is saved on this computer (not online-only in OneDrive), then pick it again.";
  }
  return e?.message || "Something went wrong.";
}

// Closes a job whose browser-side half failed, so it doesn't block new jobs until the
// 3-hour stale reaper. Best effort: the reaper is still the backstop if this call fails.
async function abandonJob(jobId: string, authToken: string, error: string): Promise<void> {
  try {
    await fetch(`/api/ai-clips/${jobId}/abandon`, {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ error }),
    });
  } catch {}
}

export async function sendFile(id: string, token: string) {
  const t = transfers.get(id);
  if (!t || t.started) return;
  t.started = Date.now();
  const {file, chunkUploadToken, controller: { signal }} = t;
  const beat = setInterval(async () => {
    try {
      await fetch('/api/ai-clips/'+id+'/heartbeat', {method:"POST", signal,
        headers:{Authorization: "Bearer "+await freshToken(token)}});
    } catch {}
  }, 60000);
  try {
    if (chunkUploadToken) {
      const { extractAudioChunks } = await import("@/lib/aiClips/audioExtractor");
      const { uploadChunkStream } = await import("@/lib/aiClips/chunkedUploader");
      const stream = extractAudioChunks(file, {
        chunkSeconds: chunkSecondsFor(t.minutes * 60),
        onProgress: (sec, total) => { signal.throwIfAborted(); if(total) t.progress = Math.round(100*sec/total); },
      });
      await uploadChunkStream(stream, chunkUploadToken, {signal});
    } else {
      await uploadFileWithProgress(file, t.uploadUrl!, signal, pct => { t.progress = pct; });
    }
    signal.throwIfAborted();
    const res = await fetch('/api/ai-clips/'+(chunkUploadToken ? 'large/' : '')+id+'/start', {
      method:'POST', signal, headers:{Authorization:'Bearer '+await freshToken(token)},
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || "Could not start your video.");
    t.sent = true;
    if (!chunkUploadToken) transfers.delete(id);
  } catch (e) {
    if (!signal.aborted) {
      t.error = describeSubmitError(e);
      await abandonJob(id, await freshToken(token), t.error);
    }
  } finally { clearInterval(beat); }
}
