// src/lib/supabaseServer.ts
import { createClient } from "@supabase/supabase-js";
import { API_KEY_REFUSED_MESSAGE, hasClientIdClaim, isApiKeyToken, OAUTH_TOKEN_REFUSED_MESSAGE } from "@/lib/jwtClaims";

const supabaseUrl =
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;

const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl) {
  throw new Error(
    "Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) in environment"
  );
}
if (!serviceRoleKey) {
  throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY in environment");
}

// Server-side Supabase client (service role) used ONLY to verify tokens
export const supabaseServer = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});

export async function requireUserIdFromRequest(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : "";

  if (!token) {
    return { ok: false as const, status: 401, error: "Missing Authorization token" };
  }

  // API keys work only on /api/v1; never send one to Supabase Auth.
  if (isApiKeyToken(token)) {
    return { ok: false as const, status: 401, error: API_KEY_REFUSED_MESSAGE };
  }

  const { data, error } = await supabaseServer.auth.getUser(token);
  if (error || !data?.user?.id) {
    return {
      ok: false as const,
      status: 401,
      error: "Invalid or expired session",
    };
  }

  // Tokens issued to OAuth clients (client_id claim) are not website sessions.
  if (hasClientIdClaim(token)) {
    return { ok: false as const, status: 401, error: OAUTH_TOKEN_REFUSED_MESSAGE };
  }

  return { ok: true as const, userId: data.user.id };
}
