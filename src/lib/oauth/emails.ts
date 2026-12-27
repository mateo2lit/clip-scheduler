// The two emails about connected apps. Never throws, and never holds an answer up for long.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendAppConnectedEmail, sendAppStoppedEmail } from "@/lib/email";

const WAIT_MS = 3_000;

async function send(userId: string, run: (to: string) => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = (async () => {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const to = data?.user?.email;
    if (to) await run(to);
  })().catch(() => console.error("[oauth] email not sent"));
  await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, WAIT_MS); })]);
  clearTimeout(timer);
}

/** After every Allow, and (`changed`) after an app got more access in Settings, so someone who was tricked into one finds out. */
export const tellAboutConnection = (c: { userId: string; appName: string; workspace: string; access: string; accounts: string[]; changed?: boolean; chatApproval?: boolean }): Promise<void> =>
  send(c.userId, (to) => sendAppConnectedEmail(to, c));

export const tellAboutReuse = (c: { user_id: string; client_name: string }): Promise<void> =>
  send(c.user_id, (to) => sendAppStoppedEmail(to, { appName: c.client_name }));
