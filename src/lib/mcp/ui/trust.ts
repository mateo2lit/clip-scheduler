// Who may be sent what the platforms do not let an AI company have: Pinterest board names and the real
// names on Pinterest and LinkedIn accounts (apiV1/accountNames.ts).
//
// The box gets them only in a result's _meta, from tools that only the box is meant to call. That
// "only" is a promise of the chat app, which this server cannot check:
// - An API key sits in a file on the person's computer. An assistant with a terminal can read it, call
//   the same tool itself and see everything. Claude Code also writes _meta to its transcript there.
// - An app that signed in from the person's own computer (Claude Code, Codex, Cursor) is no different.
// So they are sent only when the connection lives entirely on the chat company's side: every address the
// app registered is on claude.ai, claude.com or chatgpt.com. For everyone else the box shows the neutral
// name and leaves the board to the approval page.
import type { Actor } from "@/lib/auth/actor";
import { livesWithTheApp } from "@/lib/oauth/chatApproval";

export async function mayShowPrivateData(actor: Actor): Promise<boolean> {
  // Asked first: an API key costs no lookup.
  return actor.kind === "oauth" && (await livesWithTheApp(actor));
}
