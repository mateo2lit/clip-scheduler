// src/lib/supabaseAdmin.ts
import { protectLogins, convertLoginBatch, checkLoginConfig } from "./socialLogins";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl) {
  throw new Error("Missing env: NEXT_PUBLIC_SUPABASE_URL");
}
if (!serviceRoleKey) {
  throw new Error("Missing env: SUPABASE_SERVICE_ROLE_KEY");
}

// Server-side admin client (service role). NEVER import this into client components.
const raw = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

const loginConfig = {
  SOCIAL_LOGIN_MODE: process.env.SOCIAL_LOGIN_MODE,
  SOCIAL_LOGIN_KEY: process.env.SOCIAL_LOGIN_KEY,
};
checkLoginConfig(loginConfig);
export const supabaseAdmin = protectLogins(raw, loginConfig);

export async function maintainSavedLogins() {
  if (process.env.VERCEL_ENV !== "production" || process.env.SOCIAL_LOGIN_BATCH !== "on") return;
  return convertLoginBatch(raw, loginConfig);
}
