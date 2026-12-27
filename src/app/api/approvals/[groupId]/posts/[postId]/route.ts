// Website (session) endpoint: the person changes the text or the AI-generated label of one of their
// own pending posts on the approval page. API keys are refused by getTeamContext, and no MCP tool
// reaches it.
import { sessionRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { EditPendingPostBody } from "@/lib/apiV1/schemas";
import { editPendingPost } from "@/lib/services/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = sessionRoute<{ groupId: string; postId: string }>(async ({ req, web, params }) => ({
  data: await editPendingPost(web, params.groupId, params.postId, await parseJson(req, EditPendingPostBody)),
  headers: { "Cache-Control": "no-store" },
}));
