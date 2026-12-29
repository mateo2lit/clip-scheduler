"use client";

import { useEffect, useRef } from "react";

/**
 * A dialog on the browser's own <dialog>: focus moves in and stays in, Escape closes it, the page
 * behind cannot be reached, and focus goes back to the button that opened it. Render it only while
 * open, or pass `open` when its contents must stay mounted while it is closed. The owner decides
 * whether closing is allowed: a dialog it keeps open stays on screen.
 */
export function Modal({
  labelledBy,
  open = true,
  onClose,
  className = "",
  children,
}: {
  labelledBy: string;
  open?: boolean;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={open ? labelledBy : undefined}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // a file picker inside was dismissed
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        // Browsers close it anyway on a second Escape. Still open for the owner: show it again and ask.
        if (!open || e.target !== e.currentTarget || e.currentTarget.open) return;
        e.currentTarget.showModal();
        onClose();
      }}
      onClick={(e) => {
        // The dialog fills the screen, so a click on itself is a click beside the panel.
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-center justify-center overflow-y-auto bg-black/70 p-4 text-white backdrop-blur-sm open:flex"
    >
      <div className={`relative m-auto w-full ${className}`}>{children}</div>
    </dialog>
  );
}
