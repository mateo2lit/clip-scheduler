import { createHmac, randomBytes, timingSafeEqual } from "crypto";

/**
 * The confirmation code Meta gets for a data deletion request. The status page has to say what
 * happened, and no table stores these requests, so the outcome is in the code itself, signed with
 * the secret of the app that sent the request. Letters and digits only (Meta asks for that), and
 * nothing in it says whose request it was.
 *
 * Layout: outcome (1 deleted, 0 nothing found), app (f or i), time (base 36 seconds, 7), random (8), signature (24).
 */
export type DeletionReceipt = { app: "facebook" | "instagram"; deleted: boolean; at: Date };

const CODE = /^([01])([fi])([0-9a-z]{7})[0-9a-f]{8}([0-9a-f]{24})$/;

const appSecret = (app: DeletionReceipt["app"]) =>
  app === "facebook" ? process.env.FACEBOOK_APP_SECRET : process.env.INSTAGRAM_APP_SECRET;

const sign = (payload: string, secret: string) =>
  createHmac("sha256", secret).update(`deletion-receipt:${payload}`).digest("hex").slice(0, 24);

export function createDeletionReceipt({ app, deleted, at }: DeletionReceipt): string {
  const secret = appSecret(app);
  if (!secret) throw new Error("app secret is not set");
  const time = Math.floor(at.getTime() / 1000).toString(36).padStart(7, "0");
  const payload = `${deleted ? 1 : 0}${app[0]}${time}${randomBytes(4).toString("hex")}`;
  return payload + sign(payload, secret);
}

/** What a code says, or null when we never issued it. */
export function readDeletionReceipt(code: string): DeletionReceipt | null {
  const match = CODE.exec(code);
  if (!match) return null;
  const [, outcome, letter, time, signature] = match;
  const app = letter === "f" ? "facebook" : "instagram";
  const secret = appSecret(app);
  if (!secret || !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(code.slice(0, -24), secret)))) return null;
  return { app, deleted: outcome === "1", at: new Date(parseInt(time, 36) * 1000) };
}
