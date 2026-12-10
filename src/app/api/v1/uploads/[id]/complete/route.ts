import { apiRoute } from "@/lib/apiV1/handler";
import { completeUpload } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Range reads and the MP4 probe (10 s timeout) can outlast a short default function limit.
export const maxDuration = 60;

export const POST = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await completeUpload(actor, params.id) }));
