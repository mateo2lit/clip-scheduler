// Website (session) endpoint: the approval page's view of a post group. API keys are refused by
// getTeamContext. The response holds a short-lived signed video URL, so it is never cached.
import { sessionRoute } from "@/lib/apiV1/handler";
import { getApprovalView } from "@/lib/services/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = sessionRoute<{ groupId: string }>(async ({ web, params }) => ({
  data: await getApprovalView(web, params.groupId),
  headers: { "Cache-Control": "no-store" },
}));
