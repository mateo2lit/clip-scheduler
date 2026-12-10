// Idempotency-Key support for creating posts. One row per (team, actor, key) holds the hash of
// the request body and, once the request has succeeded, its result for 24 hours. Only successes
// are stored: a failed run deletes its row so a retry with the same key runs again.
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError } from "@/lib/apiV1/errors";
import { validationError } from "@/lib/apiV1/parse";
import { stableStringify } from "@/lib/apiV1/stableJson";

export const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;
/** A row still unfinished after this long belongs to a run that was killed (Vercel stops functions at 300 s). */
export const IDEMPOTENCY_ABANDONED_MS = 10 * 60_000;
const MAX_KEY_LENGTH = 255;

export type IdempotencyScope = { teamId: string; actorId: string }; // actorId = actorKey(actor)

/** SHA-256 hex of the body with its object keys sorted, so key order does not matter. */
export function requestHash(body: unknown): string {
  return createHash("sha256").update(stableStringify(body)).digest("hex");
}

function dbFailure(what: string, error: { code?: string; message?: string }): Error {
  return new Error(`${what} failed: ${error.code ?? ""} ${error.message ?? ""}`.trim());
}

export async function withIdempotency<T>(
  scope: IdempotencyScope,
  key: string | null | undefined,
  requestBody: unknown,
  run: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  if (key === null || key === undefined) return { result: await run(), replayed: false };
  if (key.length < 1 || key.length > MAX_KEY_LENGTH) {
    throw validationError("Idempotency-Key", `must be 1 to ${MAX_KEY_LENGTH} characters`);
  }

  const hash = requestHash(requestBody);
  const table = () => supabaseAdmin.from("api_idempotency");
  const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS).toISOString();

  // A key older than 24 hours starts fresh.
  const expired = await table().delete()
    .eq("team_id", scope.teamId).eq("actor_id", scope.actorId).eq("key", key).lt("created_at", cutoff);
  if (expired.error) throw dbFailure("idempotency cleanup", expired.error);

  let rowId: string | null = null;
  for (let attempt = 0; rowId === null; attempt++) {
    const inserted = await table()
      .insert({ team_id: scope.teamId, actor_id: scope.actorId, key, request_hash: hash })
      .select("id")
      .single();
    if (!inserted.error) {
      rowId = (inserted.data as { id: string }).id;
      break;
    }
    if (inserted.error.code !== "23505") throw dbFailure("idempotency insert", inserted.error);

    const existing = await table().select("id, request_hash, status_code, response, created_at")
      .eq("team_id", scope.teamId).eq("actor_id", scope.actorId).eq("key", key).maybeSingle();
    if (existing.error) throw dbFailure("idempotency lookup", existing.error);
    const row = existing.data as
      | { id: string; request_hash: string; status_code: number | null; response: unknown; created_at: string }
      | null;
    // No row: the first request just failed and freed the key; a retry in a moment runs it again.
    if (!row) throw apiError("idempotency_in_progress");
    if (row.status_code === null) {
      const abandonedBefore = Date.now() - IDEMPOTENCY_ABANDONED_MS;
      if (attempt > 0 || !(Date.parse(row.created_at) < abandonedBefore)) {
        if (row.request_hash !== hash) throw apiError("idempotency_conflict");
        throw apiError("idempotency_in_progress");
      }
      // The run that owned this row was killed and never finished: free the key (only if it is
      // still that unfinished row) and try again as a fresh request.
      const freed = await table().delete().eq("id", row.id).is("status_code", null)
        .lt("created_at", new Date(abandonedBefore).toISOString());
      if (freed.error) throw dbFailure("idempotency abandoned cleanup", freed.error);
      continue;
    }
    if (row.request_hash !== hash) throw apiError("idempotency_conflict");
    return { result: row.response as T, replayed: true };
  }

  let result: T;
  try {
    result = await run();
  } catch (e) {
    const freed = await table().delete().eq("id", rowId);
    if (freed.error) console.error("idempotency: free_after_run_failed", freed.error.code ?? "");
    throw e;
  }

  // The work is done, so failing to store the result must not turn it into an error for the caller.
  // Try twice; then free the key instead of leaving it "in progress"; a retry then meets duplicate_post.
  for (let attempt = 0; attempt < 2; attempt++) {
    const stored = await table().update({ status_code: 201, response: result }).eq("id", rowId);
    if (!stored.error) return { result, replayed: false };
    console.error("idempotency: store_failed", stored.error.code ?? "");
  }
  const freed = await table().delete().eq("id", rowId);
  if (freed.error) console.error("idempotency: free_after_store_failed", freed.error.code ?? "");
  return { result, replayed: false };
}
