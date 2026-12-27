import { supabaseAdmin } from "./supabaseAdmin";
import { sendNightlyJobAlertEmail, type NightlyJobReport } from "./email";

/** At most one email per job in this time. A little under a day, so a job that fails every night is reported every night. */
const ALERT_EVERY_MS = 23 * 60 * 60 * 1000;

/**
 * Emails the support inbox (the address of the "posts aren't going out" alert) that a nightly job
 * failed. The job's row in system_alerts limits it to one email a day; without that table nothing
 * is sent, only logged. Never throws, so an alert can't break the job.
 */
export async function alertNightlyJob(report: NightlyJobReport): Promise<boolean> {
  try {
    const key = `nightly_${report.job}`;
    const stamp = new Date().toISOString();
    const cutoff = new Date(Date.now() - ALERT_EVERY_MS).toISOString();

    // One conditional update, so two calls at once send one email.
    const { data: due, error } = await supabaseAdmin
      .from("system_alerts")
      .update({ last_sent_at: stamp })
      .eq("key", key)
      .lt("last_sent_at", cutoff)
      .select("key");
    if (error) throw new Error(error.message);
    if (!due || due.length === 0) {
      // Never alerted before, or alerted today. The key is unique, so only the first insert works.
      const { error: insertError } = await supabaseAdmin.from("system_alerts").insert({ key, last_sent_at: stamp });
      if (insertError) {
        if (insertError.code !== "23505") throw new Error(insertError.message);
        return false;
      }
    }

    if (await sendNightlyJobAlertEmail(report)) return true;
    // The email was not accepted: give the day back so the next failure is reported.
    await supabaseAdmin
      .from("system_alerts")
      .update({ last_sent_at: new Date(0).toISOString() })
      .eq("key", key)
      .eq("last_sent_at", stamp);
  } catch (e: any) {
    console.error(`[nightly-job-problem] ${report.job}: alert not sent:`, e?.message);
  }
  return false;
}
