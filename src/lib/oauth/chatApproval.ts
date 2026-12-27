// "Let me approve in the chat", per connection: off unless the person switches it on, on clipdash.org.
// Offered only where the app's token stays on Anthropic's or OpenAI's side (every return address the app
// registered is on claude.ai, claude.com or chatgpt.com). An app on the person's own computer never gets
// it: there an AI with a terminal could read the token and approve by itself. API keys never do either.
//
// The switch is in Settings → AI & API → Connected apps. Its tickets are in the table
// oauth_chat_tickets and are used up by oauth_chat_ticket_claim, which checks the switch again
// (services/chatApprovals.ts).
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

/** The actor's own connection as the database has it now, while it is live; null for an API key and while signing in is off. */
async function ownConnection(actor: Actor): Promise<ConnectionRow | null> {
  if (!signInEnabled() || actor.kind !== "oauth" || !actor.connectionId) return null;
  const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", actor.connectionId).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("connection lookup", error);
  if (!data || data.revoked_at || !(Date.parse(data.expires_at) > Date.now())) return null;
  return data.user_id === actor.userId && data.team_id === actor.teamId ? data : null;
}

/** A connection whose token never reaches the person's own computer (claude.ai, claude.com, chatgpt.com). Never an API key. */
export async function livesWithTheApp(actor: Actor): Promise<boolean> {
  const connection = await ownConnection(actor);
  return !!connection && chatApprovalPossible(connection);
}

/**
 * The server's check before anything is approved from a chat: a connected app (never an API key) that
 * may write, whose person switched this on, and whose app still qualifies. Read fresh from the database.
 */
export async function chatApprovalAllowed(actor: Actor): Promise<boolean> {
  if (actor.mode === "read") return false;
  const connection = await ownConnection(actor);
  return !!connection && connection.mode !== "read" && connection.allow_chat_approval === true && chatApprovalPossible(connection);
}
