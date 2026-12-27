// Website (session) endpoints behind /approve/<group>/stop. GET: the signed-in user's posts of the group
// and what became of them. POST: sends the ones that have not gone out back to waiting for approval.
import { sessionRoute } from "@/lib/apiV1/handler";
import { getApprovedView, stopApproved } from "@/lib/services/stopApproved";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = sessionRoute<{ groupId: string }>(async ({ web, params }) => ({ data: await getApprovedView(web, params.groupId) }));
export const POST = sessionRoute<{ groupId: string }>(async ({ web, params }) => ({ data: await stopApproved(web, params.groupId) }));
