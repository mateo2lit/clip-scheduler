"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { supabase } from "@/app/login/supabaseClient";
import Link from "next/link";
import { ComingSoonBadge, ComingSoonNote } from "@/components/ComingSoonBadge";
import { comingSoonNotice } from "@/lib/platformAvailability";
import { YOUTUBE_LANGUAGES } from "@/lib/youtubeLanguages";
import {
  Check,
  CheckCircle,
  Clock,
  X as XIcon,
  ArrowSquareOut,
  PencilSimple,
  Plus,
  CreditCard,
  ChartBar,
  Warning,
} from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";
import { Modal } from "@/components/Modal";
import { PastDueBanner } from "@/components/PastDueBanner";
import { ONBOARDING_COOKIE, connectErrorMessage, onboardingReturnPath } from "@/lib/connectMessages";
import { signOut } from "@/lib/signOut";
import { settingsTabFor, type SettingsTab } from "@/lib/settingsTabs";
import { cleanBlueskyHandle } from "@/lib/blueskyHandle";
import { ApiAccessTab } from "@/components/settings/ApiAccessTab";

type ProviderKey = "youtube" | "tiktok" | "instagram" | "facebook" | "linkedin" | "bluesky" | "x" | "pinterest";
const SPOTLIGHT_DISABLED_KEY = "clipdash:disable-hover-spotlight";
const SPOTLIGHT_PREF_EVENT = "clipdash:spotlight-pref-change";

type PlatformConfig = {
  key: ProviderKey;
  name: string;
  description: string;
  icon: React.ReactNode;
  available: boolean;
};

function proxiedAvatar(url: string | null | undefined): string | null {
  if (!url) return null;
  // Local API endpoints (e.g. /api/avatar-live) — return directly, no double-wrapping
  if (url.startsWith("/")) return url;
  return `/api/avatar-proxy?url=${encodeURIComponent(url)}`;
}

async function safeReadJson(res: Response) {
  const ct = res.headers.get("content-type") || "";
  const text = await res.text();
  if (ct.includes("application/json")) {
    try {
      return { ok: true, json: JSON.parse(text), raw: text };
    } catch {
      return { ok: false, json: null, raw: text };
    }
  }
  return { ok: false, json: null, raw: text };
}

const PLATFORMS: PlatformConfig[] = [
  {
    key: "youtube",
    name: "YouTube",
    description: "Upload videos and Shorts to your channel",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
      </svg>
    ),
  },
  {
    key: "tiktok",
    name: "TikTok",
    description: "Post videos to your TikTok account",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/>
      </svg>
    ),
  },
  {
    key: "instagram",
    name: "Instagram",
    description: "Share Reels and video posts (Business or Creator account required)",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/>
      </svg>
    ),
  },
  {
    key: "linkedin",
    name: "LinkedIn",
    description: "Post videos to your LinkedIn profile",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
      </svg>
    ),
  },
  {
    key: "facebook",
    name: "Facebook",
    description: "Share videos to your page or profile",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
      </svg>
    ),
  },
  {
    key: "bluesky" as ProviderKey,
    name: "Bluesky",
    description: "Post videos to your Bluesky account (AT Protocol)",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 600 530" fill="currentColor">
        <path d="m135.72 44.03c66.496 49.921 138.02 151.14 164.28 205.46 26.262-54.316 97.782-155.54 164.28-205.46 47.98-36.021 125.72-63.892 125.72 24.795 0 17.712-10.155 148.79-16.111 170.07-20.703 73.984-96.144 92.854-163.25 81.433 117.3 19.964 147.14 86.092 82.697 152.22-122.39 125.59-175.91-31.511-189.63-71.766-2.514-7.3797-3.6904-10.832-3.7077-7.8964-0.0174-2.9357-1.1937 0.51669-3.7077 7.8964-13.714 40.255-67.233 197.36-189.63 71.766-64.444-66.128-34.605-132.26 82.697-152.22-67.106 11.421-142.55-7.4491-163.25-81.433-5.9562-21.282-16.111-152.36-16.111-170.07 0-88.687 77.742-60.816 125.72-24.795z"/>
      </svg>
    ),
  },
  {
    key: "x" as ProviderKey,
    name: "X (Twitter)",
    description: "Post videos to your X (Twitter) account",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.746l7.73-8.835L1.254 2.25H8.08l4.259 5.631 5.905-5.631Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"/>
      </svg>
    ),
  },
  {
    key: "pinterest" as ProviderKey,
    name: "Pinterest",
    description: "Post video pins to your Pinterest boards",
    available: true,
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 0C5.373 0 0 5.373 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0z"/>
      </svg>
    ),
  },
];

