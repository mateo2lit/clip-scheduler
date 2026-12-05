import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";

// Where a marketing opt-in change can come from through this route. 'signup' is written only
// by /api/auth/after-signup.
const MARKETING_SOURCES = new Set(["onboarding", "settings"]);

/**
 * The marketing columns come from migration 20261204, which is run by hand. select("*") returns
 * them once it has run and simply leaves them out before, so marketing reads as false and the
 * other preferences are untouched.
 */
function withMarketing(row: any) {
  return { ...row, marketing_opt_in: row?.marketing_opt_in === true };
}

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId } = result.ctx;

    // Try to get existing preferences
    let { data, error } = await supabaseAdmin
      .from("notification_preferences")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Create defaults if none exist
    if (!data) {
      const { data: created, error: createErr } = await supabaseAdmin
        .from("notification_preferences")
        .insert({
          user_id: userId,
          team_id: teamId,
          notify_post_success: true,
          notify_post_failed: true,
          notify_reconnect: true,
        })
        .select()
        .single();

      if (createErr) {
        return NextResponse.json({ error: createErr.message }, { status: 500 });
      }

      data = created;
    }

    return NextResponse.json({ ok: true, preferences: withMarketing(data) });
  } catch (err: any) {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId } = result.ctx;
    const body = await req.json();

    const updates: any = { updated_at: new Date().toISOString() };
    if (typeof body.notify_post_success === "boolean") updates.notify_post_success = body.notify_post_success;
    if (typeof body.notify_post_failed === "boolean") updates.notify_post_failed = body.notify_post_failed;
    if (typeof body.notify_reconnect === "boolean") updates.notify_reconnect = body.notify_reconnect;

    // Upsert: update if exists, insert if not
    const { data: existing } = await supabaseAdmin
      .from("notification_preferences")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();

    let data;
    if (existing) {
      const { data: updated, error } = await supabaseAdmin
        .from("notification_preferences")
        .update(updates)
        .eq("user_id", userId)
        .select()
        .single();

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      data = updated;
    } else {
      const { data: created, error } = await supabaseAdmin
        .from("notification_preferences")
        .insert({
          user_id: userId,
          team_id: teamId,
          notify_post_success: body.notify_post_success ?? true,
          notify_post_failed: body.notify_post_failed ?? true,
          notify_reconnect: body.notify_reconnect ?? true,
        })
        .select()
        .single();

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      data = created;
    }

    // Marketing opt-in: a separate write so a missing column (migration not run yet) can only
    // fail this part. The row exists by now. Only a real change is written (neq), so saying yes
    // again keeps the original opt-in time and source.
    if (typeof body.marketing_opt_in === "boolean") {
      const optIn: boolean = body.marketing_opt_in;
      const source = MARKETING_SOURCES.has(body.marketing_opt_in_source)
        ? body.marketing_opt_in_source
        : "settings";
      try {
        const { error } = await supabaseAdmin
          .from("notification_preferences")
          .update({
            marketing_opt_in: optIn,
            marketing_opt_in_at: optIn ? new Date().toISOString() : null,
            marketing_opt_in_source: source,
          })
          .eq("user_id", userId)
          .neq("marketing_opt_in", optIn);
        if (error) throw new Error(error.message);
      } catch (e: any) {
        console.error("PUT /api/notifications/preferences: marketing opt-in not saved:", e?.message ?? e);
        return NextResponse.json(
          { ok: false, error: "Couldn't save your product updates preference. Please try again later.", preferences: withMarketing(data) },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, preferences: { ...withMarketing(data), marketing_opt_in: optIn } });
    }

    return NextResponse.json({ ok: true, preferences: withMarketing(data) });
  } catch (err: any) {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
