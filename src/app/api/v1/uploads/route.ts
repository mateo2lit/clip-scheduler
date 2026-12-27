import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { parseJson, parseQuery } from "@/lib/apiV1/parse";
import { CreateUploadBody, ListQuery } from "@/lib/apiV1/schemas";
import { createUploadTicket, listUploads } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute({}, async ({ req, actor }) => ({ data: await listUploads(actor, parseQuery(req, ListQuery)) }));

export const POST = apiRoute({ write: true }, async ({ req, actor }) => ({
  data: await createUploadTicket(actor, await parseJson(req, CreateUploadBody)),
  status: 201,
}));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET", "POST"]);
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
