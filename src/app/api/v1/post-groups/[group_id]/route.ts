import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { getPostGroup } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ group_id: string }>({}, async ({ actor, params }) => ({ data: await getPostGroup(actor, params.group_id) }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET"]);
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
