import { createHmac, timingSafeEqual } from "crypto";

/** True when Meta signed `rawBody` with one of our apps' secrets (header `X-Hub-Signature-256: sha256=<hex>`). */
export function isSignedByMeta(rawBody: string, header: string | null, secrets: (string | undefined)[]): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1];
  if (!given) return false;
  return secrets.some((secret) =>
    !!secret && timingSafeEqual(Buffer.from(given, "hex"), createHmac("sha256", secret).update(rawBody).digest()));
}
