// Client side: after "Forgot password", every connected AI app is disconnected, because the reset may be
// the answer to a break-in. API keys stay as they are. The password is changed in the browser, so our
// server does not hear of it by itself: this tells it, and before the change, so that closing the page
// half way can never leave a new password with the old apps still connected.
import { supabase } from "@/app/login/supabaseClient";

export type ResetResult = { ok: boolean; message: string; /** The apps could not be disconnected: offer to go on without that. */ canSkip?: boolean };

/** How many were disconnected; null when signing in from AI apps is switched off. Throws when it failed. */
async function disconnectApps(): Promise<number | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("no session");
  const res = await fetch("/api/oauth/connections/disconnect-all", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "password_reset" }),
  });
  if (res.status === 404) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error("not disconnected");
  return Number(json.data?.disconnected) || 0;
}

/** `skipApps`: the person chose to change the password although the apps could not be disconnected. */
export async function resetPassword(password: string, { skipApps = false }: { skipApps?: boolean } = {}): Promise<ResetResult> {
  let disconnected: number | null = 0;
  if (!skipApps) {
    try {
      disconnected = await disconnectApps();
    } catch {
      return {
        ok: false,
        canSkip: true,
        message: "We couldn't disconnect your AI apps, so your password has not been changed yet. Try again, or change it anyway and disconnect the apps in Settings, under AI & API.",
      };
    }
  }
  const many = (disconnected ?? 0) > 1;
  let failure: string | null;
  try {
    const { error } = await supabase.auth.updateUser({ password });
    failure = error ? error.message || "Failed to update password." : null;
  } catch {
    failure = "Failed to update password.";
  }
  if (failure) return { ok: false, canSkip: false, message: disconnected ? `${failure} Your AI apps were already disconnected.` : failure };
  const apps = skipApps
    ? "Your AI apps may be still connected: disconnect them in Settings, under AI & API. "
    : disconnected
      ? `We also disconnected your ${many ? `${disconnected} connected AI apps` : "connected AI app"}; connect again when you need ${many ? "them" : "it"}. `
      : "";
  return { ok: true, message: `Password updated. ${apps}` };
}
