import { normalizeExternalUrl } from "./bioHelpers";

// A team has one bio page. The database doesn't enforce that, and some teams have more than one
// row because a changed handle used to be stored as a new page. The last saved row is the team's
// current page: the editor opens it and only it is public. Older rows are kept, never deleted.

export type BioPageFields = {
  slug: string;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  theme: string;
  accent_color: string;
  show_recent_posts: boolean;
};

export type BioLinkInput = { id?: string | null; title?: string; url?: string; icon?: string | null };

export class SlugTakenError extends Error {
  constructor() {
    super("This URL is already taken");
  }
}

/** Links one page can have. A page that already has more keeps them, but can't add any. */
export const MAX_BIO_LINKS = 50;

export class TooManyLinksError extends Error {
  constructor(limit: number) {
    super(`Your page can have up to ${limit} links. Remove some, then save again.`);
  }
}

function check<T extends { error: any }>(result: T): T {
  if (result.error) throw new Error(result.error.message);
  return result;
}

/** All of the team's pages, last saved first. */
async function teamPages(db: any, teamId: string): Promise<any[]> {
  const { data } = check(
    await db.from("bio_pages").select("*").eq("team_id", teamId).order("updated_at", { ascending: false }).order("id")
  ) as { data: any[] | null; error: any };
  return data ?? [];
}

/**
 * The handle a visitor should be sent to when `page` is an older row of its team, or null when
 * it is the current page. If the team's rows can't be read, the page is treated as current so a
 * database hiccup never takes a live page down.
 */
export async function movedToSlug(db: any, page: { id: string; team_id: string }): Promise<string | null> {
  try {
    const [current] = await teamPages(db, page.team_id);
    return current && current.id !== page.id ? current.slug : null;
  } catch (e: any) {
    console.error("[bio] Could not check which page is current:", e?.message);
    return null;
  }
}

/** The team's page (the last saved one if there are several) with its links, or null. */
export async function loadBioPage(db: any, teamId: string): Promise<{ page: any; links: any[] } | null> {
  const [page] = await teamPages(db, teamId);
  if (!page) return null;
  const { data } = check(
    await db.from("bio_links").select("*").eq("bio_page_id", page.id).order("sort_order", { ascending: true })
  ) as { data: any[] | null; error: any };
  return { page, links: data ?? [] };
}

/**
 * Creates or updates the team's page. A new handle renames the page, so the old address stops
 * working. Links keep their row, and with it their click count, as long as they stay in the list.
 */
export async function saveBioPage(
  db: any,
  teamId: string,
  fields: BioPageFields,
  links: BioLinkInput[] | null
): Promise<string> {
  const { data: slugOwner } = check(
    await db.from("bio_pages").select("id, team_id").eq("slug", fields.slug).maybeSingle()
  ) as { data: { id: string; team_id: string } | null; error: any };
  if (slugOwner && slugOwner.team_id !== teamId) throw new SlugTakenError();

  const pages = await teamPages(db, teamId);
  // Checked before anything is written, so a refused save changes nothing.
  if (links && links.length > MAX_BIO_LINKS) {
    const { data: current } = check(
      pages[0] ? await db.from("bio_links").select("id").eq("bio_page_id", pages[0].id) : { data: [], error: null }
    ) as { data: { id: string }[] | null; error: any };
    const limit = Math.max(MAX_BIO_LINKS, (current ?? []).length);
    if (links.length > limit) throw new TooManyLinksError(limit);
  }

  // Prefer the team's own row that already has this handle: handles are unique in the database.
  const target = pages.find((p) => p.slug === fields.slug) ?? pages[0] ?? null;
  const row = { team_id: teamId, ...fields, updated_at: new Date().toISOString() };

  const saved = target
    ? await db.from("bio_pages").update(row).eq("id", target.id).eq("team_id", teamId).select("id").single()
    : await db.from("bio_pages").insert(row).select("id").single();
  if (saved.error?.code === "23505") throw new SlugTakenError();
  check(saved);
  const pageId: string = saved.data.id;

  if (links) await saveLinks(db, pageId, pages[0]?.id ?? pageId, links);
  return pageId;
}

/**
 * Makes `links` the links of `pageId`. `editedId` is the page the editor had open: usually the
 * same one, but an older row when the team goes back to a handle it still has there.
 */
async function saveLinks(db: any, pageId: string, editedId: string, links: BioLinkInput[]): Promise<void> {
  const { data } = check(
    await db.from("bio_links").select("id, bio_page_id, url").in("bio_page_id", [...new Set([pageId, editedId])])
  ) as { data: { id: string; bio_page_id: string; url: string }[] | null; error: any };
  const unused = new Map((data ?? []).map((l) => [l.id, l]));

  const wanted = links
    .filter((l) => l.title && l.url)
    .map((l, i) => ({
      id: l.id ?? null,
      row: {
        bio_page_id: pageId,
        title: String(l.title).trim(),
        url: normalizeExternalUrl(String(l.url)),
        icon: l.icon || null,
        sort_order: i,
      },
      existing: null as string | null,
    }));

  // By id first; a link sent without one is matched by its address.
  for (const w of wanted) {
    if (w.id && unused.delete(w.id)) w.existing = w.id;
  }
  for (const w of wanted) {
    if (w.existing || w.id) continue;
    const match = [...unused.values()].find((l) => l.bio_page_id === editedId && l.url === w.row.url);
    if (match && unused.delete(match.id)) w.existing = match.id;
  }

  // Write first and remove last, so a failure part-way never loses a link.
  for (const w of wanted) {
    if (w.existing) check(await db.from("bio_links").update(w.row).eq("id", w.existing));
  }
  const added = wanted.filter((w) => !w.existing).map((w) => w.row);
  if (added.length > 0) check(await db.from("bio_links").insert(added));

  const removed = [...unused.values()].filter((l) => l.bio_page_id === pageId).map((l) => l.id);
  if (removed.length === 0) return;
  if (editedId === pageId) {
    // Links the user took out in the editor.
    check(await db.from("bio_links").delete().in("id", removed));
  } else {
    // Links of the older row, which the editor never showed: set them aside instead of deleting.
    check(await db.from("bio_links").update({ bio_page_id: editedId }).in("id", removed));
  }
}

/**
 * True when a published post may be shown on the public page. privacy_status only means
 * something for YouTube; other platforms' rows can hold a leftover YouTube value.
 */
export function isPublicPost(post: {
  provider: string;
  privacy_status?: string | null;
  tiktok_settings?: { privacy_level?: string | null } | null;
  linkedin_settings?: { visibility?: string | null } | null;
}): boolean {
  if (post.provider === "youtube") return post.privacy_status === "public";
  if (post.provider === "tiktok") return post.tiktok_settings?.privacy_level === "PUBLIC_TO_EVERYONE";
  // Without a choice, LinkedIn posts go out as PUBLIC.
  if (post.provider === "linkedin") return (post.linkedin_settings?.visibility || "PUBLIC") === "PUBLIC";
  return true;
}
