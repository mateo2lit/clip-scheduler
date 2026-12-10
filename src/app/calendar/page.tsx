"use client";

import { useEffect, useState, useCallback } from "react";
import { DndContext, DragStartEvent, DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { supabase } from "@/app/login/supabaseClient";
import { ScheduledPost, PostGroup, groupPosts } from "./types";
import { CalendarHeader } from "./components/CalendarHeader";
import { MonthView } from "./components/MonthView";
import { WeekView } from "./components/WeekView";
import { PostPopover } from "./components/PostPopover";
import { DayOverflowPanel } from "./components/DayOverflowPanel";
import { CardDragOverlay } from "./components/CardDragOverlay";
import { ownAccountIdsFrom } from "@/lib/postGroupStatus";
import { calendarFetchRange } from "@/lib/calendarRange";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

export default function CalendarPage() {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState<string>("");
  // Ids of the accounts the signed-in user connected in this team: only they approve those posts.
  const [ownAccountIds, setOwnAccountIds] = useState<string[] | null>(null);
  const [view, setView] = useState<"month" | "week">("month");
  const [viewDate, setViewDate] = useState(new Date());
  const [platformFilter, setPlatformFilter] = useState("all");
  const [teamId, setTeamId] = useState<string | null>(null);

  // Popover state
  const [popover, setPopover] = useState<{ group: PostGroup; rect: DOMRect } | null>(null);
  // Overflow panel state
  const [overflow, setOverflow] = useState<{ groups: PostGroup[]; rect: DOMRect } | null>(null);

  // DnD state
  const [activeGroup, setActiveGroup] = useState<PostGroup | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  useEffect(() => {
    async function load() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) { window.location.href = "/login"; return; }
      setToken(auth.session.access_token);

      const t = auth.session.access_token;
      const teamRes = await fetch("/api/team/me", { headers: { Authorization: `Bearer ${t}` } });
      const teamJson = await teamRes.json();
      if (!teamJson.ok) { setLoading(false); return; }

      // The server marks the accounts this user connected; if that fails the approve button stays hidden.
      const loadOwnAccounts = async (): Promise<string[] | null> => {
        try {
          const res = await fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${t}` } });
          return ownAccountIdsFrom(res.ok ? await res.json() : null);
        } catch {
          return null;
        }
      };
      setTeamId(teamJson.teamId); // starts the posts load below, alongside this one
      setOwnAccountIds(await loadOwnAccounts());
    }
    load();
  }, []);

  // Only the visible month or week (plus a week either side), so a team past the 1,000-row cap
  // still sees its newest posts. Reloads when the view moves.
  const range = calendarFetchRange(view, viewDate);
  useEffect(() => {
    if (!teamId) return;
    let stale = false;
    supabase
      .from("scheduled_posts")
      .select("id, title, description, provider, scheduled_for, status, group_id, thumbnail_path, platform_account_id")
      .eq("team_id", teamId)
      .in("status", ["scheduled", "pending_approval", "ig_processing", "posted", "failed"])
      .gte("scheduled_for", range.from)
      .lt("scheduled_for", range.to)
      .order("scheduled_for", { ascending: true })
      .then(({ data }) => {
        if (stale) return;
        setPosts(data ?? []);
        setLoading(false);
      });
    return () => { stale = true; };
  }, [teamId, range.from, range.to]);

  const allGroups = groupPosts(posts);
  const filteredGroups = platformFilter === "all"
    ? allGroups
    : allGroups.filter(g => g.posts.some(p => (p.provider || "").toLowerCase() === platformFilter));

  const activePlatforms = [...new Set(allGroups.flatMap(g => g.posts.map(p => (p.provider || "").toLowerCase())))].filter(p => Boolean(p));

  // Navigation
  function prev() {
    const d = new Date(viewDate);
    if (view === "month") d.setMonth(d.getMonth() - 1);
    else d.setDate(d.getDate() - 7);
    setViewDate(d);
  }
  function next() {
    const d = new Date(viewDate);
    if (view === "month") d.setMonth(d.getMonth() + 1);
    else d.setDate(d.getDate() + 7);
    setViewDate(d);
  }
  function today() { setViewDate(new Date()); }

  // DnD handlers
  function onDragStart(event: DragStartEvent) {
    const group = event.active.data.current?.group as PostGroup | undefined;
    setActiveGroup(group ?? null);
    setPopover(null);
    setOverflow(null);
  }

  function onDragEnd(event: DragEndEvent) {
    setActiveGroup(null);
    const { active, over } = event;
    if (!over) return;

    const groupId = String(active.id).replace("group-", "");
    const overId = String(over.id);
    const group = allGroups.find(g => g.groupId === groupId);
    if (!group) return;

    let newScheduledFor: Date;

    if (overId.startsWith("day-")) {
      const [, y, m, d] = overId.match(/^day-(\d{4})-(\d{2})-(\d{2})$/) || [];
      if (!y) return;
      const original = new Date(group.scheduled_for);
      newScheduledFor = new Date(Number(y), Number(m) - 1, Number(d), original.getHours(), original.getMinutes(), original.getSeconds());
    } else if (overId.startsWith("slot-")) {
      const [, dateStr, hourStr] = overId.match(/^slot-(\d{8}):(\d{2})$/) || [];
      if (!dateStr) return;
      const y = Number(dateStr.slice(0, 4));
      const m = Number(dateStr.slice(4, 6)) - 1;
      const d = Number(dateStr.slice(6, 8));
      const h = Number(hourStr);
      newScheduledFor = new Date(y, m, d, h, 0, 0);
    } else {
      return;
    }

    const newIso = newScheduledFor.toISOString();
    const originalScheduledFor = group.scheduled_for;

    // Optimistic update
    setPosts(prev => prev.map(p => {
      const key = p.group_id || p.id;
      if (key === groupId && p.status === "scheduled") {
        return { ...p, scheduled_for: newIso };
      }
      return p;
    }));

    // API call
    fetch("/api/scheduled-posts/reschedule", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ groupId, scheduledFor: newIso }),
    }).then(res => {
      if (!res.ok) {
        setPosts(prev => prev.map(p => {
          const key = p.group_id || p.id;
          if (key === groupId) return { ...p, scheduled_for: originalScheduledFor };
          return p;
        }));
        alert("Failed to reschedule post. Please try again.");
      }
    });
  }

  // Popover callbacks
  const handleRescheduled = useCallback((groupId: string, newIso: string) => {
    setPosts(prev => prev.map(p => {
      const key = p.group_id || p.id;
      return key === groupId && p.status === "scheduled" ? { ...p, scheduled_for: newIso } : p;
    }));
  }, []);

  const handleCancelled = useCallback((groupId: string) => {
    setPosts(prev => prev.filter(p => (p.group_id || p.id) !== groupId));
  }, []);

  // `toApproval`: retried posts the server sent back for approval instead of scheduling them.
  const handleRetried = useCallback((groupId: string, toApproval: string[]) => {
    setPosts(prev => prev.map(p => {
      const key = p.group_id || p.id;
      if (key !== groupId || p.status !== "failed") return p;
      return { ...p, status: toApproval.includes(p.id) ? "pending_approval" as const : "scheduled" as const };
    }));
  }, []);

  return (
    <main className="h-screen flex flex-col overflow-hidden bg-[#050505] text-white relative">
      <div className="relative z-10 flex flex-col h-full">
        <CalendarHeader
          view={view}
          onViewChange={setView}
          viewDate={viewDate}
          onPrev={prev}
          onNext={next}
          onToday={today}
          platformFilter={platformFilter}
          onPlatformFilter={setPlatformFilter}
          activePlatforms={activePlatforms}
          postCount={filteredGroups.filter(g => g.status === "scheduled").length}
        />

        <div className="flex-1 overflow-hidden px-3 pb-3">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <p className="text-white/30 text-sm">Loading…</p>
            </div>
          ) : (
            <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
              {view === "month" ? (
                <MonthView
                  year={viewDate.getFullYear()}
                  month={viewDate.getMonth()}
                  groups={filteredGroups}
                  supabaseUrl={SUPABASE_URL}
                  onCardClick={(group, rect) => { setOverflow(null); setPopover({ group, rect }); }}
                  onOverflow={(groups, rect) => { setPopover(null); setOverflow({ groups, rect }); }}
                />
              ) : (
                <WeekView
                  viewDate={viewDate}
                  groups={filteredGroups}
                  supabaseUrl={SUPABASE_URL}
                  onCardClick={(group, rect) => { setOverflow(null); setPopover({ group, rect }); }}
                />
              )}
              <CardDragOverlay activeGroup={activeGroup} supabaseUrl={SUPABASE_URL} />
            </DndContext>
          )}
        </div>
      </div>

      {/* Overlay portals — rendered outside DndContext to avoid z-index issues */}
      {popover && (
        <PostPopover
          group={popover.group}
          anchorRect={popover.rect}
          supabaseUrl={SUPABASE_URL}
          token={token}
          ownAccountIds={ownAccountIds}
          onClose={() => setPopover(null)}
          onRescheduled={handleRescheduled}
          onCancelled={handleCancelled}
          onRetried={handleRetried}
        />
      )}
      {overflow && (
        <DayOverflowPanel
          groups={overflow.groups}
          anchorRect={overflow.rect}
          supabaseUrl={SUPABASE_URL}
          onCardClick={(group, rect) => { setOverflow(null); setPopover({ group, rect }); }}
          onClose={() => setOverflow(null)}
        />
      )}
    </main>
  );
}
