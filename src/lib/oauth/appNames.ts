// The name of the app behind a client_id, for the activity log and the approval page. Never throws: a
// name that cannot be read is simply missing.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { appByMetadata } from "./knownApps";

export async function appNames(clientIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const registered: string[] = [];
  for (const id of new Set(clientIds)) {
    if (!id) continue;
    const app = appByMetadata(id);
    if (app) names.set(id, app.name);
    else registered.push(id);
  }
  // Only asked for ids that exist after the sign-in script has run, so the table is there by then.
  if (registered.length > 0) {
    const { data, error } = await supabaseAdmin.from("oauth_clients").select("client_id, name").in("client_id", registered);
    if (error) console.error("[oauth] app names not read", error.code ?? "");
    for (const row of (data ?? []) as Array<{ client_id: string; name: string }>) names.set(row.client_id, row.name);
  }
  return names;
}
