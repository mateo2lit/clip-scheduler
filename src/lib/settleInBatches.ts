/** Promise.allSettled over `items`, at most `size` at a time, results in the same order. */
export async function settleInBatches<T, R>(
  items: T[],
  size: number,
  run: (item: T) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.allSettled(items.slice(i, i + size).map(run))));
  }
  return out;
}
