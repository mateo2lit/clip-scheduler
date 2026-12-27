"use client";

import type { ReactNode } from "react";

export type FormatOption<T extends string> = {
  value: T;
  label: string;
  hint?: string;
  icon?: ReactNode;
};

/** Segmented card picker for a platform's post format (Short vs Video, Reel vs Post…). */
export function FormatPicker<T extends string>({
  label = "Format",
  options,
  value,
  onChange,
}: {
  label?: string;
  options: FormatOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <span className="mb-2 block text-sm font-medium text-white/75">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.value)}
              className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-2 py-2 text-left motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 sm:px-3 ${
                selected
                  ? "bg-blue-400/20 ring-1 ring-blue-400/50 text-blue-200"
                  : "text-white/60 hover:bg-white/5 hover:text-white/85"
              }`}
            >
              {opt.icon && <span className={`shrink-0 ${selected ? "text-blue-200" : "text-white/60"}`}>{opt.icon}</span>}
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="text-sm font-medium">{opt.label}</span>
                {opt.hint && (
                  <span className={`text-[13px] ${selected ? "text-blue-200/75" : "text-white/60"}`}>{opt.hint}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
