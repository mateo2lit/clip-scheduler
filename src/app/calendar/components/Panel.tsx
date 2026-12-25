"use client";

import { useEffect, useRef, type ReactNode } from "react";

type Props = {
  label: string;
  /** Fixed position and size on larger screens. */
  style: React.CSSProperties;
  /** Shows as a bottom sheet over a dimmed page instead of next to the card. */
  asSheet: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** The box behind the post popover and the "+N more" list: closes on Escape or a press outside. */
export function Panel({ label, style, asSheet, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Move focus into the panel, and back to the card that opened it on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCloseRef.current();
      if (e.key !== "Tab" || !ref.current) return;
      // Tab goes round inside the panel instead of into the page behind it.
      const stops = Array.from(ref.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled)"));
      if (stops.length === 0) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const leaving = e.shiftKey ? at <= 0 : at === -1 ? document.activeElement !== ref.current : at === stops.length - 1;
      if (!leaving) return;
      e.preventDefault();
      stops[e.shiftKey ? stops.length - 1 : 0].focus();
    }
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onCloseRef.current();
    }
    document.addEventListener("keydown", onKey);
    // A sheet has its own backdrop, so a tap outside cannot fall through to the list behind it.
    if (!asSheet) document.addEventListener("mousedown", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [asSheet]);

  if (asSheet) {
    return (
      <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          onClick={e => e.stopPropagation()}
          className="max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl [color-scheme:dark] border-t border-white/[0.10] bg-[#0f0f0f] pb-[env(safe-area-inset-bottom)] outline-none"
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={{ position: "fixed", zIndex: 50, ...style }}
      className="overflow-y-auto [color-scheme:dark] rounded-2xl border border-white/[0.10] bg-[#0f0f0f] shadow-[0_20px_60px_rgba(0,0,0,0.6)] outline-none"
    >
      {children}
    </div>
  );
}
