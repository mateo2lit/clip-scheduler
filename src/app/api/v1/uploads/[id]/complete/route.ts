import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { completeUpload } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Range reads and the MP4 probe (10 s timeout) can outlast a short default function limit.
export const maxDuration = 60;

export const POST = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await completeUpload(actor, params.id) }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["POST"]);
export const GET = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
