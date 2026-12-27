/** @jsxImportSource preact */
// Small pieces the box is made of. Everything a person or an assistant typed is drawn as text by
// Preact, never as HTML: nothing in src/mcp-box may use dangerouslySetInnerHTML or innerHTML.
import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { PLATFORM_COLORS, PLATFORM_ICON_PATHS, PLATFORM_ICON_VIEW_BOXES } from "@/components/PlatformIcon";
import type { Platform } from "@/lib/apiV1/schemas";
import type { OptionField } from "@/lib/postBox/options";

export function PlatformIcon({ platform }: { platform: Platform }) {
  // X and TikTok are black or white, whichever shows.
  const mono = PLATFORM_COLORS[platform] === "#FFFFFF";
  return (
    <svg class={`icon${mono ? " mono" : ""}`} viewBox={PLATFORM_ICON_VIEW_BOXES[platform] ?? "0 0 24 24"} fill="currentColor" style={{ color: PLATFORM_COLORS[platform] }} aria-hidden="true">
      <path d={PLATFORM_ICON_PATHS[platform]} />
    </svg>
  );
}

const LINES = {
  caret: "M9 6l6 6-6 6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4",
  clock: "M12 7v5l3.5 2M12 3a9 9 0 100 18 9 9 0 000-18z",
  cross: "M6 6l12 12M18 6L6 18",
} as const;
export function Line({ name, turned }: { name: keyof typeof LINES; turned?: boolean }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={turned ? { transform: "rotate(90deg)" } : undefined}>
      <path d={LINES[name]} />
    </svg>
  );
}

/** public/logo.svg, with the word in the text colour so it shows on light and dark. */
export function Logo() {
  return (
    <svg class="logo" viewBox="25 42 325 78" role="img" aria-label="Clip Dash">
      <defs>
        {[["a", "#6366f1", "#ec4899"], ["b", "#ec4899", "#f59e0b"], ["c", "#f59e0b", "#6366f1"]].map(([id, from, to]) => (
          <linearGradient id={`dash-${id}`} key={id}>
            <stop offset="0%" stop-color={from} />
            <stop offset="100%" stop-color={to} />
          </linearGradient>
        ))}
      </defs>
      <text x="30" y="105" font-family="Montserrat, Arial, sans-serif" font-size="56" font-weight="900" fill="currentColor" textLength="240" lengthAdjust="spacingAndGlyphs">ClipDash</text>
      <rect x="280" y="45" width="50" height="10" rx="5" fill="url(#dash-a)" />
      <rect x="285" y="75" width="60" height="10" rx="5" fill="url(#dash-b)" />
      <rect x="280" y="105" width="50" height="10" rx="5" fill="url(#dash-c)" />
    </svg>
  );
}

/** A label above its field, with a hint and what is wrong with it below, both read out with the field. */
export function Field({ label, hint, problem, count, hideLabel, children }: {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  problem?: string | null;
  count?: { length: number; max: number; label: string } | null;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true; class: string }) => ComponentChildren;
}) {
  const id = useId();
  const over = !!count && count.length > count.max;
  const described = [problem && `${id}-problem`, hint && `${id}-hint`, count && `${id}-count`].filter(Boolean).join(" ");
  return (
    <div class="tight">
      <div class={hideLabel ? "sr" : "row"} style={hideLabel ? undefined : { justifyContent: "space-between" }}>
        <label class="label" for={id}>{label}</label>
        {count && (
          <span id={`${id}-count`} class={`small ${over ? "bad" : "soft"}`}>
            {count.length.toLocaleString("en-US")}/{count.max.toLocaleString("en-US")}<span class="sr"> {count.label}</span>
          </span>
        )}
      </div>
      {children({ id, ...(described ? { "aria-describedby": described } : {}), ...(problem ? { "aria-invalid": true as const } : {}), class: `input${problem ? " needs" : ""}` })}
      {problem && <p id={`${id}-problem`} class="small warn">{problem}</p>}
      {hint && <p id={`${id}-hint`} class="small soft">{hint}</p>}
    </div>
  );
}

