import { supabase } from "@/app/login/supabaseClient";

/** Ends the session and opens the sign-in page. */
export async function signOut() {
  await supabase.auth.signOut({ scope: "local" }); // this device only, as Settings says
  window.location.href = "/login";
}
