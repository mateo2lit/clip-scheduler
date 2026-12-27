/** Replaces `{name}` in a text. An unknown name is left as it is, so a typo shows up in tests. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}
