// Website (session) endpoint: approve a post group. Schedules the signed-in user's pending posts in
// it with the choices made on the approval page, if nothing changed since the page loaded.
import { sessionRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { ApproveBody } from "@/lib/apiV1/schemas";
import { approveGroup } from "@/lib/services/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = sessionRoute<{ groupId: string }>(async ({ req, web, params }) => ({
  data: await approveGroup(web, params.groupId, await parseJson(req, ApproveBody)),
}));
