import { NextResponse } from "next/server";
import { avatarHeaders, fetchAvatar } from "@/lib/avatarImage";

export const runtime = "nodejs";

// Serves the profile picture of a connected account from our own address, because some platform
// CDNs refuse to be embedded. What it may fetch and return is decided in lib/avatarImage.
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("url");
  if (!raw) return new NextResponse("Missing url param", { status: 400 });
  if (!URL.canParse(raw)) return new NextResponse("Invalid url", { status: 400 });

  const image = await fetchAvatar(raw);
  if (!image.ok) return new NextResponse(image.reason, { status: image.status });

  return new NextResponse(image.body, {
    status: 200,
    headers: avatarHeaders(image.contentType, "public, max-age=86400, stale-while-revalidate=604800"),
  });
}