/** A few buttons of which one is chosen: a radio group, so arrow keys and screen readers work as expected. */
export function Choices<T extends string>({ label, options, value, onChange, hint, problem, hideLabel }: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (v: T) => void;
  hint?: string;
  problem?: string | null;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <fieldset class="tight" aria-describedby={problem ? `${id}-problem` : hint ? `${id}-hint` : undefined}>
      <legend class={hideLabel ? "sr" : "label"} style={hideLabel ? undefined : { marginBottom: "6px" }}>{label}</legend>
      <div class="chips">
        {options.map((o) => (
          <label class="chip" key={o.value}>
            <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span class="name">{o.label}</span>
          </label>
        ))}
      </div>
      {problem && <p id={`${id}-problem`} class="small warn">{problem}</p>}
      {hint && <p id={`${id}-hint`} class="small soft">{hint}</p>}
    </fieldset>
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{label}{hint && <span class="small soft" style={{ display: "block" }}>{hint}</span>}</span>
    </label>
  );
}

/** Hidden until asked for; says how many hidden options are not at their default. */
export function More({ label, changed = 0, children, start = false }: { label: string; changed?: number; children: ComponentChildren; start?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <div class="stack" style={{ gap: "10px" }}>
      <button type="button" class="link more" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Line name="caret" turned={open} />
        {label}
        {!open && changed > 0 && <span class="pill">{changed} changed</span>}
      </button>
      {open && children}
    </div>
  );
}

/** One platform option, drawn from its description in postBox/options.ts. */
export function Option({ field, value, problem, onChange }: { field: OptionField; value: unknown; problem: string | null; onChange: (value: unknown) => void }) {
  switch (field.kind) {
    case "choice": {
      const shown = value === undefined ? (field.fallback ?? null) : String(value);
      // "Format" is stored as a yes or no.
      const read = (v: string) => (v === "true" ? true : v === "false" ? false : v);
      return <Choices label={field.label} options={field.options} value={shown} onChange={(v) => onChange(read(v))} hint={field.hint} problem={problem} />;
    }
    case "yesno":
      return (
        <Choices label={field.label} options={[{ value: "yes", label: field.yes }, { value: "no", label: field.no }]}
          value={typeof value === "boolean" ? (value ? "yes" : "no") : null} onChange={(v) => onChange(v === "yes")} hint={field.hint} problem={problem} />
      );
    case "select":
      return (
        <Field label={field.label} hint={field.hint} problem={problem}>
          {(p) => (
            <select {...p} value={String(value ?? "")} onChange={(e) => onChange(e.currentTarget.value || undefined)}>
              <option value="">{field.unset}</option>
              {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
        </Field>
      );
    case "toggle": {
      const on = typeof value === "boolean" ? value : field.fallback;
      return <Toggle label={field.label} hint={field.hint} checked={field.inverted ? !on : on} onChange={(v) => onChange(field.inverted ? !v : v)} />;
    }
    case "text":
      return (
        <Field label={field.label} hint={field.hint} problem={problem}>
          {(p) => field.long
            ? <textarea {...p} rows={2} maxLength={field.max} placeholder={field.placeholder} value={String(value ?? "")} onInput={(e) => onChange(e.currentTarget.value)} />
            : <input {...p} type={(field.type ?? "text") as "text"} maxLength={field.max} placeholder={field.placeholder} value={String(value ?? "")} onInput={(e) => onChange(e.currentTarget.value)} />}
        </Field>
      );
    case "seconds":
      return (
        <Field label={field.label} hint="Seconds into the video (optional)" problem={problem}>
          {(p) => (
            <input {...p} type="number" min={0} step={0.1} inputMode="decimal" placeholder="0" value={typeof value === "number" ? value / 1000 : ""}
              onInput={(e) => {
                const n = e.currentTarget.valueAsNumber;
                onChange(Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : undefined);
              }} />
          )}
        </Field>
      );
  }
}
