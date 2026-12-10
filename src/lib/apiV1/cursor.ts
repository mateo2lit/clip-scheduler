// The one keyset paging helper for every list (audit log, uploads, posts): newest first by
// created_at, ties broken by id (both descending). The cursor carries the last row's created_at
// exactly as the database returned it (microseconds and offset intact; never re-formatted through
// Date) plus its id, so rows sharing a timestamp are neither skipped nor repeated.
import { z } from "zod";
import { ApiError } from "./errors";

export type Cursor = { created_at: string; id: string };

/**
 * The builder calls keysetPage makes. A supabase-js `from(t).select(cols).eq(...)` builder has them;
 * callers pass that builder as is (checking it against this interface structurally makes tsc give
 * up with "excessively deep", so `base` is typed as a thenable and narrowed here).
 */
interface KeysetQuery<R> extends PromiseLike<{ data: R[] | null; error: { message: string } | null }> {
  eq(column: string, value: string): KeysetQuery<R>;
  lt(column: string, value: string): KeysetQuery<R>;
  order(column: string, options: { ascending: boolean }): KeysetQuery<R>;
  limit(count: number): KeysetQuery<R>;
}

const MAX_CURSOR_CHARS = 200;
const MAX_TIMESTAMP_CHARS = 64;

function invalidCursor(field: string): ApiError {
  const message = "is not a valid cursor; pass next_cursor from the previous page unchanged, or leave it out for the first page";
  return new ApiError("validation_failed", { first_issue: `${field}: ${message}`, issues: [{ code: "invalid_cursor", message, path: field }] });
}

export function encodeCursor(row: Cursor): string {
  return Buffer.from(JSON.stringify([row.created_at, row.id]), "utf8").toString("base64url");
}

/** Throws validation_failed (path = `field`) for anything encodeCursor did not produce. */
export function decodeCursor(raw: string, field = "cursor"): Cursor {
  if (typeof raw === "string" && raw.length <= MAX_CURSOR_CHARS && /^[A-Za-z0-9_-]+$/.test(raw)) {
    let value: unknown = null;
    try {
      value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    } catch {
      value = null;
    }
    if (Array.isArray(value) && value.length === 2) {
      const [createdAt, id] = value;
      if (
        typeof createdAt === "string" &&
        createdAt.length <= MAX_TIMESTAMP_CHARS &&
        !Number.isNaN(Date.parse(createdAt)) &&
        typeof id === "string" &&
        z.uuid().safeParse(id).success
      ) {
        return { created_at: createdAt, id };
      }
    }
  }
  throw invalidCursor(field);
}

/**
 * One page of `baseQuery()` — a fresh `supabaseAdmin.from(t).select(cols).eq(...)` builder each call,
 * with no order/limit/range; `cols` must include id and created_at — newest first.
 * With a cursor it runs "same created_at, smaller id" and then, only if the page is not full,
 * "older created_at": two plain queries, no or()/and(). `opts.cursor` is the previous page's
 * next_cursor (null/undefined = first page); `opts.field` names the query parameter in a
 * validation_failed error (default "cursor"). Callers clamp `opts.limit` (≥ 1).
 */
export async function keysetPage<R extends Cursor>(
  baseQuery: () => PromiseLike<unknown>,
  opts: { limit: number; cursor?: string | null; field?: string },
): Promise<{ rows: R[]; next_cursor: string | null }> {
  const base = baseQuery as () => KeysetQuery<R>;
  const want = opts.limit + 1;
  const run = async (q: KeysetQuery<R>): Promise<R[]> => {
    const { data, error } = await q;
    if (error) throw new Error(`page query failed: ${error.message}`);
    return data ?? [];
  };
  const newestFirst = (q: KeysetQuery<R>) => q.order("created_at", { ascending: false }).order("id", { ascending: false });

  let rows: R[];
  if (!opts.cursor) {
    rows = await run(newestFirst(base()).limit(want));
  } else {
    const c = decodeCursor(opts.cursor, opts.field);
    rows = await run(base().eq("created_at", c.created_at).lt("id", c.id).order("id", { ascending: false }).limit(want));
    if (rows.length < want) rows = rows.concat(await run(newestFirst(base().lt("created_at", c.created_at)).limit(want - rows.length)));
  }
  const page = rows.slice(0, opts.limit);
  const last = page[page.length - 1];
  return { rows: page, next_cursor: rows.length > opts.limit && last ? encodeCursor(last) : null };
}
