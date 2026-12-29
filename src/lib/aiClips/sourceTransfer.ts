import { supabase } from "@/app/login/supabaseClient";
import { chunkSecondsFor, type AudioCheckpoint } from "@/lib/aiClips/chunkPlan";
import type { ChunkUploadToken } from "@/types/aiClipsLarge";

import { checkSource, forgetSource, hasSource, rememberSource } from "@/lib/aiClips/sourceIdentity";
import { postTransfer, putFile, TransferError } from "@/lib/aiClips/transferHttp";

type Transfer = {
  checkpoint?: AudioCheckpoint;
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
  forgetSource(id);
}
export function transferFor(id: string) { return transfers.get(id); }

export function canResumeFile(id: string) {
  return hasSource(id) && (!transfers.has(id) || !!transfers.get(id)?.error);
}

export async function resumeFile(id: string, file: File, token: string) {
  if (!canResumeFile(id)) throw new Error("This upload can't be resumed in this tab. Refresh the project.");
  await checkSource(id, file);
  const result = await postTransfer("/api/ai-clips/large/" + id + "/resume", {}, undefined, token);
  if (!canResumeFile(id)) return; // cancelled or already restarted during the request
  transfers.get(id)?.controller.abort();
  transfers.set(id, {
    file, minutes: result.minutes, chunkUploadToken: result.chunkUploadToken,
    controller: new AbortController(), checkpoint: result.checkpoint,
    progress: audioPercent(result.checkpoint.endSec, result.minutes),
  });
  void sendFile(id, token);
}

// Show only acknowledged audio. Reserve the last percent for dispatch.
function audioPercent(endSec: number, minutes: number) {
  return minutes > 0 ? Math.min(99, Math.floor(100 * endSec / (60 * minutes))) : 0;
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
    let chunksTotal: number | undefined;
    if (chunkUploadToken) {
      if (!t.checkpoint) await rememberSource(id, file);
      if (signal.aborted) { forgetSource(id); return; }
      const { extractAudioChunks } = await import("@/lib/aiClips/audioExtractor");
      const { uploadChunkStream } = await import("@/lib/aiClips/chunkedUploader");
      const stream = extractAudioChunks(file, {
        signal, checkpoint: t.checkpoint, chunkSeconds: chunkSecondsFor(t.minutes * 60),
      });
      const result = await uploadChunkStream(stream, chunkUploadToken, {
        signal, onChunkUploaded: (_, __, endSec) => { t.progress = audioPercent(endSec, t.minutes); },
      });
      chunksTotal = (t.checkpoint?.count ?? 0) + result.chunksUploaded;
    } else {
      await putFile(t.uploadUrl!, file, signal, fraction => { t.progress = Math.min(99, Math.round(fraction * 100)); });
    }
    signal.throwIfAborted();
    await postTransfer("/api/ai-clips/" + (chunkUploadToken ? "large/" : "") + id + "/start",
      { chunksTotal }, signal, await freshToken(token));
    t.sent = true;
    t.progress = 100;
    if (!chunkUploadToken) transfers.delete(id);
  } catch (e) {
    if (!signal.aborted) {
      t.error = describeSubmitError(e);
      // Preserve a recoverable audio upload until the stale-job cutoff. A failed
      // or cancelled project is still closed immediately by its owning route.
      if (chunkUploadToken && hasSource(id) && (e instanceof TransferError ||
          (e instanceof Error && ["NotReadableError", "NotFoundError"].includes(e.name)))) return;
      await abandonJob(id, await freshToken(token).catch(() => token), t.error);
    }
  } finally { clearInterval(beat); }
}
