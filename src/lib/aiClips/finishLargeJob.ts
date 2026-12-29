import { MomentCutError, openClipSource } from "@/lib/aiClips/clipEncoder";
import { checkSource } from "@/lib/aiClips/sourceIdentity";
import { postTransfer, putFile, retryTransfer, TransferError } from "@/lib/aiClips/transferHttp";

/** fraction (0–1) is how much of the current clip's upload has been sent. */
export type FinishProgress = { phase: "cutting" | "uploading" | "saving"; clip: number; total: number; fraction?: number };

type LargeJob = {
  id: string;
  source_duration_minutes?: number;
  result_moments_json?: { start_sec: number; end_sec: number; upload_id?: string }[] | null;
};

// Keep only the server object reference and timing between a successful PUT
// and the project checkpoint. No signed URL, token, filename or video data.
type Receipt = { path: string; size: number; startSec: number; endSec: number; uploadId?: string };
function readReceipt(key: string): Receipt | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof r?.path === "string" && r.size > 0 && Number.isFinite(r.startSec) && Number.isFinite(r.endSec)) return r;
  } catch {}
  return null;
}
function saveReceipt(key: string, receipt: Receipt | null) {
  try {
    if (receipt) sessionStorage.setItem(key, JSON.stringify(receipt));
    else sessionStorage.removeItem(key);
  } catch {}
}

export async function finishLargeJob(
  file: Blob,
  job: LargeJob,
  /** Cutting and uploading can outlast one sign-in token. */
  getToken: () => Promise<string>,
  onProgress: (p: FinishProgress) => void,
  refresh: () => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  const moments = job.result_moments_json ?? [];
  if (!moments.length) throw new Error("No moments were found in this video.");
  if (moments.every(m => m.upload_id)) return;

  const source = await openClipSource(file, signal);
  await checkSource(job.id, file, source.durationSec, job.source_duration_minutes);
  const post = async (url: string, body: object) => postTransfer(url, body, signal, await getToken());
  const base = "/api/ai-clips/" + job.id;
  const sign = base + "/clip-upload-url";

  const missed:number[]=[];
  for (const [index, moment] of moments.entries()) {
    signal.throwIfAborted();
    const key = "ai-cut:" + job.id + ":" + index;
    if (moment.upload_id) { saveReceipt(key, null); continue; }
    const report = (phase: FinishProgress["phase"], fraction?: number) =>
      onProgress({ phase, clip: index + 1, total: moments.length, fraction });

    let receipt = readReceipt(key);
    let checkExisting = !!receipt;
    if (!receipt) {
      report("cutting");
      let cut;
      try {
        cut = await source.encode({
          startSec: Math.max(0, moment.start_sec - 4), endSec: moment.end_sec + 4,
        });
        if (cut.endSec <= moment.start_sec || cut.startSec >= moment.end_sec) {
          throw new MomentCutError("This moment isn't in the recording.");
        }
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof MomentCutError)) throw error;
        missed.push(index+1);
        continue;
      }
      const { blob, startSec, endSec } = cut;
      // Retry the transfer, not the local cut.
      const path = await retryTransfer(async () => {
        report("uploading", 0);
        const signed = await post(sign, { index });
        await putFile(signed.uploadUrl, blob, signal, fraction => report("uploading", fraction));
        return signed.path;
      }, signal);
      receipt = { path, size: blob.size, startSec, endSec };
      saveReceipt(key, receipt);
    }

    report("saving");
    const pending = receipt;
    try {
      await retryTransfer(async () => {
        if (!pending.uploadId) {
          // A lost /uploads/create response may mean the row already exists.
          if (checkExisting) {
            pending.uploadId = (await post(sign, { index, uploadedPath: pending.path })).existingId;
          }
          if (!pending.uploadId) {
            checkExisting = true;
            const upload = await post("/api/uploads/create", {
              bucket: "clips", file_path: pending.path, file_size: pending.size,
            });
            pending.uploadId = upload.id;
          }
          saveReceipt(key, pending);
        }
        await post(base + "/clips", { clip: {
          index, upload_id: pending.uploadId, start_sec: pending.startSec, end_sec: pending.endSec,
        } });
      }, signal);
    } catch (e) {
      if (e instanceof TransferError && [400, 404].includes(e.status)) saveReceipt(key, null);
      throw e;
    }
    saveReceipt(key, null);
    // A lost display refresh must never re-upload or mark a saved clip as failed.
    await refresh().catch(() => {});
  }
  if (missed.length) {
    const label = missed.length === 1 ? "moment " : "moments ";
    throw new Error("Couldn’t cut "+label+missed.join(", ")+". Pick the original recording to retry. Saved clips will be skipped.");
  }
}
