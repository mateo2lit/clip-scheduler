// The id of one box in a chat. It is also the id of the post group the box makes, so the database
// itself answers "did this box already make its posts?", for as long as they exist, whatever the chat
// app remembers. It is a version 7 uuid: the time it was made is part of it, so a box from an old
// chat is recognised without storing anything.
import { randomBytes } from "node:crypto";

/** How long after it opened a box may make its posts: as long as its idempotency key is kept. */
export const BOX_OPEN_MS = 24 * 3_600_000;

const V7 = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function newBoxId(nowMs: number = Date.now()): string {
  const hex = nowMs.toString(16).padStart(12, "0") + randomBytes(10).toString("hex");
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Whether this can still be a box that may make posts: one of our ids, made in the last 24 hours. */
export function boxIsOpen(boxId: string, nowMs: number = Date.now()): boolean {
  const m = V7.exec(boxId);
  if (!m) return false;
  const madeAt = parseInt(m[1] + m[2], 16);
  return madeAt <= nowMs + 60_000 && nowMs - madeAt < BOX_OPEN_MS;
}
