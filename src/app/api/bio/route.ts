import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { loadBioPage, saveBioPage, SlugTakenError, TooManyLinksError } from "@/lib/bioPages";

export const runtime = "nodejs";

// GET - fetch bio page for the authenticated user's team
export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const found = await loadBioPage(supabaseAdmin, result.ctx.teamId);
    return NextResponse.json({ ok: true, page: found?.page ?? null, links: found?.links ?? [] });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}

// POST - create or update bio page
export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const body = await req.json();
    const { slug, display_name, bio, avatar_url, theme, accent_color, show_recent_posts, links } = body;

    if (!slug || !/^[a-z0-9_-]{3,30}$/.test(slug)) {
      return NextResponse.json(
        { ok: false, error: "Slug must be 3-30 characters, lowercase letters, numbers, hyphens, or underscores" },
        { status: 400 }
      );
    }

    const pageId = await saveBioPage(
      supabaseAdmin,
      result.ctx.teamId,
      {
        slug,
        display_name: display_name || "",
        bio: bio || "",
        avatar_url: avatar_url || null,
        theme: theme === "light" ? "light" : "dark",
        accent_color: /^#[0-9a-f]{6}$/i.test(accent_color ?? "") ? accent_color : "#8b5cf6",
        show_recent_posts: show_recent_posts !== false,
      },
      Array.isArray(links) ? links : null
    );

    return NextResponse.json({ ok: true, pageId, slug });
  } catch (e: any) {
    if (e instanceof SlugTakenError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    if (e instanceof TooManyLinksError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    }
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}
