import { NextResponse } from "next/server";

export const runtime = "nodejs";
// Built once per deploy, as before Next 15 stopped doing that by default.
export const dynamic = "force-static";

export async function GET() {
  return NextResponse.json({ ok: true, message: "pong" });
}
