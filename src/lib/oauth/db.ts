// Import-free, so the nightly cleanup and the posting worker do not load more than they need.

/** A database error as a plain Error: its code only, never its message (it could quote a value). */
export function dbFailure(what: string, error: { code?: string } | null): Error {
  return new Error(`${what} failed: ${error?.code ?? ""}`.trim());
}

/** The answer of a database the sign-in script has not reached yet. */
export const isMissingTable = (error: { code?: string } | null): boolean => ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code ?? "");
