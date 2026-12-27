// Website (session) endpoint: reject a post group. Deletes the signed-in user's pending posts in it.
import { sessionRoute } from "@/lib/apiV1/handler";
import { rejectGroup } from "@/lib/services/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = sessionRoute<{ groupId: string }>(async ({ web, params }) => ({ data: await rejectGroup(web, params.groupId) }));
