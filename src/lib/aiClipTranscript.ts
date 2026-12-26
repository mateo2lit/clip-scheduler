import { supabaseAdmin } from "@/lib/supabaseAdmin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SPEECH_CHARS = 6000;

/** Stored subtitle words ({ start, end, word }) as plain text, or null when there are none. */
function wordsToText(words: unknown): string | null {
  if (!Array.isArray(words)) return null;
  const text = words
    .map((w) => (typeof w?.word === "string" ? w.word : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, MAX_SPEECH_CHARS) : null;
}

/**
 * The words spoken in a clip made by AI Clips, or null for any other upload. Server only.
 *
 * The upload is either a clip as it was cut (listed in its job's result_upload_ids, with its words
 * at the same position in result_subtitles) or a captioned render of one, whose burn job keeps the
 * words. Every query is limited to the team. Never throws: without speech the caption is written
 * from the rest.
 */
export async function clipSpeech(uploadId: string, teamId: string): Promise<string | null> {
  if (!UUID.test(uploadId) || !teamId) return null;
  try {
    const { data: upload } = await supabaseAdmin
      .from("uploads")
      .select("render_job_id")
      .eq("id", uploadId)
      .eq("team_id", teamId)
      .maybeSingle();
    if (!upload) return null;

    if (upload.render_job_id) {
      const { data: burn } = await supabaseAdmin
        .from("ai_clip_burn_jobs")
        .select("subtitle_data")
        .eq("id", upload.render_job_id)
        .eq("team_id", teamId)
        .maybeSingle();
      return wordsToText(burn?.subtitle_data);
    }

    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("result_upload_ids, result_subtitles")
      .contains("result_upload_ids", [uploadId])
      .eq("team_id", teamId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (job) return wordsToText(job.result_subtitles?.[job.result_upload_ids.indexOf(uploadId)]);

    // Renders from before uploads were reserved up front are only linked from the burn job.
    const { data: olderBurn } = await supabaseAdmin
      .from("ai_clip_burn_jobs")
      .select("subtitle_data")
      .eq("result_upload_id", uploadId)
      .eq("team_id", teamId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return wordsToText(olderBurn?.subtitle_data);
  } catch (e: any) {
    console.warn("[clipSpeech]", e?.message);
    return null;
  }
}

/**
 * The name an upload is stored under, or "". Lets a draft whose title is still the file name be
 * recognised when the page no longer has the file. Never throws.
 */
export async function storedFilename(uploadId: string, teamId: string): Promise<string> {
  if (!UUID.test(uploadId) || !teamId) return "";
  try {
    const { data } = await supabaseAdmin
      .from("uploads")
      .select("file_path")
      .eq("id", uploadId)
      .eq("team_id", teamId)
      .maybeSingle();
    return String(data?.file_path ?? "").split("/").pop() ?? "";
  } catch {
    return "";
  }
}
