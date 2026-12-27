import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSessionUser } from "@/lib/teamAuth";
import { deleteAccount } from "@/lib/accountDeletion";
import { createDeletionReceipt } from "@/lib/deletionReceipt";

export const runtime = "nodejs";

// Removing a large account's files takes a while.
export const maxDuration = 300;

/**
 * DELETE /api/account/delete
 *
 * Cancels the user's subscriptions, then deletes everything of theirs: posts, uploads and
 * their files, connected accounts, the teams they own, their memberships and their login.
 * Says `ok: true` only when all of it is gone (see src/lib/accountDeletion.ts).
 */
export async function DELETE(req: Request) {
  try {
    const session = await getSessionUser(req);
    if (!session.ok) return session.error;

    const result = await deleteAccount(session.user.id);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true, message: "Account and all data deleted" });
  } catch (e: any) {
    console.error("[Account Delete] Error:", e?.message);
    return NextResponse.json(
      { ok: false, error: "Something went wrong and your account may not be fully deleted. Please try again, or contact support." },
      { status: 500 }
    );
  }
}

function base64UrlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** True when `sig` is the HMAC-SHA256 of `payload` under `secret` (Meta's signed_request scheme). */
function signatureMatches(sig: string, payload: string, secret: string | undefined): boolean {
  if (!secret) return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = base64UrlDecode(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * POST handler — Meta's data deletion callback.
 *
 * When someone removes Clip Dash in their Facebook or Instagram settings and asks for
 * their data to be deleted, Meta POSTs a form field `signed_request` here. We verify it
 * was signed with our Facebook or Instagram app secret, delete that person's connections
 * from that app, and reply with a status URL and confirmation code as Meta requires. The status
 * page says whether something was deleted or no matching connection was found.
 */
export async function POST(req: Request) {
  try {
    // Meta sends application/x-www-form-urlencoded; accept JSON too for manual testing.
    const raw = await req.text();
    let signedRequest: string | null = new URLSearchParams(raw).get("signed_request");
    if (!signedRequest) {
      try {
        signedRequest = JSON.parse(raw)?.signed_request ?? null;
      } catch {
        // Not JSON either
      }
    }
    if (!signedRequest) {
      return NextResponse.json({ ok: false, error: "Missing signed_request" }, { status: 400 });
    }

    const [sig, encodedPayload] = signedRequest.split(".");
    if (!sig || !encodedPayload) {
      return NextResponse.json({ ok: false, error: "Invalid signed_request format" }, { status: 400 });
    }

    const fromFacebook = signatureMatches(sig, encodedPayload, process.env.FACEBOOK_APP_SECRET);
    const fromInstagram = signatureMatches(sig, encodedPayload, process.env.INSTAGRAM_APP_SECRET);
    if (!fromFacebook && !fromInstagram) {
      return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 403 });
    }

    let payload: any;
    try {
      payload = JSON.parse(base64UrlDecode(encodedPayload).toString("utf8"));
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid signed_request payload" }, { status: 400 });
    }
    if (payload?.algorithm && String(payload.algorithm).toUpperCase() !== "HMAC-SHA256") {
      return NextResponse.json({ ok: false, error: "Unsupported algorithm" }, { status: 400 });
    }

    const metaUserId = String(payload?.user_id ?? "");
    if (!/^\d+$/.test(metaUserId)) {
      return NextResponse.json({ ok: false, error: "No user_id in signed request" }, { status: 400 });
    }

    // Delete only the connections that came from the app that signed the request.
    // Instagram rows made before meta_user_id existed are matched by their Instagram ID.
    const results: { data: unknown[] | null; error: { message?: string } | null }[] = [];
    if (fromFacebook) {
      results.push(await supabaseAdmin.from("platform_accounts").delete()
        .eq("provider", "facebook").eq("meta_user_id", metaUserId).select("id"));
    }
    if (fromInstagram) {
      results.push(await supabaseAdmin.from("platform_accounts").delete()
        .eq("provider", "instagram").eq("meta_user_id", metaUserId).select("id"));
      results.push(await supabaseAdmin.from("platform_accounts").delete()
        .eq("provider", "instagram").eq("ig_user_id", metaUserId).select("id"));
    }
    // A code says the request was handled, so a failed delete doesn't get one.
    const failed = results.find((r) => r.error);
    if (failed) throw new Error(failed.error?.message ?? "database error");

    const siteUrl =
      process.env.SITE_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      "https://clipdash.org";

    // Return the required response format for Meta
    const deleted = results.some((r) => (r.data ?? []).length > 0);
    const confirmationCode = createDeletionReceipt({ app: fromFacebook ? "facebook" : "instagram", deleted, at: new Date() });
    // Connections made before meta_user_id existed can't be matched, so someone may have to look.
    if (!deleted) console.warn("[Meta data deletion] No connection matched. Code:", confirmationCode);

    return NextResponse.json({
      url: `${siteUrl}/data-deletion/${confirmationCode}`,
      confirmation_code: confirmationCode,
    });
  } catch (e: any) {
    console.error("[Meta data deletion] Error:", e?.message);
    return NextResponse.json({ ok: false, error: "Server error" }, { status: 500 });
  }
}
