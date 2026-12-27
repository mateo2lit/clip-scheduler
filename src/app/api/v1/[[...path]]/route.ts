// Any /api/v1 path without its own route: a JSON not_found in the v1 envelope (not Next's HTML 404).
import { publicRoute } from "@/lib/apiV1/handler";
import { apiError } from "@/lib/apiV1/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = async ({ req }: { req: Request }): Promise<never> => {
  throw apiError("not_found", { method: req.method, path: new URL(req.url).pathname });
};

export const GET = publicRoute<{ path?: string[] }>(notFound);
export const POST = publicRoute<{ path?: string[] }>(notFound);
export const PATCH = publicRoute<{ path?: string[] }>(notFound);
export const PUT = publicRoute<{ path?: string[] }>(notFound);
export const DELETE = publicRoute<{ path?: string[] }>(notFound);
