"use client";

import { useEffect, useRef } from "react";

/**
 * A dialog on the browser's own <dialog>: focus moves in and stays in, Escape closes it, the page
 * behind cannot be reached, and focus goes back to the button that opened it. Render it only while open.
 */
export function Modal({
  labelledBy,
  onClose,
  className = "",
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onCancel={(e) => {
        e.preventDefault();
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
