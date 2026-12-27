"use client";

// What a connected AI app may do: the accounts, the access level and the agreement. Used by the
// permission page (/oauth/consent) and by Settings → AI & API → Connected apps.
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { modeOptions } from "@/lib/apiSetupSnippets";
import { AUTO_CONSENT_TEXT, aiConsentText } from "@/lib/oauth/consentText";
import { LOCAL_APP } from "@/lib/oauth/knownApps";
import type { AccessAccount, AccessForm } from "@/lib/oauth/accessForm";

const LEGEND = "mb-2 text-xs font-semibold uppercase tracking-wider text-white/60";
const BOX = "flex cursor-pointer gap-3 rounded-2xl border px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/50";
const boxTone = (on: boolean) => (on ? "border-white/30 bg-white/[0.07]" : "border-white/10 bg-white/[0.02] hover:bg-white/[0.04]");

export function AppAccessFields({
  appName,
  form,
  setForm,
  accounts,
  publishModes,
  askConsent,
  askAutoConsent,
  idPrefix,
}: {
  appName: string;
  form: AccessForm;
  setForm: (form: AccessForm) => void;
  accounts: AccessAccount[];
  publishModes: Record<string, string>;
  askConsent: boolean;
  askAutoConsent: boolean;
  idPrefix: string;
}) {
  const usable = accounts.filter((a) => a.available).map((a) => a.id);
  const allOn = usable.length > 0 && usable.every((id) => form.accountIds.includes(id));
  const toggle = (id: string) => setForm({ ...form, accountIds: form.accountIds.includes(id) ? form.accountIds.filter((x) => x !== id) : [...form.accountIds, id] });
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className={LEGEND}>Accounts it can use</legend>
        {usable.length > 1 && (
          <button
            type="button"
            className="mb-2 text-xs text-white/70 underline underline-offset-2 hover:text-white"
            onClick={() => setForm({ ...form, accountIds: allOn ? [] : usable })}
          >
            {allOn ? "Select none" : "Select all"}
          </button>
        )}
        <div className="space-y-2">
          {accounts.map((a) => {
            const on = form.accountIds.includes(a.id);
            // An account already chosen can always be taken off, also when its platform was switched off later.
            const locked = !a.available && !on;
            return (
              <label key={a.id} className={`${BOX} ${boxTone(on)} items-center ${locked ? "cursor-not-allowed opacity-60" : ""}`}>
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-white" checked={on} disabled={locked} onChange={() => toggle(a.id)} />
                <PlatformIcon provider={a.platform} className="h-4 w-4 shrink-0 text-white/70" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-white/90">{a.display_name}</span>
                  <span className="block text-xs text-white/60">
                    {PLATFORM_LABELS[a.platform] ?? a.platform}
                    {a.available ? "" : " · not available for AI apps right now"}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-white/60">Accounts you connect to Clip Dash later are not included. You can add them in Settings.</p>
      </fieldset>

      <fieldset>
        <legend className={LEGEND}>What it may do</legend>
        <div className="space-y-2">
          {modeOptions(publishModes).map((option) => (
            <label key={option.value} className={`${BOX} items-start ${boxTone(form.mode === option.value)}`}>
              <input
                type="radio"
                name={`${idPrefix}-mode`}
                value={option.value}
                className="mt-0.5 h-4 w-4 shrink-0 accent-white"
                checked={form.mode === option.value}
                onChange={() => setForm({ ...form, mode: option.value, autoConsent: false })}
              />
              <span>
                <span className="block text-sm font-medium text-white/90">{option.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-white/60">{option.description}</span>
              </span>
            </label>
          ))}
        </div>
        {askAutoConsent && form.mode === "auto" && (
          <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-white"
              checked={form.autoConsent}
              onChange={(e) => setForm({ ...form, autoConsent: e.target.checked })}
            />
            <span className="text-sm text-amber-100">{AUTO_CONSENT_TEXT}</span>
          </label>
        )}
      </fieldset>

      {askConsent && (
        <label className={`${BOX} items-start ${boxTone(form.consent)}`}>
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-white" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
          <span className="text-sm leading-relaxed text-white/80">{aiConsentText(appName === LOCAL_APP.name ? null : appName)}</span>
        </label>
      )}
    </div>
  );
}
