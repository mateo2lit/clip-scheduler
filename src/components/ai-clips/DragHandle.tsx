"use client";

import { useRef } from "react";
import { clampSpot, spotForKey } from "@/lib/clipFrame";
import { ArrowsVertical } from "@phosphor-icons/react/dist/ssr";

/** Pointer movement in px that makes it a drag instead of a click. */
const DRAG_FROM = 4;

/**
 * An outline with a grip over the captions or title it is placed in, which moves them up and down:
 * with a mouse, a finger or the arrow keys. It shows while the clip is hovered or the handle has focus.
 */
export function DragHandle({ label, y, gripBelow, frameRef, hint = false, onMove, onMoved, onClick }: {
  /** Read out by screen readers */
  label: string;
  /** Middle of the text, 0 to 1 from the top of the frame */
  y: number;
  /** Side the grip hangs on */
  gripBelow: boolean;
  frameRef: React.RefObject<HTMLElement | null>;
  /** Show it all the time, with words */
  hint?: boolean;
  onMove: (y: number) => void;
  /** Once at the end of a drag, and after each key */
  onMoved?: () => void;
  /** A click that didn't move it */
  onClick: () => void;
}) {
  const drag = useRef<{ pointerY: number; from: number; height: number; moved: boolean } | null>(null);

  /** Where the text is drawn now. Long text near an edge is kept inside the frame, so this can differ from `y`. */
  function drawnAt(handle: HTMLElement): { from: number; height: number } {
    const frame = frameRef.current?.getBoundingClientRect();
    if (!frame?.height) return { from: y, height: 1 };
    const box = handle.getBoundingClientRect();
    return { from: (box.top + box.height / 2 - frame.top) / frame.height, height: frame.height };
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((1 - y) * 100)}
      aria-valuetext={`${Math.round((1 - y) * 100)}% up from the bottom`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { pointerY: e.clientY, moved: false, ...drawnAt(e.currentTarget) };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const by = e.clientY - d.pointerY;
        if (!d.moved && Math.abs(by) < DRAG_FROM) return;
        d.moved = true;
        onMove(clampSpot(d.from + by / d.height));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d?.moved) onMoved?.();
        else if (d) onClick();
      }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        const next = spotForKey(e.key, drawnAt(e.currentTarget).from);
        if (next === null) return;
        e.preventDefault();
        onMove(next);
        onMoved?.();
      }}
      className={`pointer-events-auto absolute left-1/2 top-1/2 z-20 min-h-7 min-w-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none select-none rounded-md border-[1.5px] border-dashed border-violet-300 transition-opacity active:cursor-grabbing active:opacity-100 group-hover/clip:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white motion-reduce:transition-none ${
        hint ? "" : "opacity-0"
      }`}
      style={{ width: "calc(100% + 14px)", height: "calc(100% + 10px)", boxShadow: "0 0 0 1px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(0,0,0,0.45)" }}
    >
      <span
        aria-hidden="true"
        className={`absolute left-1/2 flex h-[18px] -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-violet-600 px-1.5 font-sans text-[10px] font-semibold not-italic text-white shadow-md ${
          gripBelow ? "-bottom-4" : "-top-4"
        }`}
        style={{ WebkitTextStroke: 0 }}
      >
        <ArrowsVertical className="h-3 w-3" weight="bold" />
        {hint && "Drag to move"}
      </span>
    </div>
  );
}
