import { NextResponse } from "next/server";
import { isSignedByMeta } from "@/lib/metaSignature";

export const runtime = "nodejs";

const VERIFY_TOKEN = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN;

/**
 * GET — Meta webhook verification (hub.challenge handshake)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return new Response(challenge || "", { status: 200 });
  }

  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

/**
 * POST: webhook events from Instagram. Nothing uses them yet, so a signed one is only acknowledged.
 * Bodies can hold people's names and comments, so they are never logged.
 */
export async function POST(req: Request) {
  const body = await req.text();
  if (!isSignedByMeta(body, req.headers.get("x-hub-signature-256"), [process.env.FACEBOOK_APP_SECRET, process.env.INSTAGRAM_APP_SECRET])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
