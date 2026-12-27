import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { listAccounts } from "@/lib/services/accounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute({}, async ({ actor }) => ({ data: { accounts: await listAccounts(actor) } }));

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET"]);
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
