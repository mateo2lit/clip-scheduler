// Who may be sent what the platforms do not let an AI company have: Pinterest board names and the real
// names on Pinterest and LinkedIn accounts (3-PLATFORM-RULES C6; apiV1/accountNames.ts).
//
// The box gets them only in a result's _meta, from tools that only the box is meant to call. That
// "only" is a promise of the chat app, which this server cannot check:
// - An API key sits in a file on the person's computer. An assistant with a terminal can read it, call
//   the same tool itself and see everything. Claude Code also writes _meta to its transcript there.
// - An app that signed in from the person's own computer (Claude Code, Codex, Cursor) is no different.
// So they are sent only when the connection lives entirely on the chat company's side (claude.ai,
// chatgpt.com). For everyone else the box shows the neutral name and leaves the board to the approval page.
//
// Signing in is built separately (src/lib/oauth). When it is merged, this becomes, for an oauth actor,
// chatApprovalPossible(connection) in src/lib/oauth/chatApproval.ts, which makes exactly that check. Until
// then the answer is no.
import type { Actor } from "@/lib/auth/actor";

export async function mayShowPrivateData(_actor: Actor): Promise<boolean> {
  return false;
}
