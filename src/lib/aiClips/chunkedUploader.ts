import type { ExtractedChunk } from "@/lib/aiClips/audioExtractor";
import type { ChunkUploadToken } from "@/types/aiClipsLarge";
import { postTransfer, retryTransfer } from "@/lib/aiClips/transferHttp";

export type UploadOptions = {
  signal?: AbortSignal;
  endpoint?: string;
  maxAttempts?: number;
  onChunkUploaded?: (index: number, total: number | null, endSec: number) => void;
};

export async function uploadChunkStream(
  chunks: AsyncIterable<ExtractedChunk>,
  token: ChunkUploadToken,
  opts: UploadOptions = {}
): Promise<{ chunksUploaded: number }> {
  const endpoint = opts.endpoint ?? "/api/ai-clips/audio-chunk";
  let count = 0;
  for await (const chunk of chunks) {
    const fd = new FormData();
    fd.append("token", token);
    fd.append("index", String(chunk.index));
    fd.append("startSec", String(chunk.startSec));
    fd.append("endSec", String(chunk.endSec));
    fd.append("chunk", chunk.blob, "chunk_" + chunk.index + (chunk.blob.type === "audio/aac" ? ".aac" : ".opus"));
    // Each index is an upsert, so a lost response can safely be retried.
    await retryTransfer(() => postTransfer(endpoint, fd, opts.signal), opts.signal, opts.maxAttempts);
    count++;
    opts.onChunkUploaded?.(chunk.index, null, chunk.endSec);
  }
  return { chunksUploaded: count };
}
