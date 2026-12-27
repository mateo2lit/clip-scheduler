// Website (session) endpoint: reject a post group. Deletes the signed-in user's pending posts in it,
// or only those listed in an optional {"post_ids": [...]} body.
import { sessionRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { RejectBody } from "@/lib/apiV1/schemas";
import { rejectGroup } from "@/lib/services/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = sessionRoute<{ groupId: string }>(async ({ req, web, params }) => ({
  data: await rejectGroup(web, params.groupId, await parseJson(req, RejectBody, { emptyAs: {} })),
}));
