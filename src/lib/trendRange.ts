/** Scale and caption of a small trend line. Import-free so it can be unit-tested. */

/**
 * The line is drawn from the lowest to the highest value, because from zero a normal change in
 * followers looks flat. The caption names both ends, so a small change is not taken for a big one.
 */
export function trendRange(values: number[]): { domain: [number, number]; label: string } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const n = (v: number) => v.toLocaleString("en-US");
  if (min === max) return { domain: [min - 1, max + 1], label: `No change: ${n(min)}` };
  const pad = (max - min) * 0.05;
  return { domain: [min - pad, max + pad], label: `Low ${n(min)}, high ${n(max)}` };
}
