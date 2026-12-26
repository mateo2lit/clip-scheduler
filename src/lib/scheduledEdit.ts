import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";

/**
 * Editing a scheduled post that goes to several platforms.
 *
 * Each platform has its own row and may have its own text. The form shows one set of text boxes
 * when every platform has the same text, and one set per platform when they differ. Saving sends
 * only what the user changed, to the rows it belongs to.
 */
export type EditRow = {
  id: string;
  provider: string | null;
  title?: string | null;
  description?: string | null;
  [column: string]: any;
};

/** Text boxes shared by the posts in `ids`. `title` is null when that post has no title. */
export type EditSection = {
  ids: string[];
  providers: string[];
  title: string | null;
  description: string;
  initialTitle: string | null;
  initialDescription: string;
};

// Platforms whose saved per-platform text the worker publishes instead of the row's own columns
// (src/app/api/worker/run-scheduled/route.ts).
const TITLE_OVERRIDE = new Set(["tiktok", "facebook", "linkedin"]);
const CAPTION_OVERRIDE = new Set(["tiktok", "facebook", "linkedin", "bluesky", "x", "pinterest"]);
// Here a saved caption replaces the title as well.
const CAPTION_ONLY = new Set(["bluesky", "x"]);

/** The text that will actually be published for this row. */
export function publishedText(row: EditRow): { title: string | null; description: string } {
  if (row.post_type === "text") return { title: null, description: row.text_post_content?.body ?? "" };
  const provider = (row.provider ?? "").toLowerCase();
  const settings = row[PLATFORM_SETTINGS_COLUMNS[provider]] ?? {};
  const caption = CAPTION_OVERRIDE.has(provider) ? settings.description_override : undefined;
  if (caption && CAPTION_ONLY.has(provider)) return { title: null, description: caption };
  return {
    title: (TITLE_OVERRIDE.has(provider) && settings.title_override) || row.title || "",
    description: caption ?? row.description ?? "",
  };
}

// Posts made without a title carry this placeholder on some platforms and nothing on TikTok.
const titleKey = (title: string | null) => (title === null ? "none" : `t:${title === "Untitled Clip" ? "" : title}`);

export function buildEditSections(rows: EditRow[]): EditSection[] {
  const texts = rows.map((row) => ({ row, provider: (row.provider ?? "").toLowerCase(), ...publishedText(row) }));
  const textKey = (t: (typeof texts)[number]) => JSON.stringify([titleKey(t.title), t.description]);
  const allSame = new Set(texts.map(textKey)).size <= 1;

  const groups = new Map<string, typeof texts>();
  for (const t of texts) {
    const key = allSame ? "all" : `${t.provider}|${textKey(t)}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return Array.from(groups.values()).map((members) => {
    const title = members.find((m) => m.title)?.title ?? members[0].title;
    const description = members[0].description;
    return {
      ids: members.map((m) => m.row.id),
      providers: Array.from(new Set(members.map((m) => m.provider))),
      title,
      description,
      initialTitle: title,
      initialDescription: description,
    };
  });
}

export type EditPatch = { title?: string; description?: string; scheduled_for?: string };

/** What to send for each post: changed fields only. Posts with nothing changed are left out. */
export function buildEditPatches(sections: EditSection[], newTimeIso: string | null): { id: string; patch: EditPatch }[] {
  const out: { id: string; patch: EditPatch }[] = [];
  for (const s of sections) {
    const patch: EditPatch = {};
    if (s.title !== null && s.title !== s.initialTitle) patch.title = s.title;
    if (s.description !== s.initialDescription) patch.description = s.description;
    if (newTimeIso) patch.scheduled_for = newTimeIso;
    if (Object.keys(patch).length === 0) continue;
    for (const id of s.ids) out.push({ id, patch });
  }
  return out;
}

/** True when the saved row will really publish the new text. */
export function textEditTookEffect(patch: EditPatch, savedRow: EditRow | null | undefined): boolean {
  if (!savedRow) return true; // the server accepted the change but sent no row to compare
  const now = publishedText(savedRow);
  const same = (a: string | null, b: string) => (a ?? "").trim() === b.trim();
  if (patch.title !== undefined && !same(now.title, patch.title)) return false;
  if (patch.description !== undefined && !same(now.description, patch.description)) return false;
  return true;
}
