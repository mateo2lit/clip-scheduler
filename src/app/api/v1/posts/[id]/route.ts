import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { UpdatePostBody } from "@/lib/apiV1/schemas";
import { cancelPost, getPost, updatePost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await getPost(actor, params.id) }));

// caption (or its other name, description), title and scheduled_for only. A text change on a
// scheduled post sends it back for approval unless it could skip approval; any text change on a
// pending post restarts its 7-day approval window. A time change keeps the status (not on TikTok, YouTube, LinkedIn and Pinterest).
export const PATCH = apiRoute<{ id: string }>({ write: true }, async ({ req, actor, params }) => ({
  data: await updatePost(actor, params.id, await parseJson(req, UpdatePostBody)),
}));

export const DELETE = apiRoute<{ id: string }>({ write: true }, async ({ actor, params }) => ({ data: await cancelPost(actor, params.id) }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET", "PATCH", "DELETE"]);
export const POST = notAllowed;
export const PUT = notAllowed;
