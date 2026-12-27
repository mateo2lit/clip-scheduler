// The drop page's last call, after the PUT to the signed URL: `Authorization: Drop <token>`.
import { publicRoute } from "@/lib/apiV1/handler";
import { completeDropUpload, dropTokenFrom } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Range reads and the MP4 probe (10 s timeout) can outlast a short default function limit.
export const maxDuration = 60;

export const POST = publicRoute(async ({ req, meta }) => ({ data: await completeDropUpload(dropTokenFrom(req), meta) }));
