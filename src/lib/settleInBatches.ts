/**
 * Promise.allSettled over `items`, at most `size` at a time, results in the same order.
 * With `shouldStop`, no new batch starts once it returns true for the batch that just finished,
 * so there can be fewer results than items.
 */
export async function settleInBatches<T, R>(
  items: T[],
  size: number,
  run: (item: T) => Promise<R>,
  shouldStop?: (batch: PromiseSettledResult<R>[]) => boolean
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) {
    const batch = await Promise.allSettled(items.slice(i, i + size).map(run));
    out.push(...batch);
    if (shouldStop?.(batch)) break;
  }
  return out;
}
