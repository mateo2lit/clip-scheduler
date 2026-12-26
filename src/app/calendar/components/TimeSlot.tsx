// src/app/calendar/components/TimeSlot.tsx
"use client";

import { useDroppable, useDraggable } from "@dnd-kit/core";
import { PostGroup, isSameDay } from "../types";
import { PostCard } from "./PostCard";

export function toSlotId(date: Date, hour: number): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = String(hour).padStart(2, "0");
  return `slot-${y}${m}${d}:${h}`;
}

function DraggableWeekCard({ group, supabaseUrl, onCardClick }: { group: PostGroup; supabaseUrl: string; onCardClick: (g: PostGroup, r: DOMRect) => void }) {
  const canDrag = group.status === "scheduled";
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `group-${group.groupId}`,
    disabled: !canDrag,
    data: { group },
  });
  // CardDragOverlay follows the pointer. The card itself stays in place, otherwise dragging it
  // past the edge would keep stretching the scroll area. The card is a real button, so the
  // drag library's own role and tab stop are left off this wrapper.
  return (
    <div ref={setNodeRef} className="min-w-0 flex-1" {...(canDrag ? listeners : {})}>
      <PostCard group={group} variant="week" supabaseUrl={supabaseUrl} onClick={onCardClick} dimmed={isDragging} />
    </div>
  );
}

type Props = {
  date: Date;
  hour: number;
  groups: PostGroup[];
  supabaseUrl: string;
  onCardClick: (group: PostGroup, rect: DOMRect) => void;
  onOverflow: (groups: PostGroup[], rect: DOMRect) => void;
  isPast: boolean;
};

export function TimeSlot({ date, hour, groups, supabaseUrl, onCardClick, onOverflow, isPast }: Props) {
  const id = toSlotId(date, hour);
  const { setNodeRef, isOver } = useDroppable({ id });

  const slotGroups = groups.filter(g => {
    const d = new Date(g.scheduled_for);
    return isSameDay(d, date) && d.getHours() === hour;
  });

  const visible = slotGroups[0] ? [slotGroups[0]] : [];
  const overflow = slotGroups.length - 1;

  return (
    <div
      ref={setNodeRef}
      className={`relative border-b border-white/[0.04] h-[30px] overflow-hidden px-0.5 py-[3px] flex items-center gap-0.5 transition-colors
        ${isPast ? "opacity-40" : ""}
        ${isOver ? "bg-blue-500/[0.08]" : ""}`}
    >
      {visible.map(group => (
        <DraggableWeekCard key={group.groupId} group={group} supabaseUrl={supabaseUrl} onCardClick={onCardClick} />
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={e => onOverflow(slotGroups, e.currentTarget.getBoundingClientRect())}
          aria-label={`Show all ${slotGroups.length} posts in this hour`}
          className="h-[22px] shrink-0 rounded-sm bg-white/[0.07] px-1 text-[9px] font-medium text-white/60 hover:bg-white/[0.13] hover:text-white transition-colors"
        >
          +{overflow}
        </button>
      )}
    </div>
  );
}
