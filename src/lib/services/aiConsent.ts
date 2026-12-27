// The record that a person agreed to let an AI app or an API key use their account (the text and its
// version are in src/lib/aiConsent.ts). One audit row, which the nightly cleanup never prunes:
// platforms can ask for proof of it. Unlike other audit rows it must be written: the caller undoes
// the connection when this throws.
import { AI_CONSENT_VERSION } from "@/lib/aiConsent";
import type { WebActor } from "@/lib/auth/actor";
import { auditEntryFor, writeAudit } from "./audit";

/** `target`: the key's id, or (for a connected app) the connection's id. `appName` null = an API key. */
export async function recordAiConsent(web: WebActor, target: { type: "api_key" | "oauth_connection"; id: string }, appName: string | null = null): Promise<void> {
  await writeAudit(auditEntryFor(web, "ai_consent", "ok", target, `text version ${AI_CONSENT_VERSION}${appName ? `, ${appName}` : ""}`));
}
