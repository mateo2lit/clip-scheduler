import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { retryPost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>({ write: true }, async ({ actor, params }) => ({ data: await retryPost(actor, params.id) }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["POST"]);
export const GET = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
