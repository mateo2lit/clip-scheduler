// The box's Approve button. The rules, all checked on the server at that moment, are in
// services/chatApprovals.ts. "visibility: app" and "requiresUserInteraction" are requests to the chat
// app; what this server relies on is the ticket and the person's own switch.
import { z } from "zod";
import { requireMode } from "@/lib/auth/actor";
import { approveInChat, type ChatRefusal } from "@/lib/services/chatApprovals";
import { boxState } from "@/lib/services/postBox";
import { defineTool } from "../types";
import { count } from "../views";
import { BoxId, BoxStateSchema, FOR_THE_BOX, boxMeta, privateMeta } from "./postBox";

/** For the assistant too, so no account name and nothing about the switch. */
const REFUSED: Record<ChatRefusal, string> = {
  not_allowed: "Approving in the chat is not available for this connection.",
  ticket: "This box can't approve any more.",
  changed: "The posts are not the ones the person was shown.",
  refused: "Clip Dash could not approve these posts here.",
};

export const boxApproveTool = defineTool({
  name: "box_approve",
  title: "Approve the posts in the box",
  description:
    "Used by the Clip Dash box on screen when the person presses Approve there: approves the posts they were just shown, so that they go out publicly at their times. It needs a one-use ticket that only the box has. An assistant has no such ticket: approving is the person's own act.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  write: true,
  input: z.strictObject({ box_id: BoxId, ticket: z.string().min(1).max(100), content_version: z.string().regex(/^[0-9a-f]{32}$/) }),
  output: z.object({
    approved: z.number(),
    reason: z.enum(["not_allowed", "ticket", "changed", "refused"]).nullable(),
    // Whether the email with the way to stop them was sent.
    emailed: z.boolean(),
    box: BoxStateSchema,
  }),
  errors: ["rate_limit_unavailable", "forbidden_mode", "rate_limited"],
  meta: { ...FOR_THE_BOX, "anthropic/requiresUserInteraction": true },
  run: async (actor, { box_id, ticket, content_version }) => {
    requireMode(actor, "approve posts");
    const r = await approveInChat(actor, box_id, ticket, content_version);
    const box = await boxState(actor, box_id);
    if (r.ok) {
      return { data: { approved: r.approved, reason: null, emailed: r.emailed, box }, text: `${count(r.approved, "post")} approved in the chat. The person can still stop what has not gone out at ${r.stop_url}.` };
    }
    // The website's own words can name an account.
    const detail = r.detail === null ? {} : await privateMeta(actor, async () => ({ detail: r.detail }));
    return {
      data: { approved: 0, reason: r.reason, emailed: false, box },
      text: `Nothing was approved. ${REFUSED[r.reason]}${box.approval_url ? ` The person can approve at ${box.approval_url}.` : ""}`,
      ...boxMeta(detail),
    };
  },
});
