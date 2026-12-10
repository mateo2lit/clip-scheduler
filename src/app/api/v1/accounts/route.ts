import { apiRoute } from "@/lib/apiV1/handler";
import { listAccounts } from "@/lib/services/accounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute({}, async ({ actor }) => ({ data: { accounts: await listAccounts(actor) } }));
