// MCP-only helpers for the text the tools show next to their structuredContent.

/** Bytes as gigabytes (1024³), one decimal. */
export function gb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1);
}

/** Bytes as megabytes (1024²), one decimal. */
export function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1);
}

/** "1 post", "2 posts": the count and the word, singular only for exactly one. */
export function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
