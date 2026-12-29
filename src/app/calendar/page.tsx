"use client";

import { teamMe } from "@/lib/teamMe";
import { useEffect, useRef, useState } from "react";
import { DndContext, DragStartEvent, DragEndEvent, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { supabase } from "@/app/login/supabaseClient";
import { ScheduledPost, PostGroup, PostStatus, groupPosts } from "./types";
import { AppNav } from "@/components/AppNav";
import { CalendarHeader } from "./components/CalendarHeader";
import { MonthView } from "./components/MonthView";
import { WeekView } from "./components/WeekView";
import { AgendaView } from "./components/AgendaView";
import { PostPopover } from "./components/PostPopover";
import { DayOverflowPanel } from "./components/DayOverflowPanel";
import { CardDragOverlay } from "./components/CardDragOverlay";
import { useIsPhone } from "./useIsPhone";
import { PAST_TIME_MESSAGE, calendarFetchRange, dropTime, isPastTime } from "@/lib/calendarRange";
import { sendAction } from "@/lib/postActions";
import { accountNamesWhenSeveral } from "@/lib/accountNames";
import { ownAccountIdsFrom } from "@/lib/postGroupStatus";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

/** The current sign-in token. Asked for on every action, because one read at page load expires. */
async function getToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export default function CalendarPage() {
  const [posts, setPosts] = useState<ScheduledPost[]>([]);
  const [loading, setLoading] = useState(true);
  // Ids of the accounts the signed-in user connected in this team: only they approve those posts.
  const [ownAccountIds, setOwnAccountIds] = useState<string[] | null>(null);
  const [view, setView] = useState<"month" | "week">("month");
  const [viewDate, setViewDate] = useState(new Date());
  const [platformFilter, setPlatformFilter] = useState("all");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [accountNames, setAccountNames] = useState<Map<string, string>>(new Map());
  const [loadError, setLoadError] = useState(false);
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null); // range.from of the posts on screen
  const [notice, setNotice] = useState<string | null>(null);
  const isPhone = useIsPhone();

  // Popover state
  const [popover, setPopover] = useState<{ group: PostGroup; rect: DOMRect } | null>(null);
  // Overflow panel state
  const [overflow, setOverflow] = useState<{ groups: PostGroup[]; rect: DOMRect } | null>(null);

  // DnD state
  const [activeGroup, setActiveGroup] = useState<PostGroup | null>(null);
  // On touch screens a swipe scrolls and a long press drags.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } })
  );

  async function loadTeam() {
    setLoadError(false);
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) { window.location.href = "/login"; return; }
      const headers = { Authorization: `Bearer ${token}` };
      const teamRes = await teamMe({ headers });
      const teamJson = await teamRes.json();
      if (!teamJson.ok) throw new Error("team lookup failed");
      setTeamId(teamJson.teamId); // starts the posts load below

      // Account names are extra detail: the calendar works without them. The server also marks the
      // accounts this user connected; until then the approve button stays hidden.
      fetch("/api/platform-accounts", { headers })
        .then(res => res.json())
        .then(json => {
          if (json?.ok) setAccountNames(accountNamesWhenSeveral(json.data ?? []));
          setOwnAccountIds(ownAccountIdsFrom(json));
        })
        .catch(() => {});
    } catch {
      setLoadError(true);
      setLoading(false);
    }
  }
  useEffect(() => { loadTeam(); }, []);

  // Only the visible month or week (plus a week either side), so a team past the 1,000-row cap
  // still sees its newest posts. Reloads when the view moves.
  const range = calendarFetchRange(view, viewDate);
  const loadIdRef = useRef(0); // a load that finishes after a newer one started is dropped
  async function loadPosts() {
    if (!teamId) return;
    const loadId = ++loadIdRef.current;
    const { data, error } = await supabase
      .from("scheduled_posts")
      .select("id, title, description, provider, scheduled_for, status, group_id, thumbnail_path, platform_account_id, last_error")
      .eq("team_id", teamId)
      .in("status", ["scheduled", "pending_approval", "posting", "ig_processing", "posted", "failed"])
      .gte("scheduled_for", range.from)
      .lt("scheduled_for", range.to)
      .order("scheduled_for", { ascending: true });
    if (loadId !== loadIdRef.current) return;
    if (error) setLoadError(true); // keep what is already on screen
    else {
      setLoadError(false);
      setPosts(data ?? []);
      setLoadedFrom(range.from);
    }
    setLoading(false);
  }
  useEffect(() => {
    loadPosts();
    return () => { loadIdRef.current++; };
  }, [teamId, range.from, range.to]);

  // Notices go away on their own after a while.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  const allGroups = groupPosts(posts);
  const filteredGroups = platformFilter === "all"
    ? allGroups
    : allGroups.filter(g => g.posts.some(p => (p.provider || "").toLowerCase() === platformFilter));

  const activePlatforms = [...new Set(allGroups.flatMap(g => g.posts.map(p => (p.provider || "").toLowerCase())))].filter(p => Boolean(p));

  // Navigation
  function prev() {
    const d = new Date(viewDate);
    if (view === "month") d.setMonth(d.getMonth() - 1, 1); // the 1st, so the 31st never skips a month
    else d.setDate(d.getDate() - 7);
    setViewDate(d);
  }
  function next() {
    const d = new Date(viewDate);
    if (view === "month") d.setMonth(d.getMonth() + 1, 1);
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

  async function onDragEnd(event: DragEndEvent) {
    setActiveGroup(null);
    const { active, over } = event;
    if (!over) return;

    const groupId = String(active.id).replace("group-", "");
    const group = allGroups.find(g => g.groupId === groupId);
    if (!group) return;

    const newTime = dropTime(String(over.id), group.scheduled_for);
    if (!newTime) return;
    if (isPastTime(newTime)) {
      setNotice(`Not moved. ${PAST_TIME_MESSAGE}`);
      return;
    }

    const newIso = newTime.toISOString();
    const moved = new Map(group.posts.filter(p => p.status === "scheduled").map(p => [p.id, p.scheduled_for]));
    handleRescheduled([...moved.keys()], newIso); // shown at once, put back if the server refuses

    const result = await sendAction(getToken, "/api/scheduled-posts/reschedule", "PATCH", { groupId, scheduledFor: newIso });
    if (!result.ok) {
      setPosts(prev => prev.map(p => moved.has(p.id) ? { ...p, scheduled_for: moved.get(p.id)! } : p));
      setNotice(`Not moved. ${result.message}`);
      loadPosts();
    }
  }

  // Popover callbacks: only the posts the server confirmed
  function handleRescheduled(postIds: string[], newIso: string) {
    setPosts(prev => prev.map(p => postIds.includes(p.id) ? { ...p, scheduled_for: newIso } : p));
  }
  function handleCancelled(postIds: string[]) {
    setPosts(prev => prev.filter(p => !postIds.includes(p.id)));
  }
  function handleRetried(postIds: string[], statusOf: (id: string) => PostStatus) {
    setPosts(prev => prev.map(p => postIds.includes(p.id) ? { ...p, status: statusOf(p.id), last_error: null } : p));
  }

  function openCard(group: PostGroup, rect: DOMRect) {
    setOverflow(null);
    setPopover({ group, rect });
  }
  function openOverflow(groups: PostGroup[], rect: DOMRect) {
    setPopover(null);
    setOverflow({ groups, rect });
  }
  // The open post as it is now, not as it was when the popover opened.
  const openGroup = popover && (allGroups.find(g => g.groupId === popover.group.groupId) ?? popover.group);

  return (
    <main className="h-dvh flex flex-col overflow-hidden bg-[#050505] text-white relative">
      <div className="relative z-10 flex flex-col h-full">
        <AppNav />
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

        {loadError && !loading && posts.length > 0 && (
          <div role="alert" className="flex items-center gap-3 border-b border-amber-500/20 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-200">
            <span className="min-w-0 flex-1">Couldn&apos;t refresh the calendar. What you see may be out of date.</span>
            <button onClick={loadPosts} className="min-h-[40px] md:min-h-0 shrink-0 px-2 font-semibold underline">Try again</button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-hidden px-3 pb-3">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <p className="text-white/60 text-sm">Loading…</p>
            </div>
          ) : loadError && posts.length === 0 ? (
            <div role="alert" className="flex flex-col items-center justify-center h-64 text-center">
              <p className="font-semibold">Couldn&apos;t load your calendar</p>
              <p className="mt-1.5 text-sm text-white/60">Your posts are safe. Check your connection and try again.</p>
              <button onClick={() => (teamId ? loadPosts() : loadTeam())} className="mt-5 min-h-[44px] rounded-full border border-white/10 bg-white/[0.04] px-5 text-sm font-medium text-white/80 hover:bg-white/[0.08] transition-colors">Try again</button>
            </div>
          ) : isPhone ? (
            <AgendaView view={view} viewDate={viewDate} groups={filteredGroups} supabaseUrl={SUPABASE_URL} pending={loadedFrom !== range.from} failed={loadError} onCardClick={openCard} />
          ) : (
            <div className="h-full">
              <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveGroup(null)}>
                {view === "month" ? (
                  <MonthView
                    year={viewDate.getFullYear()}
                    month={viewDate.getMonth()}
                    groups={filteredGroups}
                    supabaseUrl={SUPABASE_URL}
                    onCardClick={openCard}
                    onOverflow={openOverflow}
                  />
                ) : (
                  <WeekView
                    viewDate={viewDate}
                    groups={filteredGroups}
                    supabaseUrl={SUPABASE_URL}
                    onCardClick={openCard}
                    onOverflow={openOverflow}
                  />
                )}
                <CardDragOverlay activeGroup={activeGroup} supabaseUrl={SUPABASE_URL} />
              </DndContext>
            </div>
          )}
        </div>
      </div>

      {/* Overlay portals — rendered outside DndContext to avoid z-index issues */}
      {popover && openGroup && (
        <PostPopover
          key={openGroup.groupId}
          group={openGroup}
          anchorRect={popover.rect}
          supabaseUrl={SUPABASE_URL}
          asSheet={isPhone}
          accountNames={accountNames}
          ownAccountIds={ownAccountIds}
          getToken={getToken}
          onClose={() => setPopover(null)}
          onRescheduled={handleRescheduled}
          onCancelled={handleCancelled}
          onRetried={handleRetried}
          onProblem={loadPosts}
        />
      )}
      {overflow && (
        <DayOverflowPanel
          groups={overflow.groups}
          anchorRect={overflow.rect}
          supabaseUrl={SUPABASE_URL}
          asSheet={isPhone}
          onCardClick={openCard}
          onClose={() => setOverflow(null)}
        />
      )}
      <div role="alert" className="pointer-events-none fixed inset-x-4 bottom-6 z-[60] flex justify-center">
        {notice && (
          <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-red-500/30 bg-[#1a0d0d] px-4 py-3 text-sm text-red-200 shadow-xl">
            <span className="min-w-0 flex-1">{notice}</span>
            <button onClick={() => setNotice(null)} className="shrink-0 text-xs font-semibold text-white/70 hover:text-white">Dismiss</button>
          </div>
        )}
      </div>
    </main>
  );
}
