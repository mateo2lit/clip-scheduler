import { apiRoute } from "@/lib/apiV1/handler";
import { getUpload } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await getUpload(actor, params.id) }));
