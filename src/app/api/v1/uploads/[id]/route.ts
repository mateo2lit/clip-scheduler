import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { getUpload } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await getUpload(actor, params.id) }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET"]);
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
