// Reuses the last answer from X for a few hours, because X charges for every post and reply read.
// Needs the x_read_cache table (supabase/migrations/20261226000001_x_read_cache.sql). While that
// table is missing, or can't be reached, every call reads X, the same as without a cache.

const TABLE = "x_read_cache";
/** Older copies, of any account, are removed whenever a new one is saved. */
const KEEP_MS = 24 * 60 * 60 * 1000;

export const X_METRICS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const X_COMMENTS_MAX_AGE_MS = 60 * 60 * 1000;


/**
 * The saved answer when it is younger than `maxAgeMs`, otherwise a new one from `load`. Only
 * complete answers are saved: one with an error is shown once and read again next time.
 * `checkedAt` is set when the answer came from the cache.
 */
export async function cachedXRead<T extends { errors: string[] }>(
  db: any,
  accountId: string,
  kind: string,
  maxAgeMs: number,
  load: () => Promise<T>
): Promise<T & { checkedAt?: string }> {
  const saved = await readSaved<T>(db, accountId, kind);
  if (saved && Date.now() - new Date(saved.fetched_at).getTime() < maxAgeMs) {
    return { ...saved.payload, checkedAt: new Date(saved.fetched_at).toISOString() };
  }
  const fresh = await load();
  if (fresh.errors.length === 0) await save(db, accountId, kind, fresh);
  return fresh;
}

async function readSaved<T>(db: any, accountId: string, kind: string): Promise<{ payload: T; fetched_at: string } | null> {
  try {
    const { data, error } = await db
      .from(TABLE)
      .select("payload, fetched_at")
      .eq("platform_account_id", accountId)
      .eq("kind", kind)
      .maybeSingle();
    return error || !data?.payload ? null : data;
  } catch {
    return null;
  }
}

async function save(db: any, accountId: string, kind: string, payload: unknown): Promise<void> {
  try {
    const { error } = await db
      .from(TABLE)
      .upsert(
        { platform_account_id: accountId, kind, payload, fetched_at: new Date().toISOString() },
        { onConflict: "platform_account_id,kind" }
      );
    if (error) return; // no table yet: nothing to clean up either
    await db.from(TABLE).delete().lt("fetched_at", new Date(Date.now() - KEEP_MS).toISOString());
  } catch {
    // The answer from X is already in hand, so a failed save costs nothing but the next read.
  }
}
