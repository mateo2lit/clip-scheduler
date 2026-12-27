// Codes and tokens: 32 random bytes each, stored only as SHA-256 (enough for random values, as for API
// keys). Nothing here logs or stores one.
import { createHash, createHmac, randomBytes } from "node:crypto";

export const ACCESS_PREFIX = "cd_oat_";
export const REFRESH_PREFIX = "cd_ort_";
export const CODE_PREFIX = "cd_oac_";

export const randomSecret = (): string => randomBytes(32).toString("base64url"); // 43 characters
export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
/** PKCE's S256: the challenge a verifier must match. */
export const challengeOf = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

const format = (prefix: string) => new RegExp(`^${prefix}[A-Za-z0-9_-]{43}$`);
export const ACCESS_FORMAT = format(ACCESS_PREFIX);
export const REFRESH_FORMAT = format(REFRESH_PREFIX);
export const CODE_FORMAT = format(CODE_PREFIX);

/**
 * The refresh token that follows `old`. Made from it, so the same request sent twice gets the same
 * answer although we keep only the salt and a hash: nobody can compute it without the old token.
 */
export const nextRefreshToken = (old: string, salt: string): string => REFRESH_PREFIX + createHmac("sha256", old).update(salt).digest("base64url");
