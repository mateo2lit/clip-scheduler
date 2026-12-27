// The permission page: an AI app asks to use someone's Clip Dash account. It exists only while
// OAUTH_SIGN_IN is on; the middleware asks for a sign-in first and comes back here.
import { notFound } from "next/navigation";
import { signInEnabled } from "@/lib/oauth/config";
import { ConsentClient } from "./ConsentClient";

export const dynamic = "force-dynamic";

export default function ConsentPage({ searchParams }: { searchParams: { r?: string | string[] } }) {
  if (!signInEnabled()) notFound();
  return <ConsentClient requestId={typeof searchParams.r === "string" ? searchParams.r : ""} />;
}
