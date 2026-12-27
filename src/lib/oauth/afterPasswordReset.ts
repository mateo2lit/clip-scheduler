// Client side: after "Forgot password", every connected AI app is disconnected, because the reset may be
// the answer to a break-in. API keys stay as they are. The password is changed in the browser, so our
// server does not hear of it by itself: the page tells it.
import { supabase } from "@/app/login/supabaseClient";

/** A sentence for the page, or "" when there was nothing to disconnect. Never throws. */
export async function disconnectAppsAfterReset(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return "";
    const res = await fetch("/api/oauth/connections/disconnect-all", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "password_reset" }),
    });
    if (res.status === 404) return ""; // signing in from AI apps is switched off
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error();
    const n = Number(json.data?.disconnected) || 0;
    return n > 0 ? `We also disconnected your ${n === 1 ? "connected AI app" : `${n} connected AI apps`}; connect again when you need ${n === 1 ? "it" : "them"}. ` : "";
  } catch {
    return "We couldn't disconnect your AI apps: please do that in Settings, under AI & API. ";
  }
}
