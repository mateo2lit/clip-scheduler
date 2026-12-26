// Analytics and comments read every connected platform live. Each platform used to wait for
// the one before it, so the page took the sum of all of them and one slow platform held up
// the rest. settleProviders runs all platforms at once and then merges results and errors
// in the listed order, exactly as running them one after another did.

export type ProviderTask<A, T> = {
  accounts: A[];
  /** Reported when an account's fetch throws without a message. */
  fetchError: string;
  /** Fetches one account. Errors that don't stop the fetch go into `errors`. */
  run: (account: A, errors: string[]) => Promise<T[]>;
};

export async function settleProviders<T>(
  tasks: ProviderTask<any, T>[],
): Promise<{ items: T[]; errors: string[] }> {
  const settled = await Promise.allSettled(
    tasks.map(async (task) => {
      const errors: string[] = [];
      const items: T[] = [];
      const results = await Promise.allSettled(task.accounts.map((a) => task.run(a, errors)));
      for (const r of results) {
        if (r.status === "fulfilled") items.push(...r.value);
        else errors.push(r.reason?.message || task.fetchError);
      }
      return { items, errors };
    }),
  );

  const items: T[] = [];
  const errors: string[] = [];
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      items.push(...s.value.items);
      errors.push(...s.value.errors);
    } else {
      errors.push(s.reason?.message || tasks[i].fetchError);
    }
  });
  return { items, errors };
}