const QUEUE_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Every time zone this browser knows, always including the saved one. */
function timezoneOptions(saved: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as any).supportedValuesOf?.("timeZone") ?? [];
  } catch {}
  return Array.from(new Set([saved, Intl.DateTimeFormat().resolvedOptions().timeZone, "UTC", ...all].filter(Boolean))).sort();
}

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; subtitle: string }> = [
  { id: "account", label: "Account", subtitle: "Profile and password" },
  { id: "subscription", label: "Subscription", subtitle: "Plan and billing" },
  { id: "connected", label: "Connected Accounts", subtitle: "Platform access" },
  { id: "team", label: "Team", subtitle: "Members and invites" },
  { id: "notifications", label: "Notifications", subtitle: "Email alerts" },
  { id: "defaults", label: "Upload Defaults", subtitle: "Platform presets" },
  { id: "queue", label: "Queue", subtitle: "Posting schedule" },
  { id: "api", label: "AI & API", subtitle: "Keys and activity" },
  { id: "danger", label: "Danger Zone", subtitle: "Sign out and delete" },
];

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string | null>(null);

  // Team state
  type TeamMember = { userId: string; email: string | null; role: string; joinedAt: string };
  type TeamInvite = { id: string; email: string; status: string; created_at: string };
  const [teamRole, setTeamRole] = useState<"owner" | "member" | "admin" | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamInvites, setTeamInvites] = useState<TeamInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);

  // Plan state
  const [plan, setPlan] = useState<string>("none");
  const [planStatus, setPlanStatus] = useState<string>("inactive");
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const [renewalDate, setRenewalDate] = useState<string | null>(null);
  const [cancelsAt, setCancelsAt] = useState<string | null>(null);
  const [postedCount, setPostedCount] = useState<number>(0);
  const [planBillingInterval, setPlanBillingInterval] = useState<"month" | "year" | null>(null);
  const [planPriceAmount, setPlanPriceAmount] = useState<number | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "annual">("monthly");
  const [isResubscribe, setIsResubscribe] = useState(false);

  type AccountInfo = { id: string; profileName?: string; avatarUrl?: string; label?: string; needsReconnect?: boolean };
  const [accounts, setAccounts] = useState<Record<ProviderKey, AccountInfo[]>>({
    youtube: [],
    tiktok: [],
    instagram: [],
    facebook: [],
    linkedin: [],
    bluesky: [],
    x: [],
    pinterest: [],
  });
  const [editingName, setEditingName] = useState<{ id: string; value: string } | null>(null);

  // Queue schedule state
  type QueueSlot = { id: string; time: string; days: boolean[] };
  type QueueScheduleConfig = { slots: QueueSlot[]; randomize: boolean; timezone: string };
  const [queueSchedule, setQueueSchedule] = useState<QueueScheduleConfig>({ slots: [], randomize: false, timezone: "UTC" });
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [queueSaving, setQueueSaving] = useState(false);
  const [queueLoadFailed, setQueueLoadFailed] = useState(false);
  const [newSlotTime, setNewSlotTime] = useState("12:00");

  const query = useMemo(() => {
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);
  const [activeTab, setActiveTab] = useState<SettingsTab>("account");
  const [apiTabEnabled, setApiTabEnabled] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const visiblePlatforms = PLATFORMS;

  const banner = useMemo(() => {
    const conn = query.get("connected");
    if (conn === "youtube") return { kind: "success" as const, text: "YouTube connected successfully" };
    if (conn === "tiktok") return { kind: "success" as const, text: "TikTok connected successfully" };
    if (conn === "facebook") {
      // Pages connected earlier but unticked on Facebook's "choose Pages" screen this time.
      const unselectedIds = (query.get("fb_unselected") || "").split(",").filter(Boolean);
      if (unselectedIds.length > 0) {
        const names = accounts.facebook
          .filter((a) => unselectedIds.includes(a.id))
          .map((a) => a.label || a.profileName || "a Page");
        const one = unselectedIds.length === 1;
        const which = names.length > 0 ? names.join(", ") : `${unselectedIds.length} Page${one ? "" : "s"}`;
        return {
          kind: "warning" as const,
          text: `Facebook connected, but ${which} ${one ? "wasn't" : "weren't"} selected this time, so posts to ${one ? "it" : "them"} will fail. Reconnect Facebook and keep every Page you post to ticked.`,
        };
      }
      return { kind: "success" as const, text: "Facebook connected successfully" };
    }
    if (conn === "instagram") return { kind: "success" as const, text: "Instagram connected successfully" };
    if (conn === "linkedin") return { kind: "success" as const, text: "LinkedIn connected successfully" };
    if (conn === "x") return { kind: "success" as const, text: "X connected successfully" };
    if (conn === "pinterest") return { kind: "success" as const, text: "Pinterest connected successfully" };
    const error = query.get("error");
    const connectError = connectErrorMessage(error);
    if (connectError) return { kind: "error" as const, text: connectError };
    const checkout = query.get("checkout");
    if (checkout === "success") return { kind: "success" as const, text: "Subscription activated! Welcome to ClipDash." };
    if (checkout === "canceled") return { kind: "info" as const, text: "Checkout was canceled. You can try again anytime." };
    return null;
  }, [query, accounts.facebook]);

  // A connect started during onboarding that failed belongs back there. Otherwise a leftover
  // marker is dropped, so connects started here come back here.
  useEffect(() => {
    const back = onboardingReturnPath(new URLSearchParams(window.location.search).get("error"), document.cookie);
    document.cookie = `${ONBOARDING_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
    if (back) window.location.replace(back);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = settingsTabFor(query, window.location.hash);
    if (tab) setActiveTab(tab);
  }, [query]);

  // On phones the tabs are a row that scrolls sideways: a link to a later one must not open with it out of sight.
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = tabsRef.current;
    const tab = row?.querySelector<HTMLElement>("[aria-current=page]");
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    const offset = tab.getBoundingClientRect().left - row.getBoundingClientRect().left;
    row.scrollLeft += offset - (row.clientWidth - tab.offsetWidth) / 2;
  }, [activeTab]);

  async function loadConnectedAccounts() {
    setLoading(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const user = sess.session?.user;

      setSessionEmail(user?.email ?? null);
      setUserId(user?.id ?? null);
      setCreatedAt(user?.created_at ?? null);

      if (!token) {
        window.location.href = "/login";
        return;
      }

      const res = await fetch("/api/platform-accounts", {
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok) return;

      const rows = (json.data || []) as Array<{ id?: string; provider?: string; profile_name?: string; avatar_url?: string; label?: string; needs_reconnect?: boolean }>;
      const next: Record<ProviderKey, AccountInfo[]> = {
        youtube: [],
        tiktok: [],
        instagram: [],
        facebook: [],
        linkedin: [],
        bluesky: [],
        x: [],
        pinterest: [],
      };

      for (const r of rows) {
        const p = (r.provider || "").toLowerCase() as ProviderKey;
        if (p in next && r.id) next[p].push({ id: r.id, profileName: r.profile_name, avatarUrl: r.avatar_url, label: r.label, needsReconnect: r.needs_reconnect === true });
      }

      setAccounts(next);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  const loadTeamInfo = useCallback(async () => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/team/me", {
        headers: { Authorization: `Bearer ${token}` },
      });

      const json = await res.json();
      if (json.ok) {
        setTeamRole(json.role);
        setTeamMembers(json.members ?? []);
        setTeamInvites(json.invites ?? []);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loadPlanInfo = useCallback(async () => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/team/plan", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.ok) {
        setPlan(json.plan);
        setPlanStatus(json.plan_status);
        setTrialEndsAt(json.trial_ends_at);
        setRenewalDate(json.current_period_end ?? null);
        setCancelsAt(json.cancels_at ?? null);
        setPostedCount(json.posted_count ?? 0);
        setPlanBillingInterval(json.billing_interval ?? null);
        setPlanPriceAmount(json.price_amount ?? null);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  async function handleCheckout(priceId: string) {
    setPlanLoading(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ priceId }),
      });

      const json = await res.json();
      if (json.url) {
        window.location.href = json.url;
      } else {
        alert(json.error || "Failed to start checkout");
      }
    } catch (e: any) {
      alert(e?.message || "Failed to start checkout");
    } finally {
      setPlanLoading(false);
    }
  }

  async function handleManageSubscription(flow?: "change_plan") {
    setPlanLoading(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(flow ? { flow } : {}),
      });

      const json = await res.json();
      if (json.url) {
        window.location.href = json.url;
      } else {
        alert(json.error || "Failed to open billing portal");
      }
    } catch (e: any) {
      alert(e?.message || "Failed to open billing portal");
    } finally {
      setPlanLoading(false);
    }
  }

  async function handleInvite() {
    if (!inviteEmail.trim()) return;
    setInviteLoading(true);
    setInviteError(null);
    setInviteSuccess(null);

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email: inviteEmail.trim() }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setInviteError(json.error || "Failed to send invite");
      } else {
        setInviteSuccess(
          json.email_sent === false
            ? "The invite is saved, but the email couldn't be sent. Ask them to sign in with that email address and open clipdash.org/invites to accept."
            : "Invite sent. They join your team once they accept it."
        );
        setInviteEmail("");
        loadTeamInfo();
      }
    } catch (e: any) {
      setInviteError(e?.message || "Failed");
    } finally {
      setInviteLoading(false);
    }
  }

  async function handleRemoveMember(targetUserId: string) {
    if (!confirm("Remove this member from your team?")) return;

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch(`/api/team/invite?userId=${targetUserId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) loadTeamInfo();
    } catch (e) {
      console.error(e);
    }
  }

  async function handleCancelInvite(inviteId: string) {
    if (!confirm("Cancel this invite?")) return;

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch(`/api/team/invite?inviteId=${inviteId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) loadTeamInfo();
    } catch (e) {
      console.error(e);
    }
  }

  async function handleRoleToggle(targetUserId: string, currentRole: string) {
    const newRole = currentRole === "admin" ? "member" : "admin";
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/team/role", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ userId: targetUserId, role: newRole }),
      });

      if (res.ok) loadTeamInfo();
    } catch (e) {
      console.error(e);
    }
  }

  async function connectYouTube() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        alert("Please log in first.");
        return;
      }

      const res = await fetch("/api/auth/youtube/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert("Failed to start YouTube connection. Please try again.");
        return;
      }

      window.location.href = json.url;
    } catch (e: any) {
      console.error(e);
      alert(e?.message || "Connect failed");
    }
  }

  async function connectTikTok() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        alert("Please log in first.");
        return;
      }

      const res = await fetch("/api/auth/tiktok/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert("Failed to start TikTok connection. Please try again.");
        return;
      }

      window.location.href = json.url;
    } catch (e: any) {
      console.error(e);
      alert(e?.message || "Connect failed");
    }
  }

  async function connectFacebook() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        alert("Please log in first.");
        return;
      }

      const res = await fetch("/api/auth/facebook/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert("Failed to start Facebook connection. Please try again.");
        return;
      }

      window.location.href = json.url;
    } catch (e: any) {
      console.error(e);
      alert(e?.message || "Connect failed");
    }
  }

  async function connectInstagram() {
    const notice = comingSoonNotice("instagram");
    if (notice?.blocksConnect) {
      alert(notice.long);
      return;
    }

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        alert("Please log in first.");
        return;
      }

      const res = await fetch("/api/auth/instagram/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert("Failed to start Instagram connection. Please try again.");
        return;
      }

      window.location.href = json.url;
    } catch (e: any) {
      console.error(e);
      alert(e?.message || "Connect failed");
    }
  }

  async function connectLinkedIn() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        alert("Please log in first.");
        return;
      }

      const res = await fetch("/api/auth/linkedin/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert("Failed to start LinkedIn connection. Please try again.");
        return;
      }

      window.location.href = json.url;
    } catch (e: any) {
      console.error(e);
      alert(e?.message || "Connect failed");
    }
  }

  async function connectX() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) { alert("Please log in first."); return; }
      const res = await fetch("/api/auth/x/start", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const { json } = await safeReadJson(res);
      if (!res.ok || !json?.ok || !json?.url) {
        alert(`Failed to start X connection: ${json?.error || `HTTP ${res.status}`}`);
        return;
      }
      window.location.href = json.url;
    } catch (e: any) { alert(e?.message || "Connect failed"); }
  }

  async function connectPinterest() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) { alert("Please log in first."); return; }
      const res = await fetch("/api/auth/pinterest/start", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) { alert(json?.error || "Connect failed"); return; }
      window.location.href = json.url;
    } catch (e: any) { alert(e?.message || "Connect failed"); }
  }

  const [blueskyHandle, setBlueskyHandle] = useState("");
  const [blueskyPassword, setBlueskyPassword] = useState("");
  const [blueskyConnecting, setBlueskyConnecting] = useState(false);
  const [blueskyFormOpen, setBlueskyFormOpen] = useState(false);
  const [blueskyError, setBlueskyError] = useState<string | null>(null);

  async function connectBluesky() {
    const handle = cleanBlueskyHandle(blueskyHandle);
    if (!handle || !blueskyPassword.trim()) { setBlueskyError("Handle and app password are required."); return; }
    setBlueskyConnecting(true);
    setBlueskyError(null);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) { setBlueskyError("Not logged in."); return; }
      const res = await fetch("/api/auth/bluesky/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ handle, appPassword: blueskyPassword.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) { setBlueskyError(json?.error || "Connection failed"); return; }
      setBlueskyHandle(""); setBlueskyPassword(""); setBlueskyFormOpen(false);
      loadConnectedAccounts();
    } catch (e: any) { setBlueskyError(e?.message || "Connection failed"); }
    finally { setBlueskyConnecting(false); }
  }

  async function disconnectAccount(provider: ProviderKey, accountId: string) {
    const name = PLATFORMS.find((p) => p.key === provider)?.name ?? provider;
    // The disconnect route clears YouTube's video ids, as YouTube's policy asks.
    const links = provider === "youtube" ? " The links to its videos are removed from your post history. The videos stay on YouTube." : "";
    if (!confirm(`Disconnect this ${name} account?${links}`)) return;
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      const send = async (confirmed: boolean) => {
        const res = await fetch(`/api/platform-accounts?id=${encodeURIComponent(accountId)}${confirmed ? "&confirm=1" : ""}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        const { json } = await safeReadJson(res);
        return { res, json };
      };
      let { res, json } = await send(false);
      if (res.status === 409 && json?.needs_confirm) {
        const n = Number(json.scheduled_count) || 0;
        const which = n === 1 ? "1 scheduled post uses" : n > 1 ? `${n} scheduled posts use` : "Scheduled posts use";
        if (!confirm(`${which} this account and will not publish. Disconnect anyway?`)) return;
        ({ res, json } = await send(true));
      }
      if (res.ok && json?.ok) {
        setAccounts((prev) => ({
          ...prev,
          [provider]: prev[provider].filter((a) => a.id !== accountId),
        }));
      } else {
        alert(json?.error || "The account wasn't disconnected. Please try again.");
      }
    } catch (e) {
      console.error(e);
      alert("The account wasn't disconnected. Please try again.");
    }
  }

  // Notification preferences
  const [notifPrefs, setNotifPrefs] = useState({
    notify_post_success: true,
    notify_post_failed: true,
    notify_reconnect: true,
    notify_approval_needed: true,
  });
  const [notifLoading, setNotifLoading] = useState(true);
  const [hoverSpotlightEnabled, setHoverSpotlightEnabled] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setHoverSpotlightEnabled(window.localStorage.getItem(SPOTLIGHT_DISABLED_KEY) !== "1");
    } catch {
      setHoverSpotlightEnabled(true);
    }
  }, []);

  const loadNotifPrefs = useCallback(async () => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/notifications/preferences", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.ok && json.preferences) {
        setNotifPrefs({
          notify_post_success: json.preferences.notify_post_success,
          notify_post_failed: json.preferences.notify_post_failed,
          notify_reconnect: json.preferences.notify_reconnect,
          notify_approval_needed: json.preferences.notify_approval_needed !== false,
        });
      }
    } catch {}
    setNotifLoading(false);
  }, []);

  async function updateNotifPref(key: string, value: boolean) {
    const prev = { ...notifPrefs };
    setNotifPrefs((p) => ({ ...p, [key]: value }));

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [key]: value }),
      });

      const json = await res.json();
      if (!json.ok) {
        setNotifPrefs(prev);
      }
    } catch {
      setNotifPrefs(prev);
    }
  }

  function updateHoverSpotlightPref(value: boolean) {
    setHoverSpotlightEnabled(value);
    if (typeof window === "undefined") return;

    try {
      if (value) {
        window.localStorage.removeItem(SPOTLIGHT_DISABLED_KEY);
      } else {
        window.localStorage.setItem(SPOTLIGHT_DISABLED_KEY, "1");
      }
      window.dispatchEvent(new Event(SPOTLIGHT_PREF_EVENT));
    } catch {}
  }

  // Platform defaults
  type PlatformDefaultsMap = Record<string, Record<string, any>>;
  const [platformDefaults, setPlatformDefaults] = useState<PlatformDefaultsMap>({});
  const [defaultsTab, setDefaultsTab] = useState<"youtube" | "tiktok" | "instagram">("youtube");
  const [defaultsSaving, setDefaultsSaving] = useState(false);
  const [defaultsSaved, setDefaultsSaved] = useState(false);

  const loadPlatformDefaults = useCallback(async () => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/platform-defaults", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.ok && json.defaults) {
        const map: PlatformDefaultsMap = {};
        for (const row of json.defaults) {
          map[row.platform] = row.settings || {};
        }
        setPlatformDefaults(map);
      }
    } catch {}
  }, []);

  function getDefault(platform: string, key: string, fallback: any) {
    return platformDefaults[platform]?.[key] ?? fallback;
  }

  function setDefaultField(platform: string, key: string, value: any) {
    setPlatformDefaults((prev) => ({
      ...prev,
      [platform]: { ...(prev[platform] || {}), [key]: value },
    }));
    setDefaultsSaved(false);
  }

  async function savePlatformDefault(platform: string) {
    setDefaultsSaving(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;

      await fetch("/api/platform-defaults", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ platform, settings: platformDefaults[platform] || {} }),
      });
      setDefaultsSaved(true);
      setTimeout(() => setDefaultsSaved(false), 2000);
    } catch {}
    setDefaultsSaving(false);
  }

  useEffect(() => {
    async function init() {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess.session) {
        window.location.href = "/login";
        return;
      }
      loadConnectedAccounts();
      loadTeamInfo();
      loadPlanInfo();
      loadNotifPrefs();
      loadPlatformDefaults();
    }
    init();
  }, [loadTeamInfo, loadPlanInfo, loadNotifPrefs, loadPlatformDefaults]);

  // "AI & API" is listed only when the API is turned on for this workspace (GET /api/api-keys says so).
  useEffect(() => {
    (async () => {
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/api-keys", { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json().catch(() => null);
        setApiTabEnabled(!!(json?.ok && json.data?.enabled));
      } catch {
        // the tab stays hidden
      }
    })();
  }, []);

  const connectedCount = Object.values(accounts).filter((arr) => arr.length > 0).length;

  async function saveAccountName(acctId: string, name: string) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    await fetch("/api/platform-accounts", {
      method: "PATCH",
      headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: acctId, label: name }),
    });
    setAccounts((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next) as ProviderKey[]) {
        next[key] = next[key].map((a) => a.id === acctId ? { ...a, label: name.trim() || undefined } : a);
      }
      return next;
    });
    setEditingName(null);
  }

  // Recommended post times based on cross-platform engagement research
  const RECOMMENDED_TIMES = [
    { time: "09:00", label: "9:00 AM", note: "Morning check-in", days: [true,true,true,true,true,false,false] },
    { time: "12:00", label: "12:00 PM", note: "Lunch break",     days: [true,true,true,true,true,false,false] },
    { time: "15:00", label: "3:00 PM",  note: "Afternoon peak",  days: [true,true,true,true,true,true,true] },
    { time: "19:00", label: "7:00 PM",  note: "Evening prime",   days: [true,true,true,true,true,true,true] },
  ];

  // Load queue when Queue tab is opened
  useEffect(() => {
    if (activeTab !== "queue" || queueLoaded || queueLoadFailed) return;
    (async () => {
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/queue", { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json().catch(() => null);
        // Without the saved times nothing may be edited: every change saves the whole schedule.
        if (!res.ok || !json?.ok) { setQueueLoadFailed(true); return; }
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (json.schedule) {
          setQueueSchedule({ slots: json.schedule.slots || [], randomize: !!json.schedule.randomize, timezone: json.schedule.timezone || tz });
        } else {
          // First time setup — pre-populate with recommended times and save
          const defaultSlots = RECOMMENDED_TIMES.map(r => ({ id: crypto.randomUUID(), time: r.time, days: r.days }));
          const defaults = { slots: defaultSlots, randomize: false, timezone: tz };
          setQueueSchedule(defaults);
          await fetch("/api/queue", { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(defaults) });
        }
        setQueueLoaded(true);
      } catch {
        setQueueLoadFailed(true);
      }
    })();
  }, [activeTab, queueLoaded, queueLoadFailed]);

  async function saveQueueSchedule(updated: QueueScheduleConfig) {
    try {
      setQueueSaving(true);
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      await fetch("/api/queue", { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(updated) });
    } catch {} finally { setQueueSaving(false); }
  }

  function addQueueSlot() {
    if (!newSlotTime || queueSchedule.slots.find(s => s.time === newSlotTime)) return;
    const updated: QueueScheduleConfig = { ...queueSchedule, slots: [...queueSchedule.slots, { id: crypto.randomUUID(), time: newSlotTime, days: [true, true, true, true, true, true, true] }].sort((a, b) => a.time.localeCompare(b.time)) };
    setQueueSchedule(updated); saveQueueSchedule(updated);
  }

  function removeQueueSlot(id: string) {
    const updated: QueueScheduleConfig = { ...queueSchedule, slots: queueSchedule.slots.filter(s => s.id !== id) };
    setQueueSchedule(updated); saveQueueSchedule(updated);
  }

  function toggleQueueDay(slotId: string, dayIdx: number) {
    const updated: QueueScheduleConfig = { ...queueSchedule, slots: queueSchedule.slots.map(s => s.id === slotId ? { ...s, days: s.days.map((v, i) => i === dayIdx ? !v : v) } : s) };
    setQueueSchedule(updated); saveQueueSchedule(updated);
  }

  function toggleQueueRandomize() {
    const updated: QueueScheduleConfig = { ...queueSchedule, randomize: !queueSchedule.randomize };
    setQueueSchedule(updated); saveQueueSchedule(updated);
  }

  function formatQueueTime(t: string) {
    const [h, m] = t.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
  }


  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-x-clip">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-6xl px-6 pt-10 pb-16">
        {/* Header */}
        <div className="flex items-center gap-3 mb-2">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
            <p className="text-sm text-white/60">Manage your account and preferences</p>
          </div>
        </div>

        {/* Banner */}
        {banner && (
          <div role={banner.kind === "error" ? "alert" : "status"} className={`mt-6 rounded-xl px-4 py-3 text-sm ${banner.kind === "error" ? "border border-red-500/20 bg-red-500/10 text-red-400" : banner.kind === "warning" ? "border border-amber-500/20 bg-amber-500/10 text-amber-300" : "border border-emerald-500/20 bg-emerald-500/10 text-emerald-400"}`}>
            {banner.text}
          </div>
        )}

        {/* On every other tab too: a failed payment stops scheduling */}
        {planStatus === "past_due" && activeTab !== "subscription" && (
          <PastDueBanner isOwner={teamRole === "owner"} className="mt-6" />
        )}

        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside ref={tabsRef} className="flex h-fit gap-1 overflow-x-auto lg:block rounded-3xl border border-white/10 bg-white/[0.03] p-2 shadow-[0_20px_70px_rgba(2,6,23,0.45)] lg:sticky lg:top-8">
            {SETTINGS_TABS.filter((tab) => tab.id !== "api" || apiTabEnabled).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (typeof window !== "undefined") {
                    const url = new URL(window.location.href);
                    url.searchParams.set("tab", tab.id);
                    window.history.replaceState({}, "", url.toString());
                  }
                }}
                aria-current={activeTab === tab.id ? "page" : undefined}
                className={`shrink-0 whitespace-nowrap rounded-2xl px-4 py-3 text-left transition-colors lg:w-full lg:whitespace-normal ${
                  activeTab === tab.id
                    ? "bg-white/10 text-white"
                    : "text-white/75 hover:bg-white/5 hover:text-white/90"
                }`}
              >
                <div className="text-sm font-medium">{tab.label}</div>
                <div className="hidden text-xs text-white/60 lg:block">{tab.subtitle}</div>
              </button>
            ))}
            <a
              href="/support"
              className="block shrink-0 whitespace-nowrap rounded-2xl px-4 py-3 text-left transition-colors text-white/75 hover:bg-white/5 hover:text-white/90 lg:w-full lg:whitespace-normal"
            >
              <div className="text-sm font-medium">Support</div>
              <div className="hidden text-xs text-white/60 lg:block">Help & tickets</div>
            </a>
          </aside>

          <div>

        {activeTab === "account" && (
        <section className="mt-0">
          <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider mb-4">Account</h2>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] divide-y divide-white/5">
            <div className="p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm text-white/60">Email</div>
                  <div className="mt-1 font-medium break-all">{sessionEmail || "—"}</div>
                </div>
                <button
                  disabled
                  className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/40 cursor-not-allowed"
                >
                  Change
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-white/60">Password</div>
                  <div className="mt-1 text-white/60">••••••••••••</div>
                </div>
                <button
                  onClick={async () => {
                    if (!sessionEmail) return;
                    const origin = typeof window !== "undefined" ? window.location.origin : "";
                    const { error } = await supabase.auth.resetPasswordForEmail(sessionEmail, {
                      redirectTo: `${origin}/auth/callback?next=/reset-password`,
                    });
                    if (error) {
                      alert(error.message);
                    } else {
                      alert("Check your email for a password reset link.");
                    }
                  }}
                  className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 hover:bg-white/10 transition-colors"
                >
                  Reset
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-white/60">Member since</div>
                  <div className="mt-1 text-white/60">
                    {createdAt
                      ? new Date(createdAt).toLocaleDateString(undefined, {
                          month: "long",
                          day: "numeric",
                          year: "numeric",
                        })
                      : "—"}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        )}

        {activeTab === "subscription" && (
        <section className="mt-0 space-y-4">
          <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider">Subscription</h2>

          {/* Past due warning */}
          {planStatus === "past_due" && <PastDueBanner isOwner={teamRole === "owner"} />}

          {/* No plan — show plan picker */}
          {(plan === "none" && planStatus !== "canceled") && (
            <div>
              {/* Billing period toggle */}
              <div className="flex justify-center mb-5">
                <div className="flex rounded-full border border-white/10 bg-white/[0.03] p-0.5 text-sm">
                  <button
                    aria-pressed={billingPeriod === "monthly"}
                    onClick={() => setBillingPeriod("monthly")}
                    className={`rounded-full px-4 py-1.5 font-medium transition-colors ${billingPeriod === "monthly" ? "bg-white text-black" : "text-white/60 hover:text-white/90"}`}
                  >
                    Monthly
                  </button>
                  <button
                    aria-pressed={billingPeriod === "annual"}
                    onClick={() => setBillingPeriod("annual")}
                    className={`rounded-full px-4 py-1.5 font-medium transition-colors ${billingPeriod === "annual" ? "bg-white text-black" : "text-white/60 hover:text-white/90"}`}
                  >
                    Annual <span className={`ml-1 text-xs font-semibold ${billingPeriod === "annual" ? "text-emerald-600" : "text-emerald-400"}`}>Save 17%</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-blue-500/30 bg-blue-500/[0.04] p-6 flex flex-col relative">
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-blue-500 to-purple-500 px-3 py-0.5 text-xs font-semibold">
                    Most Popular
                  </div>
                  <h3 className="text-lg font-semibold">Creator</h3>
                  <div className="mt-2 mb-4">
                    {billingPeriod === "annual" ? (
                      <>
                        <span className="text-3xl font-bold">$8.17</span>
                        <span className="text-white/60 text-sm ml-1">/month</span>
                        <div className="text-xs text-white/60 mt-0.5">$98 billed annually</div>
                      </>
                    ) : (
                      <>
                        <span className="text-3xl font-bold">$9.99</span>
                        <span className="text-white/60 text-sm ml-1">/month</span>
                      </>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm text-white/60 mb-6 flex-1">
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400 shrink-0" weight="bold" />Unlimited uploads</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400 shrink-0" weight="bold" />All 8 platforms</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400 shrink-0" weight="bold" />25 GB storage</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400 shrink-0" weight="bold" />1 team member (solo)</li>
                  </ul>
                  <button
                    onClick={() => handleCheckout(billingPeriod === "annual" ? (process.env.NEXT_PUBLIC_STRIPE_CREATOR_ANNUAL_PRICE_ID || "") : (process.env.NEXT_PUBLIC_STRIPE_CREATOR_PRICE_ID || ""))}
                    disabled={planLoading}
                    className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-50"
                  >
                    {planLoading ? "Loading..." : isResubscribe ? "Subscribe — Creator" : "Start 7-day free trial"}
                  </button>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 flex flex-col">
                  <h3 className="text-lg font-semibold">Team</h3>
                  <div className="mt-2 mb-4">
                    {billingPeriod === "annual" ? (
                      <>
                        <span className="text-3xl font-bold">$16.58</span>
                        <span className="text-white/60 text-sm ml-1">/month</span>
                        <div className="text-xs text-white/60 mt-0.5">$199 billed annually</div>
                      </>
                    ) : (
                      <>
                        <span className="text-3xl font-bold">$19.99</span>
                        <span className="text-white/60 text-sm ml-1">/month</span>
                      </>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm text-white/60 mb-6 flex-1">
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-white/30 shrink-0" weight="bold" />Unlimited uploads</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-white/30 shrink-0" weight="bold" />All 8 platforms</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-white/30 shrink-0" weight="bold" />50 GB storage</li>
                    <li className="flex items-center gap-2"><Check className="w-4 h-4 text-white/30 shrink-0" weight="bold" />Up to 5 team members</li>
                  </ul>
                  <button
                    onClick={() => handleCheckout(billingPeriod === "annual" ? (process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID || "") : (process.env.NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID || ""))}
                    disabled={planLoading}
                    className="rounded-full border border-white/10 bg-white/5 px-6 py-3 text-sm font-semibold text-white/70 hover:bg-white/10 transition-colors disabled:opacity-50"
                  >
                    {planLoading ? "Loading..." : isResubscribe ? "Subscribe — Team" : "Start 7-day free trial"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Active or trialing plan */}
          {(planStatus === "trialing" || planStatus === "active") && (() => {
            const timeSavedHrs = Math.round((postedCount * 5) / 60 * 10) / 10;
            const isAnnual = planBillingInterval === "year";
            const planPrice = planPriceAmount != null
              ? `$${(planPriceAmount / 100).toFixed(2).replace(/\.00$/, "")}`
              : plan === "team" ? (isAnnual ? "$199" : "$19.99") : (isAnnual ? "$98" : "$9.99");
            const planPriceLabel = isAnnual ? `${planPrice}/yr` : `${planPrice}/month`;
            const planStorage = plan === "team" ? "50 GB" : "25 GB";
            const isTrialing = planStatus === "trialing";
            const nextDate = cancelsAt ?? (isTrialing ? trialEndsAt : null) ?? renewalDate;
            const dateStr = nextDate
              ? new Date(nextDate).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })
              : null;
            return (
              <div className="space-y-3">
                {/* Plan header card */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <div className={`rounded-full p-2 ${isTrialing ? "bg-amber-500/10" : "bg-emerald-500/10"}`}>
                        {isTrialing ? (
                          <Clock className="w-4 h-4 text-amber-400" weight="duotone" />
                        ) : (
                          <Check className="w-4 h-4 text-emerald-400" weight="bold" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{plan === "creator" ? "Creator" : plan === "team" ? "Team" : "Creator"} Plan</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${isTrialing ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"}`}>
                            {isTrialing ? "Trial" : "Active"}
                          </span>
                        </div>
                        <div className="mt-0.5 text-sm text-white/60">
                          {planPriceLabel}
                          {dateStr && (
                            <span className="ml-2 text-white/25">·</span>
                          )}
                          {dateStr && (
                            <span className="ml-2">{cancelsAt ? "Ends on" : isTrialing ? "Trial ends" : "Renews"} {dateStr}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    {teamRole === "owner" && (
                      <div className="flex shrink-0 items-center gap-2">
                        {plan === "creator" && (
                          <button
                            onClick={() => handleManageSubscription("change_plan")}
                            disabled={planLoading}
                            className="rounded-full border border-violet-400/30 bg-violet-500/15 px-4 py-1.5 text-xs font-medium text-violet-100 hover:bg-violet-500/25 transition-colors disabled:opacity-50"
                          >
                            Upgrade to Team
                          </button>
                        )}
                        <button
                          onClick={() => handleManageSubscription()}
                          disabled={planLoading}
                          className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-medium text-white/60 hover:bg-white/10 hover:text-white/80 transition-colors disabled:opacity-50"
                        >
                          {planLoading ? "Loading..." : "Manage"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Cancellation pending */}
                {cancelsAt && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
                    <p>
                      Your plan is canceled and ends on {dateStr}. You can keep using it until then.
                      {teamRole !== "owner" && " The team owner can resume it."}
                    </p>
                    {teamRole === "owner" && (
                      <button
                        type="button"
                        onClick={() => handleManageSubscription()}
                        disabled={planLoading}
                        className="shrink-0 rounded-full bg-amber-400 px-4 py-1.5 text-xs font-semibold text-black transition-colors hover:bg-amber-300 disabled:opacity-50"
                      >
                        {planLoading ? "Opening..." : "Resume plan"}
                      </button>
                    )}
                  </div>
                )}

                {/* Stats grid */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                    <p className="text-2xl font-semibold text-white">{postedCount}</p>
                    <p className="mt-0.5 text-xs text-white/60">Posts published</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                    <p className="text-2xl font-semibold text-blue-300">{connectedCount}</p>
                    <p className="mt-0.5 text-xs text-white/60">Platforms active</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                    <p className="text-2xl font-semibold text-purple-300">{timeSavedHrs}h</p>
                    <p className="mt-0.5 text-xs text-white/60">Est. time saved</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                    <p className="text-2xl font-semibold text-white/80">{planStorage}</p>
                    <p className="mt-0.5 text-xs text-white/60">Storage included</p>
                  </div>
                </div>

                {/* Retention nudge */}
                {postedCount > 0 && (
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 flex items-start gap-3">
                    <ChartBar className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" weight="duotone" />
                    <p className="text-sm text-white/60">
                      You&apos;ve published <span className="text-white/80 font-medium">{postedCount} post{postedCount !== 1 ? "s" : ""}</span> across <span className="text-white/80 font-medium">{connectedCount} platform{connectedCount !== 1 ? "s" : ""}</span> with Clip Dash — saving an estimated <span className="text-emerald-400 font-medium">{timeSavedHrs} hours</span> of manual work.
                    </p>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Canceled */}
          {planStatus === "canceled" && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="rounded-full bg-red-500/10 p-2">
                    <XIcon className="w-4 h-4 text-red-400" weight="bold" />
                  </div>
                  <div>
                    <div className="font-medium">Plan Canceled</div>
                    <div className="text-sm text-white/60 mt-0.5">Subscribe to continue scheduling posts</div>
                  </div>
                </div>
                <button
                  onClick={() => { setPlan("none"); setPlanStatus("inactive"); setIsResubscribe(true); }}
                  className="rounded-full bg-white px-4 py-2 text-sm font-medium text-black hover:bg-white/90 transition-colors"
                >
                  Re-subscribe
                </button>
              </div>
            </div>
          )}
        </section>
        )}

        {activeTab === "connected" && (
        <section className="mt-0">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider">Connected Accounts</h2>
            <button onClick={loadConnectedAccounts} className="text-xs text-white/60 hover:text-white/90 transition-colors">
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
          <div className="space-y-2">
            {visiblePlatforms.map((platform) => {
              const accts = accounts[platform.key];
              const isConnected = accts.length > 0;
              const connectFns: Partial<Record<ProviderKey, () => void>> = {
                youtube: connectYouTube,
                tiktok: connectTikTok,
                facebook: connectFacebook,
                instagram: connectInstagram,
                linkedin: connectLinkedIn,
                x: connectX,
                pinterest: connectPinterest,
              };
              const connectFn = connectFns[platform.key];
              const canManage = teamRole === "owner" || teamRole === "admin";
              const reconnectCount = accts.filter((a) => a.needsReconnect).length;
              return (
                <div key={platform.key} className={`rounded-2xl border transition-colors ${isConnected ? "border-white/[0.09] bg-white/[0.025]" : "border-white/[0.06] bg-white/[0.015]"}`}>
                  {/* Platform header row */}
                  <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className={`rounded-xl p-2 ${isConnected ? "bg-white/[0.08] text-white" : "bg-white/[0.04] text-white/60"}`}>
                        {platform.icon}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={`text-sm font-medium ${isConnected ? "text-white/90" : "text-white/60"}`}>{platform.name}</span>
                          <a
                            href={`/platforms/${platform.key}`}
                            title={`Learn more about ${platform.name}`}
                            className="text-white/60 hover:text-white/90 transition-colors"
                          >
                            <ArrowSquareOut className="w-3.5 h-3.5" weight="bold" />
                          </a>
                          {reconnectCount > 0 && accts.length === 1 ? null : isConnected && (
                            <span className="rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                              {accts.length > 1 ? `${accts.length} accounts` : "Connected"}
                            </span>
                          )}
                          <ComingSoonBadge provider={platform.key} />
                        </div>
                        {!isConnected && (
                          <p className="text-xs text-white/60 mt-0.5">{platform.description}</p>
                        )}
                      </div>
                    </div>
                    {canManage && platform.key !== "bluesky" && connectFn && (
                      <button
                        onClick={connectFn}
                        className="shrink-0 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-white/55 hover:bg-white/[0.08] hover:text-white/80 transition-colors"
                      >
                        {isConnected ? "+ Add account" : "Connect"}
                      </button>
                    )}
                  </div>

                  <ComingSoonNote provider={platform.key} className="mx-4 mb-3.5" />
                  {platform.key === "youtube" && canManage && (
                    <p className="mx-4 mb-3.5 text-xs text-white/60">
                      By connecting YouTube you agree to the{" "}
                      <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" className="text-white/55 underline underline-offset-2">YouTube Terms of Service</a>.
                    </p>
                  )}

                  {/* Connected account rows */}
                  {accts.length > 0 && (
                    <div className="border-t border-white/[0.06] divide-y divide-white/[0.04]">
                      {accts.map((acct) => (
                        <div key={acct.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            {/* Avatar */}
                            <div className="relative w-8 h-8 shrink-0">
                              <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold text-white/60">
                                {(acct.profileName || acct.label || "?")[0].toUpperCase()}
                              </div>
                              {proxiedAvatar(acct.avatarUrl) && (
                                <img
                                  src={proxiedAvatar(acct.avatarUrl)!}
                                  alt=""
                                  onError={(e) => { e.currentTarget.style.display = "none"; }}
                                  className="absolute inset-0 w-8 h-8 rounded-full object-cover"
                                />
                              )}
                            </div>
                            {/* Name / edit */}
                            {editingName?.id === acct.id ? (
                              <form onSubmit={(e) => { e.preventDefault(); saveAccountName(acct.id, editingName.value); }} className="flex items-center gap-2">
                                <input
                                  autoFocus
                                  aria-label="Display name"
                                  value={editingName.value}
                                  onChange={(e) => setEditingName({ id: acct.id, value: e.target.value })}
                                  onBlur={() => { if (editingName.value.trim()) saveAccountName(acct.id, editingName.value); else setEditingName(null); }}
                                  placeholder="Display name"
                                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-sm text-white placeholder-white/50 outline-none focus:border-blue-400/40 w-40"
                                />
                                <button type="submit" className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Save</button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setEditingName({ id: acct.id, value: acct.label || acct.profileName || "" })}
                                className="group flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere] text-sm text-white/70 hover:text-white/90 transition-colors text-left"
                              >
                                {acct.label || acct.profileName || <span className="text-white/60 italic text-xs">Add display name</span>}
                                <PencilSimple className="w-3 h-3 shrink-0 text-white/20 group-hover:text-white/40 transition-colors" weight="bold" />
                              </button>
                            )}
                            {acct.needsReconnect && (
                              <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                                Reconnect needed
                              </span>
                            )}
                          </div>
                          {canManage && (
                            <div className="flex shrink-0 items-center gap-2">
                              {acct.needsReconnect && (
                                <button
                                  type="button"
                                  onClick={() => (platform.key === "bluesky" ? setBlueskyFormOpen(true) : connectFn?.())}
                                  className="rounded-full bg-amber-400 px-3 py-1 text-xs font-semibold text-black transition-colors hover:bg-amber-300"
                                >
                                  Reconnect
                                </button>
                              )}
                              <button
                                onClick={() => disconnectAccount(platform.key, acct.id)}
                                className="rounded-full border border-white/[0.08] bg-transparent px-3 py-1 text-xs text-white/60 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400 transition-colors"
                              >
                                Disconnect
                              </button>
                            </div>
                          )}
                          {acct.needsReconnect && (
                            <p className="w-full text-xs text-amber-200/80">
                              {canManage
                                ? "Click Reconnect and sign in to the same account. Do not disconnect it first, or its scheduled posts will not publish."
                                : "Ask the team owner or an admin to reconnect this account."}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Bluesky form */}
                  {platform.key === "bluesky" && canManage && (
                    <div className={`${isConnected ? "border-t border-white/[0.06]" : ""} px-4 py-3`}>
                      {isConnected ? (
                        <details className="group" open={blueskyFormOpen} onToggle={(e) => setBlueskyFormOpen(e.currentTarget.open)}>
                          <summary className="cursor-pointer text-xs text-white/60 hover:text-white/90 transition-colors list-none flex items-center gap-1">
                            <Plus className="w-3 h-3" weight="bold" />
                            Add or reconnect a Bluesky account
                          </summary>
                          <div className="mt-3 space-y-2">
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input type="text" aria-label="Bluesky handle" placeholder="you.bsky.social" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={blueskyHandle} onChange={(e) => setBlueskyHandle(e.target.value)} className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-sm text-white placeholder-white/50 focus:outline-none focus:border-white/20" />
                              <input type="password" aria-label="Bluesky app password" placeholder="App password" value={blueskyPassword} onChange={(e) => setBlueskyPassword(e.target.value)} className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-sm text-white placeholder-white/50 focus:outline-none focus:border-white/20" />
                              <button onClick={connectBluesky} disabled={blueskyConnecting} className="rounded-xl bg-white/10 px-4 py-2 text-sm text-white/80 hover:bg-white/15 transition-colors disabled:opacity-50 whitespace-nowrap">{blueskyConnecting ? "Connecting…" : "Connect"}</button>
                            </div>
                            {blueskyError && <p role="alert" className="text-xs text-red-400">{blueskyError}</p>}
                          </div>
                        </details>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-xs text-white/60">
                            Create an app password at{" "}
                            <a href="https://bsky.app/settings/app-passwords" target="_blank" rel="noopener noreferrer" className="text-white/55 underline underline-offset-2">bsky.app → Settings → App Passwords</a>
                          </p>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input type="text" aria-label="Bluesky handle" placeholder="you.bsky.social" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={blueskyHandle} onChange={(e) => setBlueskyHandle(e.target.value)} className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-sm text-white placeholder-white/50 focus:outline-none focus:border-white/20" />
                            <input type="password" aria-label="Bluesky app password" placeholder="App password" value={blueskyPassword} onChange={(e) => setBlueskyPassword(e.target.value)} className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-sm text-white placeholder-white/50 focus:outline-none focus:border-white/20" />
                            <button onClick={connectBluesky} disabled={blueskyConnecting} className="rounded-xl bg-white/10 px-4 py-2 text-sm text-white/80 hover:bg-white/15 transition-colors disabled:opacity-50 whitespace-nowrap">{blueskyConnecting ? "Connecting…" : "Connect"}</button>
                          </div>
                          {blueskyError && <p role="alert" className="text-xs text-red-400">{blueskyError}</p>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        )}

        {activeTab === "team" && (
        <section className="mt-0 space-y-5">
          {/* Section header */}
          <div>
            <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider">Team Members</h2>
            <p className="text-xs text-white/60 mt-1">
              {teamMembers.length} member{teamMembers.length !== 1 ? "s" : ""}
              {teamInvites.length > 0 && ` · ${teamInvites.length} pending invite${teamInvites.length !== 1 ? "s" : ""}`}
              {plan === "team" ? " · Team plan (up to 5)" : ""}
            </p>
          </div>

          {/* Members */}
          <div className="space-y-2">
            {teamMembers.map((member) => (
              <div key={member.userId} className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500/30 to-purple-500/30 border border-white/10 flex items-center justify-center text-sm font-semibold text-white/60 shrink-0">
                  {(member.email ?? "?")[0].toUpperCase()}
                </div>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-sm font-medium text-white/85 truncate">{member.email ?? "Unknown"}</p>
                  <p className="text-xs text-white/60 mt-0.5">
                    Joined {new Date(member.joinedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                  </p>
                </div>
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border shrink-0 ${
                  member.role === "owner"
                    ? "border-white/20 bg-white/[0.07] text-white/60"
                    : member.role === "admin"
                    ? "border-blue-400/30 bg-blue-400/10 text-blue-300"
                    : "border-white/10 bg-white/[0.04] text-white/60"
                }`}>
                  {member.role === "owner" ? "Owner" : member.role === "admin" ? "Admin" : "Member"}
                </span>
                {teamRole === "owner" && member.role !== "owner" && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleRoleToggle(member.userId, member.role)}
                      className="text-xs text-white/60 hover:text-white/90 border border-white/10 bg-white/[0.04] hover:bg-white/10 rounded-full px-2.5 py-1 transition-colors"
                    >
                      {member.role === "admin" ? "Demote" : "Promote"}
                    </button>
                    <button
                      onClick={() => handleRemoveMember(member.userId)}
                      className="text-xs text-red-400 hover:text-red-300 border border-red-500/10 bg-red-500/[0.04] hover:bg-red-500/10 rounded-full px-2.5 py-1 transition-colors"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Pending invites */}
          {teamInvites.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-wider text-white/60 px-1">Pending Invites</p>
              {teamInvites.map((invite) => (
                <div key={invite.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-400/[0.12] bg-amber-400/[0.03] px-4 py-3">
                  <div className="w-8 h-8 rounded-full border border-dashed border-white/15 bg-white/[0.02] flex items-center justify-center shrink-0">
                    <CreditCard className="w-3.5 h-3.5 text-white/20" weight="duotone" />
                  </div>
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="text-sm text-white/55 truncate">{invite.email}</p>
                    <p className="text-xs text-amber-400/80 mt-0.5">
                      Waiting for them to accept · Sent {new Date(invite.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </p>
                  </div>
                  <span className="text-[11px] border border-amber-400/20 bg-amber-400/[0.08] text-amber-300/80 rounded-full px-2 py-0.5 shrink-0">
                    Pending
                  </span>
                  {teamRole === "owner" && (
                    <button
                      onClick={() => handleCancelInvite(invite.id)}
                      className="text-xs text-white/60 hover:text-white/90 border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] rounded-full px-2.5 py-1 transition-colors shrink-0"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Leaving is done on the Invites page */}
          {(teamRole === "member" || teamRole === "admin") && (
            <Link href="/invites" className="inline-block text-sm text-white/60 underline underline-offset-2 transition-colors hover:text-white/90">
              Leave team
            </Link>
          )}

          {/* Invite form (owner only) */}
          {teamRole === "owner" && (
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-4">
              <p className="text-xs font-medium text-white/60 uppercase tracking-wider">Invite a teammate</p>
              <p className="mt-1 mb-3 text-xs text-white/60">We email them a link. They join your team only when they accept the invite, so it stays pending until then.</p>
              <div className="flex items-center gap-2">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => {
                    setInviteEmail(e.target.value);
                    setInviteError(null);
                    setInviteSuccess(null);
                  }}
                  placeholder="colleague@example.com"
                  aria-label="Teammate's email"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white placeholder-white/50 outline-none focus:border-white/20 transition-colors"
                  onKeyDown={(e) => e.key === "Enter" && handleInvite()}
                />
                <button
                  onClick={handleInvite}
                  disabled={inviteLoading || !inviteEmail.trim()}
                  className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-40 shrink-0"
                >
                  {inviteLoading ? "Sending…" : "Invite"}
                </button>
              </div>
              {inviteError && <p role="alert" className="text-xs text-red-400 mt-2">{inviteError}</p>}
              {inviteSuccess && <p role="status" className="text-xs text-emerald-400 mt-2">{inviteSuccess}</p>}
            </div>
          )}
        </section>
        )}

        {activeTab === "notifications" && (
        <section className="mt-0">
          <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider mb-4">Notifications</h2>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] divide-y divide-white/5">
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Background hover spotlight</div>
                  <div className="text-sm text-white/60 mt-0.5">Light up the dark background as your mouse moves</div>
                </div>
                <button
                  role="switch"
                  aria-checked={hoverSpotlightEnabled}
                  aria-label="Background hover spotlight"
                  onClick={() => updateHoverSpotlightPref(!hoverSpotlightEnabled)}
                  className={`relative w-11 h-6 rounded-full transition-colors ${hoverSpotlightEnabled ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${hoverSpotlightEnabled ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Post uploaded successfully</div>
                  <div className="text-sm text-white/60 mt-0.5">Get emailed when your post goes live</div>
                </div>
                <button
                  role="switch"
                  aria-checked={notifPrefs.notify_post_success}
                  aria-label="Post uploaded successfully"
                  onClick={() => updateNotifPref("notify_post_success", !notifPrefs.notify_post_success)}
                  disabled={notifLoading}
                  className={`relative w-11 h-6 rounded-full transition-colors ${notifPrefs.notify_post_success ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${notifPrefs.notify_post_success ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Post failed to upload</div>
                  <div className="text-sm text-white/60 mt-0.5">Get emailed when an upload fails</div>
                </div>
                <button
                  role="switch"
                  aria-checked={notifPrefs.notify_post_failed}
                  aria-label="Post failed to upload"
                  onClick={() => updateNotifPref("notify_post_failed", !notifPrefs.notify_post_failed)}
                  disabled={notifLoading}
                  className={`relative w-11 h-6 rounded-full transition-colors ${notifPrefs.notify_post_failed ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${notifPrefs.notify_post_failed ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Platform needs reconnection</div>
                  <div className="text-sm text-white/60 mt-0.5">Get emailed when a platform account expires</div>
                </div>
                <button
                  role="switch"
                  aria-checked={notifPrefs.notify_reconnect}
                  aria-label="Platform needs reconnection"
                  onClick={() => updateNotifPref("notify_reconnect", !notifPrefs.notify_reconnect)}
                  disabled={notifLoading}
                  className={`relative w-11 h-6 rounded-full transition-colors ${notifPrefs.notify_reconnect ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${notifPrefs.notify_reconnect ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
            {apiTabEnabled && (
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Post needs your approval</div>
                  <div className="text-sm text-white/60 mt-0.5">Get emailed when an API key or AI app prepares a post for you to approve</div>
                </div>
                <button
                  role="switch"
                  aria-checked={notifPrefs.notify_approval_needed}
                  aria-label="Post needs your approval"
                  onClick={() => updateNotifPref("notify_approval_needed", !notifPrefs.notify_approval_needed)}
                  disabled={notifLoading}
                  className={`relative w-11 h-6 rounded-full transition-colors ${notifPrefs.notify_approval_needed ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${notifPrefs.notify_approval_needed ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
            )}
          </div>
        </section>
        )}

        {activeTab === "defaults" && (
        <section className="mt-0">
          <h2 className="text-sm font-medium text-white/60 uppercase tracking-wider mb-4">Upload Defaults</h2>
          <p className="text-sm text-white/60 mb-4">Set default settings per platform. These will auto-fill when you create a new upload.</p>

          {/* Platform tabs */}
          <div className="flex gap-2 mb-4">
            {(["youtube", "tiktok", "instagram"] as const).map((p) => (
              <button
                key={p}
                aria-pressed={defaultsTab === p}
                onClick={() => setDefaultsTab(p)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  defaultsTab === p
                    ? "bg-white/10 border border-white/20 text-white"
                    : "bg-white/[0.03] border border-white/10 text-white/60 hover:text-white/90"
                }`}
              >
                {p === "youtube" ? "YouTube" : p === "tiktok" ? "TikTok" : "Instagram"}
              </button>
            ))}
          </div>

          <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] p-5">
            {/* YouTube defaults */}
            {defaultsTab === "youtube" && (
              <div className="space-y-4">
                <div>
                  <label htmlFor="default-yt-category" className="block text-sm text-white/60 mb-1.5">Category</label>
                  <select
                    id="default-yt-category"
                    value={getDefault("youtube", "category", "gaming")}
                    onChange={(e) => setDefaultField("youtube", "category", e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-white/20"
                  >
                    <option value="gaming" className="bg-neutral-900">Gaming</option>
                    <option value="entertainment" className="bg-neutral-900">Entertainment</option>
                    <option value="education" className="bg-neutral-900">Education</option>
                    <option value="music" className="bg-neutral-900">Music</option>
                    <option value="sports" className="bg-neutral-900">Sports</option>
                    <option value="news" className="bg-neutral-900">News & Politics</option>
                    <option value="howto" className="bg-neutral-900">How-to & Style</option>
                    <option value="travel" className="bg-neutral-900">Travel & Events</option>
                    <option value="autos" className="bg-neutral-900">Autos & Vehicles</option>
                    <option value="pets" className="bg-neutral-900">Pets & Animals</option>
                    <option value="comedy" className="bg-neutral-900">Comedy</option>
                    <option value="film" className="bg-neutral-900">Film & Animation</option>
                    <option value="science" className="bg-neutral-900">Science & Technology</option>
                    <option value="nonprofit" className="bg-neutral-900">Nonprofits & Activism</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="default-yt-visibility" className="block text-sm text-white/60 mb-1.5">Visibility</label>
                  <select
                    id="default-yt-visibility"
                    value={getDefault("youtube", "visibility", "private")}
                    onChange={(e) => setDefaultField("youtube", "visibility", e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-white/20"
                  >
                    <option value="private" className="bg-neutral-900">Private</option>
                    <option value="unlisted" className="bg-neutral-900">Unlisted</option>
                    <option value="public" className="bg-neutral-900">Public</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="default-yt-language" className="block text-sm text-white/60 mb-1.5">Video language</label>
                  <select
                    id="default-yt-language"
                    value={getDefault("youtube", "language", "")}
                    onChange={(e) => setDefaultField("youtube", "language", e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-white/20"
                  >
                    <option value="" className="bg-neutral-900">Not set</option>
                    {YOUTUBE_LANGUAGES.map((l) => (<option key={l.value} value={l.value} className="bg-neutral-900">{l.label}</option>))}
                  </select>
                </div>
                <div>
                  <label htmlFor="default-yt-tags" className="block text-sm text-white/60 mb-1.5">Tags</label>
                  <input
                    id="default-yt-tags"
                    type="text"
                    value={getDefault("youtube", "tags", "")}
                    onChange={(e) => setDefaultField("youtube", "tags", e.target.value)}
                    placeholder="Comma-separated, e.g. warzone, gaming highlights"
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/50 outline-none focus:border-white/20"
                  />
                  <p className="mt-1 text-xs text-white/60">Filled in on every new YouTube post (Shorts too). YouTube Studio&apos;s own upload defaults don&apos;t apply to videos posted through Clip Dash, so set them here.</p>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm">Notify subscribers</span>
                  <button
                    onClick={() => setDefaultField("youtube", "notifySubscribers", !getDefault("youtube", "notifySubscribers", true))}
                    className={`relative w-11 h-6 rounded-full transition-colors ${getDefault("youtube", "notifySubscribers", true) ? "bg-emerald-500" : "bg-white/10"}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${getDefault("youtube", "notifySubscribers", true) ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm">Allow embedding</span>
                  <button
                    onClick={() => setDefaultField("youtube", "allowEmbedding", !getDefault("youtube", "allowEmbedding", true))}
                    className={`relative w-11 h-6 rounded-full transition-colors ${getDefault("youtube", "allowEmbedding", true) ? "bg-emerald-500" : "bg-white/10"}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${getDefault("youtube", "allowEmbedding", true) ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm">Made for kids</span>
                  <button
                    onClick={() => setDefaultField("youtube", "madeForKids", !getDefault("youtube", "madeForKids", false))}
                    className={`relative w-11 h-6 rounded-full transition-colors ${getDefault("youtube", "madeForKids", false) ? "bg-emerald-500" : "bg-white/10"}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${getDefault("youtube", "madeForKids", false) ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                </div>
              </div>
            )}

            {/* TikTok defaults */}
            {defaultsTab === "tiktok" && (
              <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-5">
                <p className="text-sm text-white/60">TikTok requires creators to manually choose privacy, comments, duet, stitch, and music usage settings on every upload. These cannot be saved as defaults per TikTok&apos;s platform policy.</p>
                <p className="text-xs text-white/60 mt-2">All interaction settings default to off. You&apos;ll be prompted to configure each setting when you schedule a TikTok post.</p>
              </div>
            )}

            {/* Instagram defaults */}
            {defaultsTab === "instagram" && (
              <div className="space-y-4">
                <div>
                  <p id="default-ig-type" className="block text-sm text-white/60 mb-1.5">Default type</p>
                  <div role="group" aria-labelledby="default-ig-type" className="flex gap-2">
                    {(["post", "reel", "story"] as const).map((type) => (
                      <button
                        key={type}
                        aria-pressed={getDefault("instagram", "igType", "reel") === type}
                        onClick={() => setDefaultField("instagram", "igType", type)}
                        className={`flex-1 rounded-lg py-2 text-sm capitalize ${
                          getDefault("instagram", "igType", "reel") === type
                            ? "bg-white/10 border border-white/20"
                            : "bg-white/5 border border-white/10"
                        }`}
                      >
                        {type}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor="default-ig-first-comment" className="block text-sm text-white/60 mb-1.5">Default first comment</label>
                  <input
                    id="default-ig-first-comment"
                    type="text"
                    value={getDefault("instagram", "firstComment", "")}
                    onChange={(e) => setDefaultField("instagram", "firstComment", e.target.value)}
                    placeholder="Added under your Reel after it publishes"
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-white/20 placeholder:text-white/50"
                  />
                </div>
              </div>
            )}

            {/* Save button */}
            <div className="mt-5 flex items-center gap-3">
              <button
                onClick={() => savePlatformDefault(defaultsTab)}
                disabled={defaultsSaving}
                className="rounded-lg bg-white/10 border border-white/20 px-4 py-2 text-sm font-medium hover:bg-white/15 transition-colors disabled:opacity-50"
              >
                {defaultsSaving ? "Saving..." : "Save defaults"}
              </button>
              {defaultsSaved && (
                <span role="status" className="text-sm text-emerald-400">Saved!</span>
              )}
            </div>
          </div>
        </section>
        )}

        {activeTab === "queue" && queueLoadFailed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            <p>Your queue didn&apos;t load. Your saved times are unchanged.</p>
            <button type="button" onClick={() => setQueueLoadFailed(false)} className="shrink-0 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition-colors hover:bg-white/90">
              Try again
            </button>
          </div>
        )}
        {activeTab === "queue" && !queueLoaded && !queueLoadFailed && (
          <p className="text-sm text-white/60">Loading your queue...</p>
        )}
        {activeTab === "queue" && queueLoaded && (
          <section className="mt-0 space-y-6">
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
              <div className="mb-1 text-base font-semibold text-white">Queue Schedule</div>
              {queueSchedule.slots.length > 0 ? (
                <p className="mb-1 text-sm text-white/60">
                  You have{" "}<span className="font-medium text-white">{queueSchedule.slots.reduce((n, s) => n + s.days.filter(Boolean).length, 0)}</span>{" "}slots per week.
                </p>
              ) : (
                <p className="mb-1 text-sm text-white/60">No slots configured yet. Add a time below to get started.</p>
              )}
              <p className="mb-4 text-xs text-white/60">Editing your schedule won&apos;t affect posts that are already scheduled.</p>
              <label className="mb-5 flex flex-wrap items-center gap-2 text-xs text-white/60">
                Time zone for these slots
                <select
                  value={queueSchedule.timezone}
                  disabled={!queueLoaded}
                  onChange={(e) => {
                    const updated: QueueScheduleConfig = { ...queueSchedule, timezone: e.target.value };
                    setQueueSchedule(updated); saveQueueSchedule(updated);
                  }}
                  className="max-w-full rounded-lg border border-white/12 bg-[#111] px-2.5 py-1.5 text-xs text-white/80 outline-none focus:border-blue-300/40"
                >
                  {timezoneOptions(queueSchedule.timezone).map((tz) => (
                    <option key={tz} value={tz}>{tz.replace(/_/g, " ")}</option>
                  ))}
                </select>
              </label>

              {queueSchedule.slots.length > 0 && (
                <div className="mb-5 overflow-x-auto">
                  <table className="w-full text-sm sm:min-w-[520px]">
                    <thead>
                      <tr>
                        <th scope="col" className="pb-3 pr-1 text-left sm:w-32 sm:pr-6 text-xs font-medium text-white/60">Time</th>
                        {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d => (
                          <th key={d} scope="col" className="pb-3 text-center text-[11px] sm:w-10 sm:text-xs font-medium text-white/60">{d}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {queueSchedule.slots.map(slot => (
                        <tr key={slot.id}>
                          <td className="py-3 pr-1 sm:pr-6">
                            <div className="flex items-center gap-1 whitespace-nowrap sm:gap-2">
                              <button type="button" onClick={() => removeQueueSlot(slot.id)} className="flex h-5 w-5 items-center justify-center rounded-full text-lg leading-none text-white/60 transition-colors hover:bg-red-500/10 hover:text-red-400" title="Remove" aria-label={`Remove ${formatQueueTime(slot.time)}`}>×</button>
                              <span className="tabular-nums font-medium text-white/80">{formatQueueTime(slot.time)}</span>
                            </div>
                          </td>
                          {slot.days.map((active, i) => (
                            <td key={i} className="py-3 text-center">
                              <button type="button" onClick={() => toggleQueueDay(slot.id, i)} aria-pressed={active} aria-label={`${QUEUE_DAYS[i]} at ${formatQueueTime(slot.time)}`} className="inline-flex h-8 w-7 items-center justify-center rounded-full hover:bg-white/5 sm:w-8 transition-colors">
                                {active ? (
                                  <CheckCircle className="h-6 w-6 text-emerald-400" weight="fill" />
                                ) : (
                                  <span className="block h-5 w-5 rounded-full border border-white/15" />
                                )}
                              </button>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <input type="time" aria-label="New posting time" value={newSlotTime} onChange={e => setNewSlotTime(e.target.value)} className="[color-scheme:dark] rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40" />
                <button type="button" onClick={addQueueSlot} className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-2 text-sm text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white">
                  <Plus className="h-4 w-4" weight="bold" />
                  Add time
                </button>
                {queueSaving && <span className="animate-pulse text-xs text-white/60">Saving…</span>}
              </div>

              {/* Suggested times */}
              <div className="mt-4 pt-4 border-t border-white/[0.06]">
                <p className="mb-2.5 text-xs text-white/60">Suggested times — based on peak engagement across platforms</p>
                <div className="flex flex-wrap gap-2">
                  {RECOMMENDED_TIMES.map(r => {
                    const alreadyAdded = queueSchedule.slots.some(s => s.time === r.time);
                    return (
                      <button
                        key={r.time}
                        type="button"
                        disabled={alreadyAdded}
                        onClick={() => {
                          if (alreadyAdded) return;
                          const updated: QueueScheduleConfig = { ...queueSchedule, slots: [...queueSchedule.slots, { id: crypto.randomUUID(), time: r.time, days: r.days }].sort((a, b) => a.time.localeCompare(b.time)) };
                          setQueueSchedule(updated); saveQueueSchedule(updated);
                        }}
                        className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${alreadyAdded ? "border-white/[0.06] bg-white/[0.02] text-white/60 cursor-default" : "border-white/10 bg-white/[0.03] text-white/60 hover:border-blue-400/30 hover:bg-blue-400/[0.06] hover:text-blue-300"}`}
                      >
                        {alreadyAdded ? (
                          <Check className="w-3 h-3 text-emerald-500/60" weight="bold" />
                        ) : (
                          <Plus className="w-3 h-3" weight="bold" />
                        )}
                        <span className="font-medium">{r.label}</span>
                        <span className="text-white/60">{r.note}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
              <div className="flex items-center justify-between gap-6">
                <div>
                  <div className="text-sm font-semibold text-white">Randomize posting time</div>
                  <div className="mt-1 text-xs text-white/60">Vary each post by up to 10 minutes so they don&apos;t always go out at the exact same time.</div>
                </div>
                <button type="button" role="switch" aria-label="Randomize posting time" aria-checked={queueSchedule.randomize} onClick={toggleQueueRandomize} className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${queueSchedule.randomize ? "bg-blue-500" : "bg-white/15"}`}>
                  <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${queueSchedule.randomize ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </div>
          </section>
        )}

        {activeTab === "api" && <ApiAccessTab />}

        {activeTab === "danger" && (
        <section className="mt-0">
          <h2 className="text-sm font-medium text-red-400 uppercase tracking-wider mb-4">Danger Zone</h2>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] divide-y divide-white/5">
            <div className="p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Sign out</div>
                  <div className="text-sm text-white/60 mt-0.5">Sign out of your account on this device</div>
                </div>
                <button
                  onClick={signOut}
                  className="shrink-0 whitespace-nowrap rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 hover:bg-white/10 transition-colors"
                >
                  Sign out
                </button>
              </div>
            </div>
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium text-red-400">Delete account</div>
                  <div className="text-sm text-white/60 mt-0.5">Permanently delete your account and all data</div>
                </div>
                <button
                  onClick={() => { setDeleteConfirmText(""); setDeleteError(null); setShowDeleteModal(true); }}
                  className="rounded-full border border-red-500/20 bg-red-500/10 px-4 py-2 text-sm text-red-400 hover:bg-red-500/20 transition-colors"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </section>
        )}

          </div>
        </div>

        {/* Footer */}
        <div className="mt-16 pt-8 border-t border-white/5 text-center">
          <p className="text-xs text-white/60">
            Clip Dash v0.1.0
          </p>
        </div>
      </div>

      {/* Delete account modal */}
      {showDeleteModal && (
        <Modal labelledBy="delete-account-title" onClose={() => { if (!deleteLoading) setShowDeleteModal(false); }} className="max-w-md">
          <div className="rounded-2xl border border-red-500/20 bg-[#0e0e0e] p-6 shadow-2xl">
            {/* Icon */}
            <div className="flex items-center justify-center w-12 h-12 rounded-full bg-red-500/10 border border-red-500/20 mx-auto mb-4">
              <Warning className="w-6 h-6 text-red-400" weight="duotone" />
            </div>

            <h2 id="delete-account-title" className="text-lg font-semibold text-white text-center">Delete your account</h2>
            <p className="mt-2 text-sm text-white/60 text-center">
              This will permanently delete your account, scheduled posts, uploaded videos and connected accounts. <span className="text-white/70 font-medium">This cannot be undone.</span>
            </p>
            {teamRole && (
              <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                {teamRole === "owner"
                  ? "You own this team, so everything in it goes too, including the posts, uploads and connected accounts your teammates added."
                  : "Posts and connected accounts you added to your team are deleted too, so your teammates can no longer use them."}
              </p>
            )}

            <div className="mt-5 rounded-xl border border-white/5 bg-white/[0.03] p-4 space-y-1 text-sm text-white/60">
              <div className="flex items-center gap-2"><span className="text-red-400">✕</span> All scheduled and posted content</div>
              <div className="flex items-center gap-2"><span className="text-red-400">✕</span> All connected platform accounts</div>
              {/* For every role: a member of someone else's team can still own a team of their own. */}
              <div className="flex items-start gap-2"><span className="text-red-400">✕</span> Any team you own, with everything your teammates added to it, and its subscription (canceled, not refunded)</div>
              {teamRole && teamRole !== "owner" && (
                <div className="flex items-center gap-2"><span className="text-red-400">✕</span> Your place in the team you joined</div>
              )}
            </div>

            <div className="mt-5">
              <label htmlFor="delete-confirm" className="block text-sm text-white/60 mb-2">
                Type <span className="font-mono font-semibold text-white/80">DELETE MY ACCOUNT</span> to confirm
              </label>
              <input
                id="delete-confirm"
                type="text"
                value={deleteConfirmText}
                onChange={(e) => { setDeleteConfirmText(e.target.value); setDeleteError(null); }}
                placeholder="DELETE MY ACCOUNT"
                className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder:text-white/50 outline-none focus:border-red-500/40 transition-colors font-mono"
                autoComplete="off"
                spellCheck={false}
              />
              {deleteError && (
                <p role="alert" className="mt-2 text-sm text-red-400">{deleteError}</p>
              )}
            </div>

            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setShowDeleteModal(false)}
                disabled={deleteLoading}
                className="flex-1 rounded-full border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/70 hover:bg-white/10 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                disabled={deleteConfirmText !== "DELETE MY ACCOUNT" || deleteLoading}
                onClick={async () => {
                  setDeleteLoading(true);
                  setDeleteError(null);
                  try {
                    const { data: sess } = await supabase.auth.getSession();
                    const token = sess.session?.access_token;
                    if (!token) { setDeleteError("Session expired. Please refresh and try again."); setDeleteLoading(false); return; }
                    const res = await fetch("/api/account/delete", {
                      method: "DELETE",
                      headers: { Authorization: `Bearer ${token}` },
                    });
                    const json = await res.json();
                    if (res.ok && json.ok) {
                      await supabase.auth.signOut();
                      window.location.href = "/login";
                    } else {
                      setDeleteError(json.error || "Failed to delete account. Please try again.");
                      setDeleteLoading(false);
                    }
                  } catch (e: any) {
                    setDeleteError(e?.message || "Failed to delete account. Please try again.");
                    setDeleteLoading(false);
                  }
                }}
                className="flex-1 rounded-full bg-red-500/80 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-500 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              >
                {deleteLoading ? "Deleting…" : "Delete my account"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </main>
  );
}




