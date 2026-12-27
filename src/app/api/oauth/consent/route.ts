// The permission page's data (GET ?r=<id>) and the person's answer (POST). See src/lib/oauth/consent.ts.
import { answerConsent, consentView } from "@/lib/oauth/consent";
import { pageRoute } from "@/lib/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = pageRoute(({ req, web }) => consentView(req, web));
export const POST = pageRoute(({ req, web, body }) => answerConsent(req, web, body));
