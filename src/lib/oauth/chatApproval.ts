// "Let me approve in the chat", per connection: off unless the person switches it on, on clipdash.org.
// Offered only where the app's token stays on Anthropic's or OpenAI's side (every return address the app
// registered is on claude.ai, claude.com or chatgpt.com). An app on the person's own computer never gets
// it: there an AI with a terminal could read the token and approve by itself. API keys never do either.
//
// The switch is not on any page yet; the box in the chat will add it. Its tickets are in the table
// oauth_chat_tickets and are used up by oauth_chat_ticket_claim, which checks the switch again.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { Actor } from "@/lib/auth/actor";
import { signInEnabled } from "./config";
import { CONNECTION_COLUMNS, type ConnectionRow } from "./connections";
import { dbFailure } from "./db";
import { mayOfferChatApproval } from "./knownApps";

type AppOf = Pick<ConnectionRow, "client_id" | "redirect_host">;

/** Whether this connection's app is one that may be offered the switch at all. */
export async function chatApprovalPossible(c: AppOf): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("oauth_clients")
    .select("redirect_uris, blocked_at")
    .eq("client_id", c.client_id)
    .maybeSingle<{ redirect_uris: string[]; blocked_at: string | null }>();
  if (error) throw dbFailure("oauth client lookup", error);
  return !!data && !data.blocked_at && mayOfferChatApproval(c.redirect_host, data.redirect_uris);
}

/**
 * The server's check before anything is approved from a chat: a connected app (never an API key) that
 * may write, whose person switched this on, and whose app still qualifies. Read fresh from the database.
 */
export async function chatApprovalAllowed(actor: Actor): Promise<boolean> {
  if (!signInEnabled() || actor.kind !== "oauth" || !actor.connectionId || actor.mode === "read") return false;
  const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", actor.connectionId).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("connection lookup", error);
  if (!data || data.revoked_at || data.mode === "read" || !(Date.parse(data.expires_at) > Date.now())) return false;
  if (data.user_id !== actor.userId || data.team_id !== actor.teamId || data.allow_chat_approval !== true) return false;
  return chatApprovalPossible(data);
}
