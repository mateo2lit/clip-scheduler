/**
 * One quoted CSV cell. Spreadsheet apps run text that starts with = + - or @ as a formula, and
 * titles and comments can be written by anyone, so such text gets a leading apostrophe.
 */
export function csvText(value: string | null | undefined): string {
  const text = (value ?? "").replace(/\r?\n/g, " ");
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Excel only reads a CSV as UTF-8 (accents, emoji) when it starts with this mark. */
export const CSV_BOM = "\uFEFF";
