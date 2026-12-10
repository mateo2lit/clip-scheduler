// Response shapes for /api/v1. Only the shared page type so far; the zod response schemas come later.

/** A list page: `{ <key>: T[], next_cursor }`. Pass next_cursor back to get the next page; null = last page. */
export type Page<T, K extends string> = { [P in K]: T[] } & { next_cursor: string | null };
