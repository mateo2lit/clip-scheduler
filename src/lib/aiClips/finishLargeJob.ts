// src/lib/aiClips/finishLargeJob.ts
// Last step of a large-file AI Clips job, run in the browser that holds the video:
// cut every detected moment, upload each clip, and attach them to the job so the
// project shows the same clip grid as a small-file job.

import { encodeClip } from "@/lib/aiClips/clipEncoder";

/** `fraction` (0-1) is how much of the current clip's upload has been sent. */
export type FinishProgress = { phase: "cutting" | "uploading" | "saving"; clip: number; total: number; fraction?: number };

function putWithProgress(url: string, blob: Blob, signal: AbortSignal, onFraction: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onFraction(e.loaded / e.total); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("network error"));
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", "video/mp4");
    xhr.onabort = () => reject(new Error("Stopped"));
    signal.throwIfAborted();
    signal.addEventListener("abort", () => xhr.abort(), { once:true });
    xhr.send(blob);
  });
}

type LargeJob = {
  id: string;
  result_moments_json?: { start_sec: number; end_sec: number; upload_id?: string }[] | null;
};

export async function finishLargeJob(
  file: Blob,
  job: LargeJob,
  /** Asked for before each request: cutting and uploading can outlast one sign-in token. */
  getToken: () => Promise<string>,
  onProgress: (p: FinishProgress) => void,
  refresh: () => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  const moments = job.result_moments_json ?? [];
  if (!moments.length) throw new Error("No moments were found in this video.");

  let missing = 0;
  for (let i = 0; i < moments.length; i++) {
    if (moments[i].upload_id) continue;
    let checkpoint: {index:number; upload_id:string; start_sec:number; end_sec:number} | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        if (!checkpoint) {
          const m = moments[i];
          onProgress({ phase: "cutting", clip: i + 1, total: moments.length });
          const { blob, startSec, endSec } = await encodeClip(file, { startSec: Math.max(0,m.start_sec-4), endSec: m.end_sec+4 });

          onProgress({ phase: "uploading", clip: i + 1, total: moments.length, fraction: 0 });
          // Clips keep the source quality (~100 MB for 45 s of 1080p60), so on a slow
          // connection this is the long part: upload through a signed URL to report progress.
          const urlRes = await fetch(`/api/ai-clips/${job.id}/clip-upload-url`, {
            method: "POST",
            headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
            body: JSON.stringify({ index: i }),
          });
          const signed = await urlRes.json().catch(() => null);
          if (!urlRes.ok || !signed?.ok) throw new Error(`Uploading clip ${i + 1} failed: ${signed?.error || "no upload URL"}`);
          const objectKey: string = signed.path;
          await putWithProgress(signed.uploadUrl, blob, signal, (fraction) =>
            onProgress({ phase: "uploading", clip: i + 1, total: moments.length, fraction }),
          ).catch((e) => { throw new Error(`Uploading clip ${i + 1} failed: ${e.message}`); });

          const res = await fetch("/api/uploads/create", {
            method: "POST",
            headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
            body: JSON.stringify({ bucket: "clips", file_path: objectKey, file_size: blob.size }),
          });
          const out = await res.json().catch(() => null);
          if (!res.ok || !out?.ok) throw new Error(out?.error || `Saving clip ${i + 1} failed.`);
          checkpoint = { index:i, upload_id:out.id, start_sec:startSec, end_sec:endSec };
        }
        const saved = await fetch("/api/ai-clips/"+job.id+"/clips", {
          method:"POST", signal, headers:{Authorization:"Bearer "+await getToken(),"Content-Type":"application/json"},
          body:JSON.stringify({clip: checkpoint}),
        });
        if (!saved.ok) throw new Error("Clip not saved");
        await refresh();
        break;
      } catch {
        signal.throwIfAborted();
        if (attempt === 2) missing++;
        else await new Promise(r=>setTimeout(r, 500*(attempt+1)));
      }
    }
  }
  if (missing) throw new Error("Some clips could not be saved. Pick the video again to retry only missing clips.");
}
