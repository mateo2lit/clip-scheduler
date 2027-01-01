"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { useTeam } from "@/lib/useTeam";

function proxiedAvatar(url: string | null | undefined): string | null {
  if (!url) return null;
  // Local API endpoints (e.g. /api/avatar-live) — return directly, no double-wrapping
  if (url.startsWith("/")) return url;
  return `/api/avatar-proxy?url=${encodeURIComponent(url)}`;
}
import Link from "next/link";
import { AppNav } from "@/components/AppNav";
import { Modal } from "@/components/Modal";
import { PlatformIcon } from "@/components/PlatformIcon";
import { YouTubeUploadNotice } from "@/components/YouTubeUploadNotice";
import PostPreviewPanel from "./PostPreviewPanel";
import ImportModal from "./ImportModal";
import CloudImportButtons, { CLOUD_IMPORT_SOURCE_COUNT, type CloudImportStarted } from "./CloudImportButtons";
import { EnhanceVideoPanel } from "@/components/uploads/EnhanceVideoPanel";
import TextPostComposer, { type LinkPreviewData } from "@/components/uploads/TextPostComposer";
import { ComingSoonBadge, ComingSoonNote } from "@/components/ComingSoonBadge";
import RenderProgressBanner from "@/components/uploads/RenderProgressBanner";
import { FormatPicker } from "@/components/uploads/FormatPicker";
import { Toggle } from "@/components/uploads/Toggle";
import { MoreOptions } from "@/components/uploads/MoreOptions";
import { PinterestBoardPicker } from "@/components/uploads/PinterestBoardPicker";
import { isComingSoon, comingSoonNotice } from "@/lib/platformAvailability";
import { yourBrandLabel } from "@/lib/tiktokChoices";
import { ONE_ACCOUNT_PER_POST, isOneAccountPerPost } from "@/lib/accountLimits";
import { YOUTUBE_LANGUAGES } from "@/lib/youtubeLanguages";
import {
  applyTemplateBoard,
  boardProblem,
  boardToSave,
  choicesFromDraft,
  pinterestAccountIds,
  resolveBoard,
  sectionToSave,
  type BoardChoices,
} from "@/lib/pinterestBoardChoice";
import { sectionsKey, usePinterestBoards, usePinterestSections } from "@/lib/usePinterestBoards";
import { uploadRefusal } from "@/lib/uploadPrecheck";
import { YouTubeVisibility } from "@/components/uploads/YouTubeVisibility";
import { TikTokVisibility } from "@/components/uploads/TikTokVisibility";
import {
  YT_VISIBILITY_KEY, accountChoices, isFirstPost, nextPostAction, postAccounts, postError, readPastPosts, startSelection,
  startVisibility, uploadAccounts, uploadTitle, videoLength, visibilityProblem, type UploadAccounts,
} from "@/lib/uploadDefaults";
import { videoName, videoSize } from "@/lib/uploadList";
import { postSettingsHref } from "@/lib/settingsTabs";
import { TRIAL_DAYS, trialAvailable } from "@/lib/plans";
import { platformName } from "@/lib/postingRules";
import { track } from "@/lib/funnel";
import { buildTemplate, parseTemplates, templateTitle, type PostTemplate, type TemplateSettings } from "@/lib/postTemplates";
import {
  LEGACY_STORAGE_KEYS,
  accountStorageKey,
  legacyDismissedKey,
  mergeByKey,
  safeGet,
  safeRemove,
  safeSet,
} from "@/lib/accountStorage";
import {
  AI_LABEL_PLATFORMS,
  normalizeInstagramCollaborators,
  normalizeInstagramUserTags,
  parseList,
  pinterestExtras,
} from "@/lib/postOptions";
import {
  JOB_TOO_LONG_MESSAGE,
  PAST_TIME_MESSAGE,
  conversionRunning,
  createMissingPosts,
  isAutoThumbnailPath,
  isPastLocalTime,
  jobPollTimedOut,
  mayDeleteEditedDraft,
  pollStartFor,
  postTargets,
  selectionAfterFailure,
  targetKey,
  uniqueValues,
  stillsSource,
  uploadIdToPost,
  workingUploadId,
  type PostTarget,
} from "@/lib/uploadPageRules";
import {
  X_CAPTION_LIMIT,
  YOUTUBE_TITLE_MAX,
  xWeightedLength,
  textPostProblem,
  videoCaption,
  videoCaptionProblem,
  withHashtags,
} from "@/lib/captionText";
import { attachDraftBase, restoreDraftTexts } from "@/lib/draftTexts";
import { INSTAGRAM_LIMITS, PLATFORM_SIZE_LIMITS, mediaWarnings } from "@/lib/mediaLimits";
import { BLUESKY_MAX_GRAPHEMES } from "@/lib/blueskyCaption";
import { countBlueskyGraphemes } from "@/lib/blueskyUtils";
import { registerCompletedUpload, RegistrationRefused, storageFileName, toJpegThumbnail, uploadWithProgress, waitForUploadSession } from "@/lib/browserUpload";
import { defaultQuestion, maxHashtagsFor, tagsToAdd, type CaptionAnswer, type HashtagAnswer, type VideoStill } from "@/lib/aiCaptionPrompt";
import { sampleVideoStills } from "@/lib/videoFrames";
import {
  CaretLeft,
  CaretRight,
  CaretDown,
  CloudArrowUp,
  Check,
  Info,
  LinkSimple,
  Warning,
  Stack,
  X as XIcon,
  Plus,
  Smiley,
  Sparkle,
  ChartBar,
  Image as ImageIcon,
  Clock,
  Lock,
  Crop,
  DeviceMobile,
  MonitorPlay,
  Eye,
  FilmStrip,
  ImageSquare,
  ClockCountdown,
} from "@phosphor-icons/react/dist/ssr";

const EMOJI_CATEGORIES = {
  "Smileys": ["😀", "😃", "😄", "😁", "😅", "😂", "🤣", "😊", "😇", "🙂", "😉", "😍", "🥰", "😘", "😎", "🤩"],
  "Gestures": ["👍", "👎", "👏", "🙌", "🤝", "💪", "✌️", "🤞", "🤟", "🤘", "👋", "🙏", "✨", "💫", "⭐", "🌟"],
  "Hearts": ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💕", "💖", "💗", "💘", "💝", "💯", "🔥", "💥"],
  "Objects": ["🎮", "🎬", "🎥", "📸", "🎵", "🎶", "🎤", "🎧", "📱", "💻", "🖥️", "⌨️", "🖱️", "🏆", "🥇", "🎯"],
};

type Privacy = "private" | "unlisted" | "public";

const AI_LABEL_PLATFORM_NAMES: Record<string, string> = { tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram", x: "X", pinterest: "Pinterest" };

// Offered for Bluesky's post language. YouTube uses its own list (YOUTUBE_LANGUAGES).
const LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "en", label: "English" },
  { value: "es", label: "Spanish" },
  { value: "pt", label: "Portuguese" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "it", label: "Italian" },
  { value: "nl", label: "Dutch" },
  { value: "pl", label: "Polish" },
  { value: "tr", label: "Turkish" },
  { value: "ru", label: "Russian" },
  { value: "ar", label: "Arabic" },
  { value: "hi", label: "Hindi" },
  { value: "id", label: "Indonesian" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh-Hans", label: "Chinese (Simplified)" },
  { value: "zh-Hant", label: "Chinese (Traditional)" },
];

/** A small (i) button that shows `children` on hover, focus or tap. */
function InfoTip({ label, align = "left", children }: { label: string; align?: "left" | "right"; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="flex text-white/40 transition-colors hover:text-white/70"
      >
        <Info className="h-3.5 w-3.5" weight="bold" />
      </button>
      {open && (
        <div role="tooltip" className={`absolute ${align === "right" ? "right-0" : "left-0"} top-full z-50 mt-2 w-72 rounded-lg border border-white/15 bg-neutral-900 p-3 text-xs font-normal leading-relaxed text-white/70 shadow-xl`}>
          {children}
        </div>
      )}
    </div>
  );
}

/** "2.5" -> 2500. Blank, invalid, or past the end of the video -> undefined (not sent). */
function secondsToMs(value: string, durationSec: number | null): number | undefined {
  if (!value.trim()) return undefined;
  const sec = Number(value);
  if (!Number.isFinite(sec) || sec < 0) return undefined;
  if (durationSec !== null && sec > durationSec) return undefined;
  return Math.round(sec * 1000);
}
type Step = "upload" | "details";
type PostMode = "video" | "text";
type InstagramType = "post" | "reel" | "story";
type YouTubeCategory = "gaming" | "entertainment" | "education" | "music" | "sports" | "news" | "howto" | "travel" | "autos" | "pets" | "comedy" | "film" | "science" | "nonprofit";

type YouTubePreset = {
  name: string;
  category: YouTubeCategory;
  visibility: Privacy | "";
  notifySubscribers: boolean;
  allowEmbedding: boolean;
  madeForKids: boolean;
  publicStats?: boolean;
  // Added 2026-10-11; presets saved earlier don't have them.
  tags?: string;
  language?: string;
  license?: "youtube" | "creativeCommon";
};

type PlatformConfig = {
  key: string;
  name: string;
  icon: React.ReactNode;
  available: boolean;
  charLimit: number;
};

const PLATFORMS: PlatformConfig[] = [
  {
    key: "youtube",
    name: "YouTube",
    available: true,
    charLimit: 5000,
    icon: <PlatformIcon provider="youtube" className="h-5 w-5" />,
  },
  {
    key: "tiktok",
    name: "TikTok",
    available: true,
    charLimit: 2200,
    icon: <PlatformIcon provider="tiktok" className="h-5 w-5" />,
  },
  {
    key: "instagram",
    name: "Instagram",
    available: true,
    charLimit: 2200,
    icon: <PlatformIcon provider="instagram" className="h-5 w-5" />,
  },
  {
    key: "linkedin",
    name: "LinkedIn",
    available: true,
    charLimit: 3000,
    icon: <PlatformIcon provider="linkedin" className="h-5 w-5" />,
  },
  {
    key: "facebook",
    name: "Facebook",
    available: true,
    charLimit: 63206,
    icon: <PlatformIcon provider="facebook" className="h-5 w-5" />,
  },
  {
    key: "bluesky",
    name: "Bluesky",
    available: true,
    charLimit: 300,
    icon: <PlatformIcon provider="bluesky" className="h-5 w-5" />,
  },
  {
    key: "x",
    name: "X (Twitter)",
    available: true,
    charLimit: 280,
    icon: <PlatformIcon provider="x" className="h-5 w-5" />,
  },
  {
    key: "pinterest",
    name: "Pinterest",
    available: true,
    charLimit: 800,
    icon: <PlatformIcon provider="pinterest" className="h-5 w-5" />,
  },
];

const YOUTUBE_CATEGORIES: { value: YouTubeCategory; label: string }[] = [
  { value: "gaming", label: "Gaming" },
  { value: "entertainment", label: "Entertainment" },
  { value: "education", label: "Education" },
  { value: "music", label: "Music" },
  { value: "sports", label: "Sports" },
  { value: "news", label: "News & Politics" },
  { value: "howto", label: "How-to & Style" },
  { value: "travel", label: "Travel & Events" },
  { value: "autos", label: "Autos & Vehicles" },
  { value: "pets", label: "Pets & Animals" },
  { value: "comedy", label: "Comedy" },
  { value: "film", label: "Film & Animation" },
  { value: "science", label: "Science & Technology" },
  { value: "nonprofit", label: "Nonprofits & Activism" },
];

/** Saved YouTube presets from storage; anything malformed is dropped. */
function parseYtPresets(raw: string | null): YouTubePreset[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data.filter((p) => p && typeof p === "object" && typeof p.name === "string") : [];
  } catch {
    return [];
  }
}

function toIsoFromDatetimeLocal(value: string) {
  return new Date(value).toISOString();
}

function splitLocalDateTime(value: string) {
  const [datePart = "", timePart = "12:00"] = value.split("T");
  return { datePart, timePart: timePart.slice(0, 5) || "12:00" };
}

function combineLocalDateTime(datePart: string, timePart: string) {
  const safeDate = datePart || new Date().toISOString().slice(0, 10);
  const safeTime = timePart || "12:00";
  return `${safeDate}T${safeTime}`;
}

function parseDatePart(datePart: string) {
  const [rawY, rawM, rawD] = datePart.split("-");
  const y = Number(rawY);
  const m = Number(rawM);
  const d = Number(rawD);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

function toDatePart(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatScheduleSummary(datePart: string, timePart: string) {
  const date = parseDatePart(datePart);
  const timeLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    new Date(`${datePart}T${timePart || "12:00"}`)
  );
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
  return `${dateLabel} at ${timeLabel}`;
}

function formatMonthLabel(date: Date) {
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(date);
}

function buildCalendarDays(monthCursor: Date) {
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - firstOfMonth.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + index);
    return {
      key: d.toISOString(),
      date: d,
      inCurrentMonth: d.getMonth() === month,
    };
  });
}

function toTimePart(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getNextHourLocalDateTimeValue() {
  const d = new Date();
  if (d.getMinutes() > 0 || d.getSeconds() > 0 || d.getMilliseconds() > 0) {
    d.setHours(d.getHours() + 1);
  }
  d.setMinutes(0, 0, 0);
  return combineLocalDateTime(toDatePart(d), toTimePart(d));
}

function formatTimeOptionLabel(timePart: string) {
  const [rawH = "0", rawM = "0"] = timePart.split(":");
  const d = new Date();
  d.setHours(Number(rawH), Number(rawM), 0, 0);
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(d);
}

function buildTimeOptions(stepMinutes = 15) {
  const options: Array<{ value: string; label: string }> = [];
  for (let totalMinutes = 0; totalMinutes < 24 * 60; totalMinutes += stepMinutes) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const value = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    options.push({ value, label: formatTimeOptionLabel(value) });
  }
  return options;
}

async function readConnectedAccounts(token: string) {
  try {
    const res = await fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${token}` } });
    const json = await res.json();
    return res.ok && json.ok ? uploadAccounts(json.data) : null;
  } catch {
    return null;
  }
}

function focusPostField(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const field = target.querySelector<HTMLElement>("input:enabled, select:enabled, button[aria-pressed]:enabled") ?? target;
  field.scrollIntoView({ block: "center" });
  field.focus({ preventScroll: true });
}

export default function UploadsPage() {
  const [userId, setUserId] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const { teamId, role, loading: teamLoading } = useTeam();
  const returningFromSettings = useRef(false);
  const changingVideo = useRef(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [widePreview, setWidePreview] = useState(false);

  // Only mount a player in the visible preview, including when rotating a tablet.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    function updateLayout() {
      setWidePreview(desktop.matches);
      if (desktop.matches) setPreviewOpen(false);
    }
    updateLayout();
    desktop.addEventListener("change", updateLayout);
    return () => desktop.removeEventListener("change", updateLayout);
  }, []);

  const [step, setStep] = useState<Step>("upload");
  const editorRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);

  // A warning or the phone keyboard can change the space left for the focused field.
  useEffect(() => {
    const editor = editorRef.current;
    const bar = actionBarRef.current;
    if (!editor || !bar) return;
    const viewport = window.visualViewport;
    let frame = 0;
    function revealField() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!field || !editor?.contains(field) || !bar || bar.contains(field)) return;
        const top = (viewport?.offsetTop ?? 0) + 12;
        const bottom = Math.min(bar.getBoundingClientRect().top, viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 12;
        const rect = field.getBoundingClientRect();
        if (rect.bottom > bottom && rect.top > top) {
          window.scrollBy(0, Math.min(rect.bottom - bottom, rect.top - top));
        }
      });
    }
    const resize = new ResizeObserver(revealField);
    resize.observe(bar);
    editor.addEventListener("focusin", revealField);
    viewport?.addEventListener("resize", revealField);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      editor.removeEventListener("focusin", revealField);
      viewport?.removeEventListener("resize", revealField);
    };
  }, [step]);

  // Draft editing
  const [draftEditGroupId, setDraftEditGroupId] = useState<string | null>(null);

  // Text post mode
  const TEXT_POST_PLATFORMS = new Set(["linkedin", "facebook", "bluesky", "x"]);
  const [postMode, setPostMode] = useState<PostMode>("video");
  const [textPostBody, setTextPostBody] = useState("");
  const [linkPreview, setLinkPreview] = useState<LinkPreviewData | null>(null);
  const [linkPreviewLoading, setLinkPreviewLoading] = useState(false);

  const [connectedAccounts, setConnectedAccounts] = useState<UploadAccounts | null>(null);
  const platformAccountsList: UploadAccounts = connectedAccounts ?? {};
  // Which account ids are selected per provider (supports multi-select)
  const [selectedAccountIds, setSelectedAccountIds] = useState<Record<string, string[]>>({});

  // Upload state
  const [file, setFile] = useState<File | null>(null);
  const [fileSizeError, setFileSizeError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  // Keep a completed transfer available for registration retries in this tab only.
  const [pendingUpload, setPendingUpload] = useState<{
    file: File; owner: string; folder: string; path: string; id: string;
  } | null>(null);
  const completedUpload = pendingUpload && pendingUpload.file === file && pendingUpload.owner === userId &&
    pendingUpload.folder === (teamId || userId) ? pendingUpload : null;
  const [lastUploadId, setLastUploadId] = useState<string | null>(null);
  const [savedVideoName, setSavedVideoName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  /** Stored size of the video being posted, when known (also for drafts and imports, which have no local file). */
  const [uploadFileSize, setUploadFileSize] = useState<number | null>(null);
  const [freeRemaining, setFreeRemaining] = useState(0);
  const [planActive, setPlanActive] = useState<boolean | null>(null);
  const [checkingPlan, setCheckingPlan] = useState(true);
  const [canStartTrial, setCanStartTrial] = useState(false);
  const [planPastDue, setPlanPastDue] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [cloudImport, setCloudImport] = useState<CloudImportStarted | null>(null);

  // Shared content
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [hashtagInput, setHashtagInput] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const { preview: platformAccounts, disconnected, unpicked } = postAccounts(connectedAccounts, selectedPlatforms, selectedAccountIds);
  const noAccounts = connectedAccounts !== null && Object.keys(connectedAccounts).length === 0;
  const accountProblem = disconnected.length
    ? `Connect ${platformName(disconnected[0])} to publish here`
    : unpicked.length ? `Choose an account for ${platformName(unpicked[0])}` : null;
  const planBlocked = checkingPlan || planActive === false;
  const enabledPlatforms = useMemo(() => PLATFORMS, []);
  /** Selected before anyone touches the page (see uploadDefaults). */
  const startPlatforms = useRef<string[]>([]);
  /** True only when this person certainly hasn't posted anything yet. */
  const firstPost = useRef(false);
  const [scheduling, setScheduling] = useState(false);

  // AI suggestions
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<HashtagAnswer["hashtags"]>([]);
  // Set when the AI couldn't tell what the post is about: opens the box that asks.
  const [aiQuestion, setAiQuestion] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  // The creator's own line about the clip, shared by the caption and hashtag tools.
  const [aiContext, setAiContext] = useState("");

  // AI caption generator
  const [captionLoading, setCaptionLoading] = useState(false);
  const [captionTone, setCaptionTone] = useState<string>("casual");
  const [showCaptionPanel, setShowCaptionPanel] = useState(false);
  const [captionResult, setCaptionResult] = useState<CaptionAnswer | null>(null);
  const [captionNotice, setCaptionNotice] = useState<{ text: string; isQuestion: boolean } | null>(null);
  const captionNoteRef = useRef<HTMLInputElement>(null);
  // Goes up when the video or post type changes, so answers about the previous one are dropped.
  const aiEpoch = useRef(0);
  // Stills of the current video, so asking again doesn't sample it again.
  const aiStills = useRef<{ key: string; stills: Promise<VideoStill[]> } | null>(null);
  // The title filled in from the file name; while it is unchanged it says nothing about the video.
  const autoTitle = useRef<string | null>(null);
  // The last caption taken from the AI. It isn't the creator's word about the video either.
  const appliedCaption = useRef<string | null>(null);

  // AI virality score
  const [scoreLoading, setScoreLoading] = useState(false);
  const [viralityScore, setViralityScore] = useState<{ score: number; grade: string; breakdown: any; topTip: string } | null>(null);

  // Toolbar state
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [selectedEmojiCategory, setSelectedEmojiCategory] = useState<string>("Smileys");
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const hashtagInputRef = useRef<HTMLInputElement>(null);

  // Thumbnail
  const [thumbnail, setThumbnail] = useState<File | null>(null);
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null);
  const [lastThumbnailPath, setLastThumbnailPath] = useState<string | null>(null);
  const lastThumbnailPathRef = useRef<string | null>(null);
  lastThumbnailPathRef.current = lastThumbnailPath;
  // The picked thumbnail that is already in storage, so a retry doesn't upload it again.
  const uploadedThumbnail = useRef<File | null>(null);
  const [autoThumb, setAutoThumb] = useState<Blob | null>(null);
  const [autoThumbUrl, setAutoThumbUrl] = useState<string | null>(null);

  // Convert autoThumb blob → object URL for preview
  useEffect(() => {
    if (!autoThumb) { setAutoThumbUrl(null); return; }
    const url = URL.createObjectURL(autoThumb);
    setAutoThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [autoThumb]);

  // YouTube specific
  // ClipDash is short-form first, so YouTube defaults to Shorts. Once the user picks
  // a format (or a draft restores one) we stop auto-switching based on the video.
  const [ytIsShort, setYtIsShort] = useState(true);
  const ytFormatChosenRef = useRef(false);
  const [ytCategory, setYtCategory] = useState<YouTubeCategory>("gaming");
  // "" until the person has chosen once: YouTube posts never go out with a visibility nobody picked.
  const [ytVisibility, setYtVisibility] = useState<Privacy | "">("");
  const visibilityChosen = useRef(false);
  const [ytNotifySubscribers, setYtNotifySubscribers] = useState(true);
  // YouTube's API has no per-video comment setting, so there is no "Allow comments" option.
  const [ytPaidPromotion, setYtPaidPromotion] = useState(false);
  const [ytAllowEmbedding, setYtAllowEmbedding] = useState(true);
  const [ytMadeForKids, setYtMadeForKids] = useState(false);
  const [ytPublicStats, setYtPublicStats] = useState(true);

  // YouTube presets
  const [ytPresets, setYtPresets] = useState<YouTubePreset[]>([]);
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");

  // Pinterest specific
  const [pinBoardChoices, setPinBoardChoices] = useState<BoardChoices>({});

  // TikTok specific
  const [ttPrivacyLevel, setTtPrivacyLevel] = useState("");
  const [ttAllowComments, setTtAllowComments] = useState(false);
  const [ttAllowDuet, setTtAllowDuet] = useState(false);
  const [ttAllowStitch, setTtAllowStitch] = useState(false);

  // TikTok creator info — stored per-account so multi-account posting can honor each
  // account's TikTok-side constraints (privacy options, comment/duet/stitch disable flags,
  // max duration) independently. The UI shows a derived aggregate (see ttAggregate below)
  // but submit derives per-account tiktok_settings from the raw map.
  type TtCreatorInfo = {
    nickname: string | null;
    privacy_level_options: string[];
    comment_disabled: boolean;
    duet_disabled: boolean;
    stitch_disabled: boolean;
    max_video_post_duration_sec: number;
    can_post: boolean;
    /** Why TikTok doesn't let this account post now, when can_post is false. */
    reason?: string;
  };
  const [ttCreatorInfoMap, setTtCreatorInfoMap] = useState<Record<string, TtCreatorInfo>>({});
  const [ttCreatorErrorsMap, setTtCreatorErrorsMap] = useState<Record<string, string>>({});
  const [ttRechecking, setTtRechecking] = useState(false);
  const [ttCommercialToggle, setTtCommercialToggle] = useState(false);
  const [ttBrandOrganic, setTtBrandOrganic] = useState(false);
  const [ttBrandContent, setTtBrandContent] = useState(false);
  const [ttConsentChecked, setTtConsentChecked] = useState(false);
  const [ttContentRightsChecked, setTtContentRightsChecked] = useState(false);
  const [ttDisclosureHover, setTtDisclosureHover] = useState(false);

  // Per-platform caption overrides
  const [platformTitleOverrides, setPlatformTitleOverrides] = useState<Record<string, string>>({});
  const [platformDescOverrides, setPlatformDescOverrides] = useState<Record<string, string>>({});
  const [openCaptionOverride, setOpenCaptionOverride] = useState<string | null>(null);
  const [linkedinVisibility, setLinkedinVisibility] = useState<"PUBLIC" | "CONNECTIONS" | "LOGGED_IN">("PUBLIC");
  const [xReplySettings, setXReplySettings] = useState<"everyone" | "following" | "mentionedUsers" | "subscribers" | "verified">("everyone");

  // Post templates (localStorage, one slot per account; see src/lib/accountStorage.ts)
  const [templates, setTemplates] = useState<PostTemplate[]>([]);
  const [showTemplatesMenu, setShowTemplatesMenu] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [showSaveTemplateName, setShowSaveTemplateName] = useState(false);
  const [templateIncludesTitle, setTemplateIncludesTitle] = useState(false);
  // Templates/presets saved in this browser before they were tied to accounts, offered once
  const [legacyTemplates, setLegacyTemplates] = useState<PostTemplate[]>([]);
  const [legacyPresets, setLegacyPresets] = useState<YouTubePreset[]>([]);
  const templatesMenuRef = useRef<HTMLDivElement>(null);

  // Queue state
  const [queuePreview, setQueuePreview] = useState<string | null>(null);

  // Object URL for the in-browser video preview
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  // AI Clips: burn job of a captioned video that is still rendering (null once ready / for other videos)
  const [renderJobId, setRenderJobId] = useState<string | null>(null);

  // Video duration (seconds) and dimensions, read client-side when file is selected
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [videoWidth, setVideoWidth] = useState<number | null>(null);
  const [videoHeight, setVideoHeight] = useState<number | null>(null);

  // Vertical conversion state
  const [verticalEnabled, setVerticalEnabled] = useState(false);
  const [verticalStyle, setVerticalStyle] = useState<"crop" | "blur">("blur");
  const [conversionJobId, setConversionJobId] = useState<string | null>(null);
  const [conversionStatus, setConversionStatus] = useState<"idle" | "pending" | "processing" | "done" | "failed">("idle");
  const [verticalUploadId, setVerticalUploadId] = useState<string | null>(null);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const [conversionProgress, setConversionProgress] = useState(0);
  // Upload-step convert picker
  const [showUploadConvertPicker, setShowUploadConvertPicker] = useState(false);

  // Overlay burn state
  const [burnJobId, setBurnJobId] = useState<string | null>(null);
  const [burnStatus, setBurnStatus] = useState<"idle" | "pending" | "transcribing" | "burning" | "done" | "failed">("idle");
  const [burnUploadId, setBurnUploadId] = useState<string | null>(null);
  const [burnSourceId, setBurnSourceId] = useState<string | null>(null);
  // Whether the video overlays are added to is already portrait. The preview's size can't tell once
  // a burn has run, because the preview then shows the burned file.
  const [sourceVertical, setSourceVertical] = useState(false);
  const [burnError, setBurnError] = useState<string | null>(null);
  const [burnProgress, setBurnProgress] = useState(0);
  // When polling began for the current conversion / burn job (kept across its status changes).
  // Goes up whenever the page moves on to another video, so late results for the previous one are dropped.
  const videoEpoch = useRef(0);
  const chosenFile = useRef<File | null>(null);
  const uploadAbort = useRef<AbortController | null>(null);
  // Leaving the page cancels an upload still in progress.
  useEffect(() => () => uploadAbort.current?.abort(), []);
  // Rows already created by the schedule attempt in progress. A retry reuses it and creates only the rest.
  const scheduleAttempt = useRef<{ draft: boolean; groupId: string; done: Set<string>; unsure: boolean } | null>(null);
  const conversionPollStart = useRef<{ jobId: string; startedAt: number } | null>(null);
  const burnPollStart = useRef<{ jobId: string; startedAt: number } | null>(null);

  // Instagram specific
  const [igType, setIgType] = useState<InstagramType>("reel");
  const [igFirstComment, setIgFirstComment] = useState("");
  const [igShopLink, setIgShopLink] = useState("");
  const [igCollaborators, setIgCollaborators] = useState("");
  const [igShareToFeed, setIgShareToFeed] = useState(true);
  const [igCoverSeconds, setIgCoverSeconds] = useState("");

  // "Label as AI-generated" — one toggle that sets the platform's own AI label on
  // every selected platform whose API supports it (AI_LABEL_PLATFORMS).
  const [aiGenerated, setAiGenerated] = useState(false);
  const [showAiLabelInfo, setShowAiLabelInfo] = useState(false);

  // Extra per-platform options. All optional: left blank, nothing extra is sent
  // (see src/lib/postOptions.ts).
  const [ttCoverSeconds, setTtCoverSeconds] = useState("");
  const [ytTags, setYtTags] = useState("");
  const [ytLanguage, setYtLanguage] = useState("");
  const [ytLicense, setYtLicense] = useState<"youtube" | "creativeCommon">("youtube");
  const [ytPlaylists, setYtPlaylists] = useState<Array<{ id: string; title: string }>>([]);
  const [ytPlaylistsFor, setYtPlaylistsFor] = useState<string | null>(null);
  const [ytPlaylistId, setYtPlaylistId] = useState("");
  const [bskyLanguage, setBskyLanguage] = useState("");
  const [bskyAltText, setBskyAltText] = useState("");
  const [bskyReplyGate, setBskyReplyGate] = useState<"everyone" | "following" | "mentioned" | "followers" | "nobody">("everyone");
  const [pinLink, setPinLink] = useState("");
  const [pinAltText, setPinAltText] = useState("");
  const [pinCoverSeconds, setPinCoverSeconds] = useState("");
  // YouTube: per-video recording date and translated titles/descriptions
  const [ytRecordingDate, setYtRecordingDate] = useState("");
  const [ytLocalizations, setYtLocalizations] = useState<Array<{ language: string; title: string; description: string }>>([]);
  // Instagram: tagged people and a name for the reel's original audio
  const [igUserTags, setIgUserTags] = useState("");
  const [igAudioName, setIgAudioName] = useState("");
  // LinkedIn: resharing and alt text
  const [liDisableReshare, setLiDisableReshare] = useState(false);
  const [liAltText, setLiAltText] = useState("");
  // X: paid-partnership label (the AI label comes from the global toggle)
  const [xPaidPartnership, setXPaidPartnership] = useState(false);
  // Bluesky: content warnings and quote posts
  const [bskyAdultLabel, setBskyAdultLabel] = useState<"" | "sexual" | "nudity" | "porn">("");
  const [bskyGraphicMedia, setBskyGraphicMedia] = useState(false);
  const [bskyAllowQuotes, setBskyAllowQuotes] = useState(true);

  // Playlists belong to one channel, so "Add to playlist" is only offered when
  // exactly one YouTube account will receive the post.
  const ytChannels = (selectedAccountIds.youtube ?? []).filter((id) => platformAccountsList.youtube?.some((a) => a.id === id));
  const ytSingleAccountId = ytChannels.length === 1 ? ytChannels[0] : null;

  useEffect(() => {
    if (!ytSingleAccountId || postMode !== "video" || !selectedPlatforms.includes("youtube")) return;
    if (ytPlaylistsFor === ytSingleAccountId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch(`/api/youtube/playlists?accountId=${encodeURIComponent(ytSingleAccountId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        setYtPlaylists(json?.ok && Array.isArray(json.playlists) ? json.playlists : []);
        setYtPlaylistsFor(ytSingleAccountId);
      } catch {
        if (cancelled) return;
        setYtPlaylists([]);
        setYtPlaylistsFor(ytSingleAccountId);
      }
    })();
    return () => { cancelled = true; };
  }, [ytSingleAccountId, postMode, selectedPlatforms, ytPlaylistsFor]);

  // Each Pinterest account has its own boards, so each posts to its own board and section.
  const pinAccountIds = pinterestAccountIds(selectedAccountIds.pinterest, platformAccountsList.pinterest);
  const { lists: pinBoards, retry: retryPinBoards } = usePinterestBoards(pinAccountIds);
  const pinBoardOf = (accountId: string) => resolveBoard(pinBoardChoices, accountId, pinBoards[accountId]);
  const postsToPinterest = postMode === "video" && selectedPlatforms.includes("pinterest");
  const { lists: pinSections, retry: retryPinSections } = usePinterestSections(
    postsToPinterest ? pinAccountIds.map((accountId) => ({ accountId, boardId: pinBoardOf(accountId).boardId })) : []
  );
  const pinAccountName = (accountId: string) => {
    const connected = platformAccountsList.pinterest ?? [];
    return connected.length > 1 ? connected.find((a) => a.id === accountId)?.profileName || "Account" : null;
  };
  const previewBoards = pinBoards[pinAccountIds[0] ?? ""];
  const previewBoardName = (previewBoards?.ok && previewBoards.items.find((b) => b.id === pinBoardOf(pinAccountIds[0]).boardId)?.name) || null;
  const pinBoardProblem = postsToPinterest ? boardProblem(pinAccountIds, pinBoardChoices, pinBoards, pinAccountName) : null;

  const ytVisibilityProblem = visibilityProblem({ isVideo: postMode === "video", platforms: selectedPlatforms, visibility: ytVisibility });

  const aiLabelTargets = AI_LABEL_PLATFORMS.filter((p) => selectedPlatforms.includes(p));

  // Scheduling
  const defaultWhen = useMemo(() => {
    return getNextHourLocalDateTimeValue();
  }, []);
  const [scheduledForLocal, setScheduledForLocal] = useState(defaultWhen);
  const [scheduleType, setScheduleType] = useState<"now" | "scheduled">("scheduled");
  const [showSchedulePicker, setShowSchedulePicker] = useState(false);
  const [showScheduleActions, setShowScheduleActions] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);
  const { datePart: scheduledDatePart, timePart: scheduledTimePart } = useMemo(
    () => splitLocalDateTime(scheduledForLocal),
    [scheduledForLocal]
  );
  const [calendarCursor, setCalendarCursor] = useState(() => {
    const d = parseDatePart(splitLocalDateTime(defaultWhen).datePart);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const schedulePickerRef = useRef<HTMLDivElement>(null);

  const BUCKET = process.env.NEXT_PUBLIC_UPLOADS_BUCKET || process.env.NEXT_PUBLIC_STORAGE_BUCKET || "clips";

  // Bluesky and X have their own counters below, which include the title and hashtags.
  const maxCharLimit = useMemo(() => {
    const selected = enabledPlatforms.filter((p) => selectedPlatforms.includes(p.key) && p.key !== "bluesky" && p.key !== "x");
    if (selected.length === 0) return 5000;
    return Math.min(...selected.map((p) => p.charLimit));
  }, [selectedPlatforms, enabledPlatforms]);
  const captionInput = {
    title, description, hashtags, titleOverrides: platformTitleOverrides, descriptionOverrides: platformDescOverrides,
  };
  // Why a platform would refuse the caption as written, or null.
  const captionProblem = postMode === "text"
    ? textPostProblem(selectedPlatforms, textPostBody, platformDescOverrides, hashtags)
    : videoCaptionProblem(selectedPlatforms, captionInput);
  const scheduleTimePassed = scheduleType === "scheduled" && isPastLocalTime(scheduledForLocal, Date.now());
  const timezoneLabel = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "Local timezone", []);
  const scheduleSummary = useMemo(
    () => formatScheduleSummary(scheduledDatePart, scheduledTimePart),
    [scheduledDatePart, scheduledTimePart]
  );
  const calendarDays = useMemo(() => buildCalendarDays(calendarCursor), [calendarCursor]);
  const timeOptions = useMemo(() => buildTimeOptions(15), []);

  // Load this account's templates and presets once we know who is signed in. Never the
  // old shared per-browser slot: that belonged to whichever account used this browser.
  useEffect(() => {
    if (!userId) return;
    const store = typeof window !== "undefined" ? window.localStorage : null;
    setYtPresets(parseYtPresets(safeGet(store, accountStorageKey(LEGACY_STORAGE_KEYS.ytPresets, userId))));
    setTemplates(parseTemplates(safeGet(store, accountStorageKey(LEGACY_STORAGE_KEYS.templates, userId))));
    if (safeGet(store, legacyDismissedKey(userId))) {
      setLegacyTemplates([]);
      setLegacyPresets([]);
    } else {
      setLegacyTemplates(parseTemplates(safeGet(store, LEGACY_STORAGE_KEYS.templates)));
      setLegacyPresets(parseYtPresets(safeGet(store, LEGACY_STORAGE_KEYS.ytPresets)));
    }
  }, [userId]);

  function saveOwn(base: string, items: unknown[]) {
    if (!userId) return;
    safeSet(window.localStorage, accountStorageKey(base, userId), JSON.stringify(items));
  }

  /** "Add to this account": move the older shared items here, so no other account is offered them. */
  function claimLegacySaved() {
    if (!userId) return;
    const mergedTemplates = mergeByKey(templates, legacyTemplates, (t) => t.id);
    const mergedPresets = mergeByKey(ytPresets, legacyPresets, (p) => p.name);
    setTemplates(mergedTemplates);
    setYtPresets(mergedPresets);
    saveOwn(LEGACY_STORAGE_KEYS.templates, mergedTemplates);
    saveOwn(LEGACY_STORAGE_KEYS.ytPresets, mergedPresets);
    safeRemove(window.localStorage, LEGACY_STORAGE_KEYS.templates);
    safeRemove(window.localStorage, LEGACY_STORAGE_KEYS.ytPresets);
    setLegacyTemplates([]);
    setLegacyPresets([]);
  }

  /** "Not mine": stop offering them to this account; they stay for the account that saved them. */
  function dismissLegacySaved() {
    if (!userId) return;
    safeSet(window.localStorage, legacyDismissedKey(userId), "1");
    setLegacyTemplates([]);
    setLegacyPresets([]);
  }

  // Close emoji picker when clicking outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    }
    if (showEmojiPicker) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showEmojiPicker]);

  // Close templates menu when clicking outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (templatesMenuRef.current && !templatesMenuRef.current.contains(e.target as Node)) {
        setShowTemplatesMenu(false);
      }
    }
    if (showTemplatesMenu) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showTemplatesMenu]);

  useEffect(() => {
    const d = parseDatePart(scheduledDatePart);
    setCalendarCursor((prev) => {
      if (prev.getFullYear() === d.getFullYear() && prev.getMonth() === d.getMonth()) return prev;
      return new Date(d.getFullYear(), d.getMonth(), 1);
    });
  }, [scheduledDatePart]);

  useEffect(() => {
    if (!showSchedulePicker && !showScheduleActions) return;
    function handleClickOutside(e: MouseEvent) {
      if (schedulePickerRef.current && !schedulePickerRef.current.contains(e.target as Node)) {
        setShowSchedulePicker(false);
        setShowScheduleActions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showSchedulePicker, showScheduleActions]);

  async function loadPlan(token: string) {
    try {
      const res = await fetch("/api/team/plan", { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json();
      if (res.ok && json.ok) {
        setFreeRemaining(json.free_remaining || 0);
        setPlanActive(json.free_remaining > 0 || json.plan_status === "trialing" || json.plan_status === "active");
        setPlanPastDue(json.plan_status === "past_due");
        setCanStartTrial(trialAvailable(json) === true);
      }
    } catch {
      // If the check fails, the upload and posting routes still check the plan.
    } finally {
      setCheckingPlan(false);
    }
  }

  // Settings opens in a new tab. Refresh the choices without reloading the editor.
  useEffect(() => {
    async function refreshSettings() {
      if (!returningFromSettings.current) return;
      returningFromSettings.current = false;
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const token = data.session.access_token;
      void loadPlan(token);
      const lists = await readConnectedAccounts(token);
      if (!lists) return;
      setConnectedAccounts(lists);
      setSelectedAccountIds((prev) => accountChoices(lists, prev));
    }
    window.addEventListener("focus", refreshSettings);
    return () => window.removeEventListener("focus", refreshSettings);
  }, []);

  useEffect(() => {
    async function loadSession() {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        window.location.href = "/login";
        return;
      }
      setUserId(data.session.user.id);
      setAccessToken(data.session.access_token);
      const pastPosts = readPastPosts(supabase, data.session.user.id);

      void loadPlan(data.session.access_token);

      const lists = await readConnectedAccounts(data.session.access_token);
      if (lists) {
        setConnectedAccounts(lists);
        setSelectedAccountIds(accountChoices(lists));
        const start = startSelection(lists, await pastPosts);
        // A draft brings its own accounts.
        if (start && !new URLSearchParams(window.location.search).has("draft")) {
          startPlatforms.current = start.platforms;
          setSelectedAccountIds((prev) => ({ ...prev, ...start.accountIds }));
          setSelectedPlatforms((prev) => (prev.length > 0 ? prev : start.platforms));
        }
      }

      const past = await pastPosts;
      firstPost.current = isFirstPost(past);
      if (firstPost.current && !new URLSearchParams(window.location.search).has("draft")) setScheduleType("now");
      // A default saved in Settings, read next, goes before this.
      if (!visibilityChosen.current) {
        setYtVisibility(startVisibility(safeGet(window.localStorage, accountStorageKey(YT_VISIBILITY_KEY, data.session.user.id)), past));
      }

      // Load platform defaults
      try {
        const res = await fetch("/api/platform-defaults", {
          headers: { Authorization: `Bearer ${data.session.access_token}` },
        });
        const json = await res.json();
        if (json.ok && json.defaults) {
          for (const row of json.defaults) {
            const s = row.settings || {};
            if (row.platform === "youtube") {
              if (s.category) setYtCategory(s.category);
              if (s.visibility && !visibilityChosen.current) setYtVisibility(s.visibility);
              if (typeof s.notifySubscribers === "boolean") setYtNotifySubscribers(s.notifySubscribers);
              if (typeof s.allowEmbedding === "boolean") setYtAllowEmbedding(s.allowEmbedding);
              if (typeof s.madeForKids === "boolean") setYtMadeForKids(s.madeForKids);
              if (typeof s.publicStats === "boolean") setYtPublicStats(s.publicStats);
              if (typeof s.language === "string") setYtLanguage(s.language);
              if (typeof s.tags === "string") setYtTags(s.tags);
            } else if (row.platform === "tiktok") {
              // TikTok privacy, comments, duet, and stitch settings must be chosen
              // manually on each upload per TikTok UX requirements — never pre-fill.
              // Reset creator info cache so it re-fetches fresh per account.
              setTtCreatorInfoMap({});
              setTtCreatorErrorsMap({});
            } else if (row.platform === "instagram") {
              if (s.igType) setIgType(s.igType);
              if (typeof s.firstComment === "string") setIgFirstComment(s.firstComment);
            }
          }
        }
      } catch {}

      // Load draft for editing if ?draft=GROUP_ID is in the URL
      const draftGroupId = new URLSearchParams(window.location.search).get("draft");
      if (draftGroupId) {
        try {
          const { data: draftPosts } = await supabase
            .from("scheduled_posts")
            .select("*")
            .eq("status", "draft")
            .or(`group_id.eq.${draftGroupId},id.eq.${draftGroupId}`);

          if (draftPosts && draftPosts.length > 0) {
            // The query has no order, so sort: the same row must always come first.
            draftPosts.sort((a: any, b: any) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || String(a.id).localeCompare(String(b.id)));
            const first = draftPosts[0];
            const texts = restoreDraftTexts(draftPosts);

            // Restore text post mode if applicable
            if ((first as any).post_type === "text") {
              setPostMode("text");
              const content = (first as any).text_post_content || {};
              setTextPostBody(texts.description);
              if (content.link_url) {
                setLinkPreview({
                  url: content.link_url,
                  title: content.link_title || "",
                  description: content.link_description || "",
                  image: content.link_image || null,
                  domain: content.link_domain || "",
                });
              }
            } else {
              setTitle(texts.title);
              setDescription(texts.description);
            }
            setHashtags(texts.hashtags);
            setPlatformTitleOverrides(texts.titleOverrides);
            setPlatformDescOverrides(texts.descriptionOverrides);
            setLastUploadId(first.upload_id);
            // A draft has one row per account, so a platform with two accounts appears twice.
            setSelectedPlatforms(uniqueValues(draftPosts.map((p: any) => p.provider)));

            // Restore the specific account selected per platform (not all accounts)
            const draftAccountIds: Record<string, string[]> = {};
            for (const post of draftPosts) {
              if (post.provider && post.platform_account_id) {
                if (!draftAccountIds[post.provider]) draftAccountIds[post.provider] = [];
                // Drafts saved before the one-X-account rule may name several; keep the first.
                if (isOneAccountPerPost(post.provider) && draftAccountIds[post.provider].length > 0) continue;
                if (draftAccountIds[post.provider].includes(post.platform_account_id)) continue;
                draftAccountIds[post.provider].push(post.platform_account_id);
              }
            }
            if (Object.keys(draftAccountIds).length > 0) {
              setSelectedAccountIds((prev) => ({ ...prev, ...draftAccountIds }));
            }

            if (first.thumbnail_path) {
              setLastThumbnailPath(first.thumbnail_path);
              supabase.storage.from(BUCKET).createSignedUrl(first.thumbnail_path, 3600)
                .then(({ data: thumb }) => { if (thumb?.signedUrl) setThumbnailPreview((cur) => cur ?? thumb.signedUrl); }, () => {});
            }
            if (first.upload_id && (first as any).post_type !== "text") {
              swapPreviewToUpload(first.upload_id, data.session.access_token, { keepThumbnail: true });
            }
            if (first.scheduled_for) {
              const d = new Date(first.scheduled_for);
              const localISO = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
              if (isPastLocalTime(localISO, Date.now())) {
                // The next-hour default stays; an old time would publish right away. A first post starts as "Now".
                if (firstPost.current) setScheduleType("now");
                else setScheduleNotice("The time saved with this draft has passed, so it's set to the next hour. Check it before you schedule.");
              } else {
                setScheduledForLocal(localISO);
              }
            }

            const ytPost = draftPosts.find((p: any) => p.provider === "youtube");
            if (ytPost?.youtube_settings) {
              const s = ytPost.youtube_settings;
              if (s.is_short !== undefined) {
                setYtIsShort(s.is_short);
                ytFormatChosenRef.current = true;
              }
              if (s.category) setYtCategory(s.category);
              if (s.notify_subscribers !== undefined) setYtNotifySubscribers(s.notify_subscribers);
              if (s.allow_embedding !== undefined) setYtAllowEmbedding(s.allow_embedding);
              if (s.made_for_kids !== undefined) setYtMadeForKids(s.made_for_kids);
              if (s.public_stats_viewable !== undefined) setYtPublicStats(s.public_stats_viewable);
              if (s.contains_synthetic_media === true) setAiGenerated(true);
              if (s.has_paid_product_placement === true) setYtPaidPromotion(true);
              if (typeof s.tags === "string") setYtTags(s.tags);
              if (typeof s.default_language === "string") setYtLanguage(s.default_language);
              if (s.license === "creativeCommon") setYtLicense("creativeCommon");
              if (typeof s.playlist_id === "string") setYtPlaylistId(s.playlist_id);
              if (typeof s.recording_date === "string") setYtRecordingDate(s.recording_date);
              if (Array.isArray(s.localizations)) {
                setYtLocalizations(
                  s.localizations
                    .filter((l: any) => l && typeof l.language === "string")
                    .map((l: any) => ({ language: l.language, title: String(l.title ?? ""), description: String(l.description ?? "") }))
                );
              }
            }
            if (ytPost && ytPost.privacy_status != null) setYtVisibility(ytPost.privacy_status);

            const ttPost = draftPosts.find((p: any) => p.provider === "tiktok");
            if (ttPost?.tiktok_settings) {
              const s = ttPost.tiktok_settings;
              if (s.allow_comments !== undefined) setTtAllowComments(s.allow_comments);
              if (s.allow_duet !== undefined) setTtAllowDuet(s.allow_duet);
              if (s.allow_stitch !== undefined) setTtAllowStitch(s.allow_stitch);
              if (s.aigc_disclosure === true) setAiGenerated(true);
              if (typeof s.cover_timestamp_ms === "number") setTtCoverSeconds(String(s.cover_timestamp_ms / 1000));
              setTtBrandOrganic(s.brand_organic_toggle === true);
              setTtBrandContent(s.brand_content_toggle === true);
              setTtCommercialToggle(s.brand_organic_toggle === true || s.brand_content_toggle === true);
            }

            const igPost = draftPosts.find((p: any) => p.provider === "instagram");
            if (igPost?.instagram_settings) {
              const s = igPost.instagram_settings;
              if (s.ig_type) setIgType(s.ig_type);
              if (s.first_comment !== undefined) setIgFirstComment(s.first_comment);
              if (s.ai_generated === true) setAiGenerated(true);
              if (typeof s.collaborators === "string") setIgCollaborators(s.collaborators);
              if (s.share_to_feed === false) setIgShareToFeed(false);
              if (typeof s.cover_offset_ms === "number") setIgCoverSeconds(String(s.cover_offset_ms / 1000));
              if (typeof s.user_tags === "string") setIgUserTags(s.user_tags);
              if (typeof s.audio_name === "string") setIgAudioName(s.audio_name);
            }

            const liPost = draftPosts.find((p: any) => p.provider === "linkedin");
            if (liPost?.linkedin_settings) {
              const s = liPost.linkedin_settings;
              if (s.visibility === "CONNECTIONS" || s.visibility === "LOGGED_IN") setLinkedinVisibility(s.visibility);
              if (s.disable_reshare === true) setLiDisableReshare(true);
              if (typeof s.alt_text === "string") setLiAltText(s.alt_text);
            }

            const xPost = draftPosts.find((p: any) => p.provider === "x");
            if (xPost?.x_settings) {
              const s = xPost.x_settings;
              if (["following", "mentionedUsers", "subscribers", "verified"].includes(s.reply_settings)) setXReplySettings(s.reply_settings);
              if (s.made_with_ai === true) setAiGenerated(true);
              if (s.paid_partnership === true) setXPaidPartnership(true);
            }

            const bskyPost = draftPosts.find((p: any) => p.provider === "bluesky");
            if (bskyPost?.bluesky_settings) {
              const s = bskyPost.bluesky_settings;
              if (typeof s.language === "string") setBskyLanguage(s.language);
              if (typeof s.alt_text === "string") setBskyAltText(s.alt_text);
              if (["following", "mentioned", "followers", "nobody"].includes(s.reply_gate)) setBskyReplyGate(s.reply_gate);
              if (["sexual", "nudity", "porn"].includes(s.adult_label)) setBskyAdultLabel(s.adult_label);
              if (s.graphic_media === true) setBskyGraphicMedia(true);
              if (s.allow_quotes === false) setBskyAllowQuotes(false);
            }

            const pinPost = draftPosts.find((p: any) => p.provider === "pinterest");
            setPinBoardChoices(choicesFromDraft(draftPosts.filter((p: any) => p.provider === "pinterest")));
            if (pinPost?.pinterest_settings) {
              const s = pinPost.pinterest_settings;
              if (typeof s.link === "string") setPinLink(s.link);
              if (typeof s.alt_text === "string") setPinAltText(s.alt_text);
              if (s.ai_generated === true) setAiGenerated(true);
              if (typeof s.cover_offset_ms === "number") setPinCoverSeconds(String(s.cover_offset_ms / 1000));
            }

            setDraftEditGroupId(draftGroupId);
            setStep("details");
          } else {
            alert("Draft not found. It may have already been deleted.");
            window.location.href = "/drafts";
          }
        } catch (e: any) {
          alert("Failed to load draft: " + (e?.message || "Unknown error"));
          window.location.href = "/drafts";
        }
      }

      // Open a stored video from Drafts or a clip from AI Clips.
      const query = new URLSearchParams(window.location.search);
      const preloadUploadId = query.get("uploadId");
      const preloadTitle = query.get("title");
      const preloadRenderJob = query.get("renderJob");
      const preloadSourceUploadId = query.get("sourceUploadId");
      if (preloadUploadId && !draftGroupId) {
        try {
          const headers = { Authorization: `Bearer ${data.session.access_token}` };
          const res = await fetch(`/api/uploads/${encodeURIComponent(preloadUploadId)}`, { headers });
          const uploadJson = await res.json();
          if (!res.ok || !uploadJson.ok || !uploadJson.upload) throw new Error("Video not found");

          // A retry can change the render job after the link was made.
          const renderingJob: string | null = uploadJson.upload.render_status
            ? uploadJson.upload.render_job_id
            : preloadRenderJob;
          let previewUrl = uploadJson.signedUrl;
          if (renderingJob && preloadSourceUploadId) {
            const srcRes = await fetch(`/api/uploads/${encodeURIComponent(preloadSourceUploadId)}`, { headers });
            previewUrl = (await srcRes.json()).signedUrl;
          }
          if (!previewUrl && !renderingJob) throw new Error("Video unavailable");

          setLastUploadId(preloadUploadId);
          const name = videoName(uploadJson.upload.file_path);
          setSavedVideoName(name);
          // URLSearchParams already decoded the title, including any % in it.
          if (preloadTitle) setTitle(preloadTitle);
          else {
            autoTitle.current = uploadTitle(name);
            setTitle(autoTitle.current);
          }
          if (typeof uploadJson.upload.file_size === "number") setUploadFileSize(uploadJson.upload.file_size);
          if (renderingJob) setRenderJobId(renderingJob);
          if (previewUrl) {
            setVideoPreviewUrl(previewUrl);
            const epoch = videoEpoch.current;
            extractMetaAndThumbFromUrl(previewUrl).then((meta) => {
              if (epoch !== videoEpoch.current) return;
              // A captioned clip gets its own frame when rendering finishes.
              if (meta.thumb && !(renderingJob && preloadSourceUploadId)) setAutoThumb(meta.thumb);
              if (meta.width) setVideoWidth(meta.width);
              if (meta.height) setVideoHeight(meta.height);
              if (meta.duration) setVideoDuration(meta.duration);
            });
          }
          setStep("details");
        } catch (e) {
          console.error(e);
          alert(preloadTitle !== null || preloadRenderJob || preloadSourceUploadId
            ? "Could not load this clip. Go back to AI Clips and try again."
            : "Could not open this video. Go back to Drafts and try again.");
        }
      }
    }
    loadSession();
  }, []);

  /** Asks TikTok about one account and stores the answer, unless `cancelled` says it's no longer wanted. */
  async function loadTtCreatorInfo(accountId: string, token: string, cancelled: () => boolean = () => false) {
    let info: TtCreatorInfo | null = null;
    let problem = "Failed to load TikTok creator info";
    try {
      const res = await fetch(`/api/tiktok/creator-info?accountId=${encodeURIComponent(accountId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.ok) info = json.creator_info;
      else problem = json.error || problem;
    } catch (e: any) {
      problem = e?.message || problem;
    }
    if (cancelled()) return;
    if (info) {
      const loaded = info;
      setTtCreatorInfoMap((prev) => ({ ...prev, [accountId]: loaded }));
    }
    setTtCreatorErrorsMap(({ [accountId]: _old, ...others }) => (info ? others : { ...others, [accountId]: problem }));
  }

  // Asks again about the accounts that can't post or couldn't be read. The old answer stays until the
  // new one is in, so posting is blocked meanwhile.
  async function recheckTikTok() {
    const ids = (selectedAccountIds.tiktok || []).filter((id) => ttCreatorErrorsMap[id] || ttCreatorInfoMap[id]?.can_post === false);
    setTtRechecking(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token) await Promise.all(ids.map((id) => loadTtCreatorInfo(id, token)));
    } finally {
      setTtRechecking(false);
    }
  }

  // A different set of accounts needs its own audience and confirmations.
  const selectedTtAccountIdsKey = (selectedAccountIds.tiktok || []).join(",");
  useEffect(() => {
    setTtPrivacyLevel("");
    setTtConsentChecked(false);
    setTtContentRightsChecked(false);
  }, [selectedTtAccountIdsKey]);

  // Wait for every account before offering their shared choices.
  const ttCreatorLoading = (selectedAccountIds.tiktok || []).some((id) => !ttCreatorInfoMap[id] && !ttCreatorErrorsMap[id]);
  useEffect(() => {
    if (!selectedPlatforms.includes("tiktok")) return;
    const ids = (selectedAccountIds.tiktok || []).filter(Boolean);
    if (ids.length === 0) return;
    const missing = ids.filter((id) => !ttCreatorInfoMap[id] && !ttCreatorErrorsMap[id]);
    if (missing.length === 0) return;

    let cancelled = false;

    async function fetchAll() {
      const session = await supabase.auth.getSession().catch(() => null);
      if (cancelled) return;
      const token = session?.data.session?.access_token;
      if (!token) {
        const errors = Object.fromEntries(missing.map((id) => [id, "Couldn't check your TikTok settings. Please sign in again."]));
        setTtCreatorErrorsMap((prev) => ({ ...prev, ...errors }));
        return;
      }
      await Promise.all(missing.map((accountId) => loadTtCreatorInfo(accountId, token, () => cancelled)));
    }

    fetchAll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlatforms, selectedTtAccountIdsKey]);

  // Aggregate creator info across all selected TikTok accounts. Used to drive the single
  // visible TikTok settings card while staying TikTok-compliant per account:
  // - privacy_level_options: intersection (the user picks ONE level all accounts support)
  // - max_video_post_duration_sec: min positive value (most restrictive limit wins)
  // - can_post: all accounts must be eligible
  // - comment/duet/stitch: "any disabled" + "all disabled" flags; per-account flags are
  //   re-derived at submit time so one account's disabled state doesn't suppress another
  const ttAggregate = useMemo(() => {
    const ids = (selectedAccountIds.tiktok || []).filter((id) => ttCreatorInfoMap[id]);
    if (ids.length === 0) return null;
    const infos = ids.map((id) => ttCreatorInfoMap[id]);
    const acctList = platformAccountsList.tiktok || [];
    const nicknameFor = (id: string) => {
      const info = ttCreatorInfoMap[id];
      if (info?.nickname) return info.nickname;
      return acctList.find((a) => a.id === id)?.profileName || "Account";
    };

    const privacyOptions = infos.reduce<string[]>(
      (acc, info) => acc.filter((o) => info.privacy_level_options.includes(o)),
      [...infos[0].privacy_level_options]
    );

    const anyCommentDisabled = infos.some((i) => i.comment_disabled);
    const allCommentDisabled = infos.every((i) => i.comment_disabled);
    const anyDuetDisabled = infos.some((i) => i.duet_disabled);
    const allDuetDisabled = infos.every((i) => i.duet_disabled);
    const anyStitchDisabled = infos.some((i) => i.stitch_disabled);
    const allStitchDisabled = infos.every((i) => i.stitch_disabled);

    const positiveMax = infos.map((i) => i.max_video_post_duration_sec).filter((n) => n > 0);
    const maxDuration = positiveMax.length > 0 ? Math.min(...positiveMax) : 0;

    const canPost = infos.every((i) => i.can_post);

    // Affected-account name lists for UI hints
    const namesWith = (pred: (i: TtCreatorInfo) => boolean) =>
      ids.filter((_, idx) => pred(infos[idx])).map(nicknameFor);

    return {
      ids,
      privacyOptions,
      anyCommentDisabled,
      allCommentDisabled,
      anyDuetDisabled,
      allDuetDisabled,
      anyStitchDisabled,
      allStitchDisabled,
      maxDuration,
      canPost,
      nicknames: ids.map(nicknameFor),
      commentDisabledAccounts: namesWith((i) => i.comment_disabled),
      duetDisabledAccounts: namesWith((i) => i.duet_disabled),
      stitchDisabledAccounts: namesWith((i) => i.stitch_disabled),
      // "Name: reason" where there is more than one account to tell apart.
      cannotPostReasons: ids
        .filter((id) => !ttCreatorInfoMap[id].can_post)
        .map((id) => {
          const reason = ttCreatorInfoMap[id].reason || "TikTok doesn't let this account post right now";
          return ids.length > 1 ? `${nicknameFor(id)}: ${reason}` : reason;
        }),
    };
  }, [selectedAccountIds.tiktok, ttCreatorInfoMap, platformAccountsList.tiktok]);

  // Surface per-account errors as a single string so existing single-banner UI keeps working.
  // Listing the affected account names lets the user know exactly which one to reconnect.
  const ttCreatorError = useMemo(() => {
    const ids = (selectedAccountIds.tiktok || []).filter((id) => ttCreatorErrorsMap[id]);
    if (ids.length === 0) return null;
    const acctList = platformAccountsList.tiktok || [];
    const lines = ids.map((id) => {
      const name = acctList.find((a) => a.id === id)?.profileName || "Account";
      return `${name}: ${ttCreatorErrorsMap[id]}`;
    });
    return lines.join(" • ");
  }, [selectedAccountIds.tiktok, ttCreatorErrorsMap, platformAccountsList.tiktok]);

  // Enforce branded content constraint: if branded content selected, SELF_ONLY not allowed
  useEffect(() => {
    if (ttBrandContent && ttPrivacyLevel === "SELF_ONLY") {
      setTtPrivacyLevel("");
    }
  }, [ttBrandContent, ttPrivacyLevel]);

  // Read video duration from file metadata
  useEffect(() => {
    if (!file) { setVideoDuration(null); return; }
    const video = document.createElement("video");
    video.preload = "metadata";
    const url = URL.createObjectURL(file);
    video.src = url;
    video.onloadedmetadata = () => {
      setVideoDuration(video.duration);
      setVideoWidth(video.videoWidth);
      setVideoHeight(video.videoHeight);
      URL.revokeObjectURL(url);
    };
    video.onerror = () => URL.revokeObjectURL(url);
    return () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (burnJobId !== null || videoWidth === null || videoHeight === null) return;
    setSourceVertical(videoHeight > videoWidth);
  }, [videoWidth, videoHeight, burnJobId]);

  // Closing or reloading the tab would lose an upload in progress, so ask first.
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  // YouTube only treats vertical/square videos up to 3 minutes as Shorts. Default
  // to Short, but fall back to a regular video when the file can't qualify.
  useEffect(() => {
    if (ytFormatChosenRef.current) return;
    if (videoWidth === null || videoHeight === null) return;
    const fitsShort = videoWidth <= videoHeight && (videoDuration === null || videoDuration <= 180);
    setYtIsShort(fitsShort);
  }, [videoWidth, videoHeight, videoDuration]);

  // Object URL for the live post preview panel
  useEffect(() => {
    if (!file) { setVideoPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setVideoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Swap the post-preview + thumbnail to a freshly produced upload (conversion or burn output).
  // Fetches a signed URL, points videoPreviewUrl at it, then re-extracts thumbnail + dims so
  // the YouTube/TikTok/etc. previews and the Enhance Video panel reflect the new clip.
  // Returns the dims so callers can decide downstream actions (e.g. skip 9:16 convert if
  // the source is already portrait).
  // Unless `keepThumbnail` is set, a stored frame of the old clip is dropped so the new one is used.
  async function swapPreviewToUpload(uploadId: string, token: string, { keepThumbnail = false } = {}): Promise<{ width: number | null; height: number | null }> {
    const epoch = videoEpoch.current;
    try {
      const res = await fetch(`/api/uploads/${uploadId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.ok || !json.signedUrl || epoch !== videoEpoch.current) return { width: null, height: null };
      setVideoPreviewUrl(json.signedUrl);
      if (keepThumbnail && json.upload?.file_path) setSavedVideoName(videoName(json.upload.file_path));
      if (typeof json.upload?.file_size === "number") setUploadFileSize(json.upload.file_size);
      const meta = await extractMetaAndThumbFromUrl(json.signedUrl);
      if (epoch !== videoEpoch.current) return { width: null, height: null };
      if (meta.thumb) {
        setAutoThumb(meta.thumb);
        if (!keepThumbnail && isAutoThumbnailPath(lastThumbnailPathRef.current)) {
          setLastThumbnailPath(null);
          // A data: preview is a picture the user just picked; anything else showed the old frame.
          setThumbnailPreview((cur) => (cur?.startsWith("data:") ? cur : null));
        }
      }
      if (meta.width) setVideoWidth(meta.width);
      if (meta.height) setVideoHeight(meta.height);
      if (meta.duration) setVideoDuration(meta.duration);
      return { width: meta.width, height: meta.height };
    } catch {
      return { width: null, height: null };
    }
  }

  // Poll vertical conversion job status
  useEffect(() => {
    if (!conversionJobId || conversionStatus === "done" || conversionStatus === "failed") return;
    conversionPollStart.current = pollStartFor(conversionPollStart.current, conversionJobId, Date.now());
    const { startedAt } = conversionPollStart.current;
    let cancelled = false;
    const interval = setInterval(async () => {
      if (jobPollTimedOut(startedAt, Date.now())) {
        clearInterval(interval);
        setConversionStatus("failed");
        setConversionError(JOB_TOO_LONG_MESSAGE);
        return;
      }
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch(`/api/conversions/${conversionJobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (cancelled) return;
        if (json.ok && json.job) {
          setConversionStatus(json.job.status);
          if (json.job.status === "done") {
            setVerticalUploadId(json.job.result_upload_id);
            swapPreviewToUpload(json.job.result_upload_id, token);
          }
          if (json.job.status === "failed") setConversionError(json.job.error);
        }
      } catch {}
    }, 2500);
    return () => { cancelled = true; clearInterval(interval); };
  }, [conversionJobId, conversionStatus]);

  // Poll overlay burn job status
  useEffect(() => {
    if (!burnJobId || burnStatus === "done" || burnStatus === "failed") return;
    burnPollStart.current = pollStartFor(burnPollStart.current, burnJobId, Date.now());
    const { startedAt } = burnPollStart.current;
    let cancelled = false;
    const interval = setInterval(async () => {
      if (jobPollTimedOut(startedAt, Date.now())) {
        clearInterval(interval);
        setBurnStatus("failed");
        setBurnError(JOB_TOO_LONG_MESSAGE);
        return;
      }
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch(`/api/overlay-burn/${burnJobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (cancelled) return;
        if (json.ok && json.job) {
          setBurnStatus(json.job.status);
          if (json.job.status === "done") {
            setBurnUploadId(json.job.result_upload_id);
            swapPreviewToUpload(json.job.result_upload_id, token);
          }
          if (json.job.status === "failed") setBurnError(json.job.error || "Burn failed");
        }
      } catch {}
    }, 2500);
    return () => { cancelled = true; clearInterval(interval); };
  }, [burnJobId, burnStatus]);

  // Drive conversion progress bar based on status
  useEffect(() => {
    if (conversionStatus === "idle") { setConversionProgress(0); return; }
    if (conversionStatus === "done") { setConversionProgress(100); return; }
    if (conversionStatus === "failed") return;

    // pending: crawl 0→28, processing: crawl 30→88
    // Each tick adds a smaller increment as we get closer to the ceiling
    const ceiling = conversionStatus === "pending" ? 28 : 88;
    const interval = setInterval(() => {
      setConversionProgress((p) => {
        if (p >= ceiling) return p;
        const gap = ceiling - p;
        const increment = Math.max(0.4, gap * 0.03);
        return Math.min(p + increment, ceiling);
      });
    }, 400);

    // Jump to 30 immediately when processing starts
    if (conversionStatus === "processing") {
      setConversionProgress((p) => Math.max(p, 30));
    }

    return () => clearInterval(interval);
  }, [conversionStatus]);

  // Drive burn progress bar
  useEffect(() => {
    if (burnStatus === "idle") { setBurnProgress(0); return; }
    if (burnStatus === "done") { setBurnProgress(100); return; }
    if (burnStatus === "failed") return;

    const ceiling = burnStatus === "pending" ? 15 : burnStatus === "transcribing" ? 55 : 88;
    const interval = setInterval(() => {
      setBurnProgress((p) => {
        if (p >= ceiling) return p;
        const gap = ceiling - p;
        return Math.min(p + Math.max(0.3, gap * 0.025), ceiling);
      });
    }, 400);
    if (burnStatus === "burning") setBurnProgress((p) => Math.max(p, 56));
    return () => clearInterval(interval);
  }, [burnStatus]);

  const ttProblem = useMemo(() => {
    if (!selectedPlatforms.includes("tiktok")) return null;
    if (ttCreatorError) return { message: ttCreatorError };
    if (ttCreatorLoading) return { message: "Checking TikTok settings..." };
    if (!ttAggregate) return { message: "Couldn't load your TikTok accounts. Refresh the page and try again." };
    if (!ttAggregate.canPost) return { message: ttAggregate.cannotPostReasons.join(" • ") };
    if (ttAggregate.privacyOptions.length === 0) {
      return { message: `Your selected TikTok accounts have no overlapping privacy options (${ttAggregate.nicknames.join(", ")}). Uncheck one and post separately.` };
    }
    if (ttBrandContent && ttAggregate.privacyOptions.every((opt) => opt === "SELF_ONLY")) {
      return { message: 'Branded content cannot be set to "Private"' };
    }
    if (!ttPrivacyLevel || !ttAggregate.privacyOptions.includes(ttPrivacyLevel) || (ttBrandContent && ttPrivacyLevel === "SELF_ONLY")) {
      return {
        message: ttPrivacyLevel ? "TikTok no longer offers this choice. Choose who can watch again." : "Choose who can watch your TikTok video.",
        action: { target: "tt-visibility", label: "Choose who can watch" },
      };
    }
    if (!ttConsentChecked || !ttContentRightsChecked) {
      return {
        message: !ttConsentChecked ? "Agree to TikTok's Music Usage Confirmation to continue" : "Confirm your content rights to continue",
        action: { target: !ttConsentChecked ? "tt-consent" : "tt-rights", label: "Confirm your TikTok post" },
      };
    }
    if (ttCommercialToggle && !ttBrandOrganic && !ttBrandContent) {
      return {
        message: "You need to indicate if your content promotes yourself, a third party, or both.",
        action: { target: "tt-disclosure", label: "Choose a disclosure" },
      };
    }
    if (ttAggregate.maxDuration > 0 && videoDuration !== null && videoDuration > ttAggregate.maxDuration) {
      const suffix = ttAggregate.ids.length > 1 ? ` across your selected TikTok accounts` : ` for your account`;
      return { message: `Video exceeds TikTok's maximum duration of ${ttAggregate.maxDuration}s${suffix} (video is ${Math.round(videoDuration)}s).` };
    }
    return null;
  }, [selectedPlatforms, ttCreatorError, ttCreatorLoading, ttAggregate, ttPrivacyLevel, ttCommercialToggle, ttBrandOrganic, ttBrandContent, videoDuration, ttConsentChecked, ttContentRightsChecked]);
  const ttValidationError = ttProblem?.message ?? null;

  async function extractVideoThumbnail(file: File): Promise<Blob | null> {
    return new Promise((resolve) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      const url = URL.createObjectURL(file);
      video.src = url;

      video.onloadedmetadata = () => {
        video.currentTime = Math.min(1, video.duration * 0.1);
      };

      video.onseeked = () => {
        try {
          const canvas = document.createElement("canvas");
          const maxDim = 640;
          const ratio = Math.min(maxDim / video.videoWidth, maxDim / video.videoHeight, 1);
          canvas.width = Math.round(video.videoWidth * ratio);
          canvas.height = Math.round(video.videoHeight * ratio);
          const ctx = canvas.getContext("2d");
          if (!ctx) { URL.revokeObjectURL(url); resolve(null); return; }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            URL.revokeObjectURL(url);
            resolve(blob);
          }, "image/jpeg", 0.82);
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };

      video.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
    });
  }

  // Extract thumbnail + dimensions + duration from a video URL (Supabase signed URL, etc).
  // Two passes so dimensions are reliable even when Supabase CORS isn't configured:
  //   1. Load without crossOrigin to read dims/duration from metadata (always works).
  //   2. Best-effort second load with crossOrigin to capture a thumbnail frame (requires CORS).
  async function extractMetaAndThumbFromUrl(url: string): Promise<{
    thumb: Blob | null;
    width: number | null;
    height: number | null;
    duration: number | null;
  }> {
    const meta = await new Promise<{ width: number | null; height: number | null; duration: number | null }>((resolve) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.src = url;

      let resolved = false;
      const finish = (r: { width: number | null; height: number | null; duration: number | null }) => {
        if (resolved) return;
        resolved = true;
        resolve(r);
      };

      video.onloadedmetadata = () => finish({
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        duration: isFinite(video.duration) ? video.duration : null,
      });
      video.onerror = () => finish({ width: null, height: null, duration: null });
      setTimeout(() => finish({ width: null, height: null, duration: null }), 15000);
    });

    if (meta.width == null) return { thumb: null, ...meta };

    const thumb = await new Promise<Blob | null>((resolve) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = "anonymous";
      video.src = url;

      let resolved = false;
      const finish = (b: Blob | null) => {
        if (resolved) return;
        resolved = true;
        resolve(b);
      };

      video.onloadedmetadata = () => {
        video.currentTime = Math.min(1, (video.duration || 1) * 0.1);
      };
      video.onseeked = () => {
        try {
          const canvas = document.createElement("canvas");
          const maxDim = 640;
          const ratio = Math.min(maxDim / video.videoWidth, maxDim / video.videoHeight, 1);
          canvas.width = Math.round(video.videoWidth * ratio);
          canvas.height = Math.round(video.videoHeight * ratio);
          const ctx = canvas.getContext("2d");
          if (!ctx) { finish(null); return; }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => finish(blob ?? null), "image/jpeg", 0.82);
        } catch {
          finish(null);
        }
      };
      video.onerror = () => finish(null);
      setTimeout(() => finish(null), 10000);
    });

    return { thumb, ...meta };
  }

  function handleFileSelect(f: File | null) {
    setPendingUpload(null);
    setFileSizeError(null);
    setVideoDuration(null);
    setVideoWidth(null);
    setVideoHeight(null);
    setShowUploadConvertPicker(false);
    setFile(f);
    setAutoThumb(null);
    chosenFile.current = f;
    if (f) {
      extractVideoThumbnail(f).then((blob) => {
        if (chosenFile.current === f) setAutoThumb(blob ?? null);
      });
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (uploading || uploadProgress === 100) return;
    const droppedFile = e.dataTransfer.files[0];
    if (!droppedFile) return;
    if (droppedFile.type.startsWith("video/") || (!droppedFile.type && /\.(mp4|mov|avi|webm)$/i.test(droppedFile.name))) {
      handleFileSelect(droppedFile);
    } else {
      setFileSizeError("That file isn't a supported video. Use MP4, MOV, AVI or WebM.");
    }
  }

  function handleThumbnailChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) {
      setThumbnail(f);
      const reader = new FileReader();
      reader.onload = () => setThumbnailPreview(reader.result as string);
      reader.readAsDataURL(f);
    }
  }

  function togglePlatform(key: string) {
    setSelectedPlatforms((prev) =>
      prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key]
    );
  }

  function toggleAccountSelection(provider: string, accountId: string) {
    setSelectedAccountIds((prev) => {
      const current = (prev[provider] || []).filter((id) => platformAccountsList[provider]?.some((a) => a.id === id));
      if (current.includes(accountId)) {
        return { ...prev, [provider]: current.filter((id) => id !== accountId) };
      }
      // One-account platforms (X) behave like radio buttons.
      if (isOneAccountPerPost(provider)) return { ...prev, [provider]: [accountId] };
      return { ...prev, [provider]: [...current, accountId] };
    });
  }

  function insertAtCursor(text: string) {
    const textarea = descriptionRef.current;
    if (!textarea) {
      setDescription((prev) => prev + text);
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = description.substring(0, start);
    const after = description.substring(end);
    setDescription(before + text + after);
    setTimeout(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = start + text.length;
    }, 0);
  }

  function handleEmojiSelect(emoji: string) {
    insertAtCursor(emoji);
    setShowEmojiPicker(false);
  }

  function handleHashtagKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addHashtag();
    } else if (e.key === "Backspace" && hashtagInput === "" && hashtags.length > 0) {
      setHashtags((prev) => prev.slice(0, -1));
    }
  }

  function addHashtag() {
    const tag = hashtagInput.trim().replace(/^#/, "").replace(/,/g, "");
    if (tag && !hashtags.includes(tag)) {
      setHashtags((prev) => [...prev, tag]);
    }
    setHashtagInput("");
  }

  function removeHashtag(tag: string) {
    setHashtags((prev) => prev.filter((t) => t !== tag));
  }

  // YouTube preset functions
  function saveYtPreset() {
    if (!newPresetName.trim()) return;
    const preset: YouTubePreset = {
      name: newPresetName.trim(),
      category: ytCategory,
      visibility: ytVisibility,
      notifySubscribers: ytNotifySubscribers,
      allowEmbedding: ytAllowEmbedding,
      madeForKids: ytMadeForKids,
      publicStats: ytPublicStats,
      tags: ytTags,
      language: ytLanguage,
      license: ytLicense,
    };
    const updated = [...ytPresets.filter((p) => p.name !== preset.name), preset];
    setYtPresets(updated);
    saveOwn(LEGACY_STORAGE_KEYS.ytPresets, updated);
    setNewPresetName("");
    setShowSavePreset(false);
  }

  function loadYtPreset(preset: YouTubePreset) {
    setYtCategory(preset.category);
    if (preset.visibility) setYtVisibility(preset.visibility);
    setYtNotifySubscribers(preset.notifySubscribers);
    setYtAllowEmbedding(preset.allowEmbedding);
    setYtMadeForKids(preset.madeForKids);
    setYtPublicStats(preset.publicStats ?? true);
    if (typeof preset.tags === "string") setYtTags(preset.tags);
    if (typeof preset.language === "string") setYtLanguage(preset.language);
    if (preset.license) setYtLicense(preset.license);
  }

  function deleteYtPreset(name: string) {
    const updated = ytPresets.filter((p) => p.name !== name);
    setYtPresets(updated);
    saveOwn(LEGACY_STORAGE_KEYS.ytPresets, updated);
  }

  /** Forgets what the AI caption and hashtag tools know, for another video or post type. */
  function clearAiTools() {
    aiEpoch.current += 1;
    aiStills.current = null;
    appliedCaption.current = null;
    setAiContext("");
    setAiLoading(false);
    setAiSuggestions([]);
    setAiQuestion(null);
    setAiError(null);
    setCaptionLoading(false);
    setCaptionResult(null);
    setCaptionNotice(null);
  }

  /** The version of the video a post goes out with: the upload, its 9:16 conversion or its overlay burn. */
  const postedUploadId = uploadIdToPost({
    uploadId: lastUploadId, verticalEnabled, verticalUploadId, burnStatus, burnUploadId, burnSourceId,
  });

  /** Stills of the video that will be posted. Sampled once per version; tried again if none came out. */
  function videoStills(token: string) {
    const { key, from } = stillsSource({ uploadId: lastUploadId, postedId: postedUploadId, hasFile: file !== null });
    if (aiStills.current?.key === key) return aiStills.current.stills;

    // Always a fresh link: the one behind the preview stops working after an hour.
    const uploadLink = async (): Promise<string | null> => {
      try {
        const res = await fetch(`/api/uploads/${postedUploadId}`, { headers: { Authorization: `Bearer ${token}` } });
        return (await res.json()).signedUrl ?? null;
      } catch {
        return null;
      }
    };
    const sampling = (async () => {
      for (const place of from) {
        const source = place === "file" ? file : place === "upload" ? await uploadLink() : videoPreviewUrl;
        const stills = source ? await sampleVideoStills(source) : [];
        if (stills.length > 0) return stills;
      }
      return [];
    })();
    aiStills.current = { key, stills: sampling };
    sampling.then((stills) => {
      if (stills.length === 0 && aiStills.current?.stills === sampling) aiStills.current = null;
    });
    return sampling;
  }

  /** Sends what is known about the post to an AI tool. Always resolves to an answer that can be shown. */
  async function askAi(tool: "caption" | "suggest"): Promise<any> {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return { ok: false, error: "Your session has ended. Log in again to use this." };

      const isTextPost = postMode === "text";
      const stills = isTextPost ? null : await videoStills(token);
      const res = await fetch(`/api/ai/${tool}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          isTextPost,
          note: aiContext,
          platforms: selectedPlatforms,
          existingHashtags: hashtags,
          tone: captionTone,
          ...(stills
            ? {
                frames: stills,
                uploadId: lastUploadId,
                title,
                titleIsFilename: title === autoTitle.current,
                filename: file?.name ?? "",
                description: description === appliedCaption.current ? "" : description,
              }
            : { textBody: textPostBody }),
        }),
      });
      const data = await res.json().catch(() => null);
      return data ?? { ok: false, error: "The AI didn't answer. Please try again." };
    } catch {
      return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
    }
  }

  async function handleAiSuggest() {
    if (aiLoading) return;
    const epoch = aiEpoch.current;
    setAiLoading(true);
    setAiQuestion(null);
    setAiError(null);
    setAiSuggestions([]);
    const data = await askAi("suggest");
    if (epoch !== aiEpoch.current) return;
    setAiLoading(false);
    if (data.ok) setAiSuggestions(data.hashtags);
    else if (data.needsContext) setAiQuestion(data.question);
    else setAiError(data.error || "Couldn't suggest hashtags right now. Please try again.");
  }

  const postShape = { platforms: selectedPlatforms, title, isTextPost: postMode === "text" };

  function addSuggestedTag(tag: string) {
    if (!hashtags.includes(tag)) {
      setHashtags((prev) => [...prev, tag]);
    }
    setAiSuggestions((prev) => prev.filter((s) => s.tag !== tag));
  }

  function addAllSuggestedTags() {
    const added = tagsToAdd(hashtags, aiSuggestions.map((s) => s.tag), postShape);
    setHashtags((prev) => [...prev, ...added]);
    setAiSuggestions((prev) => prev.filter((s) => !added.includes(s.tag)));
  }

  const canGenerateCaption = postMode === "text"
    ? Boolean(textPostBody.trim() || aiContext.trim())
    : Boolean(lastUploadId || title.trim() || description.trim() || aiContext.trim());

  async function handleGenerateCaption() {
    if (captionLoading || !canGenerateCaption) return;
    const epoch = aiEpoch.current;
    setCaptionLoading(true);
    setCaptionResult(null);
    setCaptionNotice(null);
    const data = await askAi("caption");
    if (epoch !== aiEpoch.current) return;
    setCaptionLoading(false);
    if (data.ok) {
      setCaptionResult(data);
    } else if (data.needsContext) {
      setCaptionNotice({ text: data.question, isQuestion: true });
      captionNoteRef.current?.focus();
    } else {
      setCaptionNotice({ text: data.error || "Couldn't write a caption right now. Please try again.", isQuestion: false });
    }
  }

  function applyCaption(text: string) {
    if (!captionResult) return;
    if (postMode === "text") {
      setTextPostBody(text);
    } else {
      setDescription(text);
      appliedCaption.current = text;
    }
    const added = tagsToAdd(hashtags, captionResult.hashtags, postShape, text);
    setHashtags((prev) => [...prev, ...added]);
    setCaptionResult(null);
    setShowCaptionPanel(false);
  }

  async function handleScorePost() {
    setScoreLoading(true);
    setViralityScore(null);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Not logged in");

      const isText = postMode === "text";
      const mainPlatform = selectedPlatforms[0] || "youtube";

      const res = await fetch("/api/ai/score", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: isText ? textPostBody.slice(0, 100) : title,
          description: isText ? textPostBody : description,
          platform: mainPlatform,
          hashtags,
          scheduledTime: scheduledForLocal || null,
        }),
      });

      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Scoring failed");

      setViralityScore(data);
    } catch (e: any) {
      alert(e?.message || "AI scoring failed");
    } finally {
      setScoreLoading(false);
    }
  }

  async function doUpload(convertAfter = false) {
    if (!userId || !file || planBlocked || uploading || uploadAbort.current) return;
    const abort = new AbortController();
    uploadAbort.current = abort;
    clearVideoState();
    setUploading(true);
    setUploadProgress(completedUpload ? 95 : 0);
    setReconnecting(false);
    if (!completedUpload) track("upload_started");

    try {
      const pathPrefix = teamId || userId;
      const currentToken = async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || session.user.id !== userId) return null;
        return session.access_token;
      };
      let receipt = completedUpload;
      if (!receipt) {
        const token = await waitForUploadSession(currentToken(), abort.signal);
        if (!token) throw new Error("Sign in again to upload your video.");
        const refusal = await uploadRefusal(file.size, token, undefined, abort.signal);
        if (abort.signal.aborted) return;
        if (refusal) throw new Error(refusal);
        const objectKey = `${pathPrefix}/${Date.now()}-${storageFileName(file.name)}`;
        const id = crypto.randomUUID();
        await uploadWithProgress({
          signal: abort.signal,
          supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
          anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          accessToken: token,
          currentToken,
          onReconnect: setReconnecting,
          bucket: BUCKET,
          path: objectKey,
          file,
          onProgress: (fraction) => setUploadProgress(Math.floor(fraction * 94)),
        });
        receipt = { file, owner: userId, folder: pathPrefix, path: objectKey, id };
        setPendingUpload(receipt);
      }
      setUploadProgress(95);
      const uploadId = await registerCompletedUpload({
        bucket: BUCKET, path: receipt.path, fileSize: file.size, registrationId: receipt.id,
        currentToken, onReconnect: setReconnecting, signal: abort.signal,
      });
      setPendingUpload(null);

      // Save the extracted frame as the thumbnail (the thumbnail picker comes later)
      if (autoThumb) {
        try {
          const autoThumbKey = `${pathPrefix}/thumbnails/${Date.now()}-auto.jpg`;
          const thumbResult = await supabase.storage.from(BUCKET).upload(autoThumbKey, autoThumb, {
            cacheControl: "3600",
            upsert: false,
            contentType: "image/jpeg",
          });
          if (!thumbResult.error) {
            setLastThumbnailPath(autoThumbKey);
          }
        } catch {
          // Non-fatal — thumbnail generation is best-effort
        }
      }

      setLastUploadId(uploadId);
      setUploadFileSize(file.size);
      if (!changingVideo.current) {
        autoTitle.current = uploadTitle(file.name);
        setTitle(autoTitle.current);
      }
      changingVideo.current = false;

      if (convertAfter) {
        setVerticalEnabled(true);
        // startConversion needs the ID immediately since state hasn't updated yet
        await startConversion(uploadId);
      }

      track("upload_done");
      setUploadProgress(100);
      setTimeout(() => {
        setStep("details");
        setUploadProgress(0);
      }, 500);
    } catch (e: any) {
      if (abort.signal.aborted) { setUploadProgress(0); return; }
      if (e instanceof RegistrationRefused) setPendingUpload(null);
      track("upload_failed");
      console.error(e);
      alert(e?.message || "Upload failed");
    } finally {
      uploadAbort.current = null;
      setUploading(false);
    }
  }

  async function handleSchedule(asDraft = false, connectAfterSave = false) {
    const isTextPost = postMode === "text";
    if (!userId || scheduling || planBlocked) return;
    if (!asDraft && accountProblem) {
      document.getElementById("publish-to")?.scrollIntoView({ block: "center" });
      return;
    }
    if (!asDraft && ytVisibilityProblem) {
      focusPostField("yt-visibility");
      return;
    }
    if (!asDraft && selectedPlatforms.includes("tiktok") && ttValidationError) {
      if (ttProblem?.action) focusPostField(ttProblem.action.target);
      return;
    }
    if (!isTextPost && !lastUploadId) return;
    if (isTextPost && !textPostBody.trim()) {
      alert(asDraft ? "Write something to save this draft." : "Write something to post.");
      return;
    }

    if (selectedPlatforms.length === 0) {
      alert(asDraft ? "Pick at least one platform to save this draft." : "Pick at least one platform to post to.");
      return;
    }
    if (!asDraft && scheduleType !== "now" && isPastLocalTime(scheduledForLocal, Date.now())) {
      setShowSchedulePicker(true);
      alert(PAST_TIME_MESSAGE);
      return;
    }
    if (!asDraft && captionProblem) {
      alert(captionProblem);
      return;
    }
    if (!asDraft && pinBoardProblem) {
      alert(pinBoardProblem);
      return;
    }
    // Guard: vertical conversion still in progress (after a failed one, the original is posted)
    if (!isTextPost && conversionRunning(verticalEnabled, conversionStatus)) {
      alert("Vertical conversion still in progress. Please wait for it to finish.");
      return;
    }

    // Guard: overlay burn still in progress
    if (!isTextPost && burnJobId && burnStatus !== "done" && burnStatus !== "failed") {
      alert("Overlay burn still in progress. Please wait.");
      return;
    }

    setScheduling(true);

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Not logged in");

      // A thumbnail the user picked always wins over the saved frame.
      let thumbnailPath = lastThumbnailPath;
      if (!isTextPost && thumbnail && uploadedThumbnail.current !== thumbnail) {
        const image = await toJpegThumbnail(thumbnail);
        const name = image === thumbnail ? storageFileName(thumbnail.name) : "thumbnail.jpg";
        const thumbKey = `${teamId || userId}/thumbnails/${Date.now()}-custom-${name}`;
        const thumbResult = await supabase.storage.from(BUCKET).upload(thumbKey, image, {
          cacheControl: "3600",
          upsert: false,
          contentType: image.type || "image/jpeg",
        });
        if (thumbResult.error) {
          throw new Error("Your thumbnail couldn't be uploaded. Try again or pick another image.");
        }
        uploadedThumbnail.current = thumbnail;
        thumbnailPath = thumbKey;
        setLastThumbnailPath(thumbKey);
      }

      // Preloaded videos (AI Clips without captions, link imports) skip the upload step that
      // normally saves the auto-extracted frame, so save it here. Captioned AI clips are left to
      // the render workflow, which stores the captioned frame.
      if (!thumbnailPath && autoThumb && !renderJobId) {
        try {
          const thumbKey = `${teamId || userId}/thumbnails/${Date.now()}-auto.jpg`;
          const r = await supabase.storage.from(BUCKET).upload(thumbKey, autoThumb, {
            cacheControl: "3600",
            upsert: false,
            contentType: "image/jpeg",
          });
          if (!r.error) {
            thumbnailPath = thumbKey;
            setLastThumbnailPath(thumbKey);
          }
        } catch {
          // Non-fatal
        }
      }

      // Taken after the uploads above, which can take a while on a slow connection.
      const scheduledForIso = scheduleType === "now" ? new Date().toISOString() : toIsoFromDatetimeLocal(scheduledForLocal);

      // Create a separate scheduled post for each selected platform × selected account. Pressing the
      // button again after a partial failure continues the same attempt.
      if (!scheduleAttempt.current || scheduleAttempt.current.draft !== asDraft) {
        scheduleAttempt.current = { draft: asDraft, groupId: crypto.randomUUID(), done: new Set(), unsure: false };
      }
      const attempt = scheduleAttempt.current;
      const groupId = attempt.groupId;
      if (attempt.unsure) {
        // Last time a request got no answer, so ask which rows were created before sending any again.
        const { data: existing, error: existingError } = await supabase
          .from("scheduled_posts")
          .select("provider, platform_account_id")
          .eq("group_id", groupId);
        if (existingError) {
          throw new Error("We couldn't check which posts were already created. Check your connection and try again.");
        }
        for (const row of existing ?? []) {
          attempt.done.add(targetKey(row.provider, row.platform_account_id));
          // A post sent without an account is saved with the only connected one.
          attempt.done.add(targetKey(row.provider, null));
        }
        attempt.unsure = false;
      }
      const platformsToSchedule = selectedPlatforms.filter((p) => {
        if (isTextPost && !TEXT_POST_PLATFORMS.has(p)) return false;
        return true;
      });

      // X takes one account per post (the picker allows only one; this is a backstop).
      const accountsFor = (platform: string) => {
        const ids = (selectedAccountIds[platform] || []).filter((id) =>
          id && (!asDraft || !connectedAccounts || platformAccountsList[platform]?.some((a) => a.id === id))
        );
        return isOneAccountPerPost(platform) ? ids.slice(0, 1) : ids;
      };
      const targets = postTargets(platformsToSchedule, accountsFor);
      const totalPostsToCreate = targets.length;

      const createPost = async ({ platform, accountId }: PostTarget): Promise<string | null> => {
        const body: any = {
          group_id: groupId,
          provider: platform,
          platform_account_id: accountId,
          scheduled_for: scheduledForIso,
          status: asDraft ? "draft" : "scheduled",
          publish_now: !asDraft && scheduleType === "now" ? true : undefined,
        };
        // The platform's own caption, if one was written, with the hashtags added.
        const customText = (platformDescOverrides[platform] || "").trim();
        const customDescription = customText ? withHashtags(customText, hashtags) : undefined;

        if (isTextPost) {
          body.post_type = "text";
          body.text_post_content = {
            body: customText || textPostBody,
            hashtags,
            link_url: linkPreview?.url,
            link_title: linkPreview?.title,
            link_description: linkPreview?.description,
            link_image: linkPreview?.image,
            link_domain: linkPreview?.domain,
          };
          // LinkedIn visibility and resharing for text posts
          if (platform === "linkedin") {
            body.linkedin_settings = { visibility: linkedinVisibility, disable_reshare: liDisableReshare || undefined };
          }
          // X reply settings and paid-partnership label apply to text posts too
          if (platform === "x") {
            body.x_settings = {
              reply_settings: xReplySettings !== "everyone" ? xReplySettings : undefined,
              paid_partnership: xPaidPartnership || undefined,
            };
          }
        } else {
          body.upload_id = postedUploadId;
          body.title = title || null;
          // Hashtags are entered as a separate input but the worker doesn't read them as
          // a column — append them to whichever description field the worker reads so they
          // actually show up in the published caption on every platform.
          body.description = customDescription ?? (withHashtags(description, hashtags) || null);
          // "" says a YouTube draft's visibility is still to be chosen. The other platforms don't use it.
          body.privacy_status = platform === "tiktok" ? ttPrivacyLevel : platform === "youtube" ? ytVisibility : ytVisibility || undefined;
          body.hashtags = hashtags;
        }

        // Stored for every video post so the Scheduled page can show it; the worker only sends it
        // to platforms that take a custom thumbnail (YouTube, Facebook, Instagram, LinkedIn).
        if (!isTextPost && thumbnailPath) {
          body.thumbnail_path = thumbnailPath;
        }

        if (!isTextPost) {
        if (platformTitleOverrides[platform]) body.title = platformTitleOverrides[platform];

        if (platform === "youtube") {
          body.youtube_settings = {
            is_short: ytIsShort,
            category: ytCategory,
            notify_subscribers: ytNotifySubscribers,
            allow_embedding: ytAllowEmbedding,
            made_for_kids: ytMadeForKids,
            public_stats_viewable: ytPublicStats,
            contains_synthetic_media: aiGenerated || undefined,
            has_paid_product_placement: ytPaidPromotion || undefined,
            tags: ytTags.trim() || undefined,
            default_language: ytLanguage || undefined,
            license: ytLicense !== "youtube" ? ytLicense : undefined,
            recording_date: ytRecordingDate || undefined,
            localizations: ytLanguage && ytLocalizations.some((l) => l.language && l.title.trim())
              ? ytLocalizations.filter((l) => l.language && l.title.trim())
              : undefined,
            playlist_id:
              ytPlaylistId && ytSingleAccountId && ytPlaylistsFor === ytSingleAccountId && (accountId === null || accountId === ytSingleAccountId)
              && ytPlaylists.some((pl) => pl.id === ytPlaylistId)
                ? ytPlaylistId
                : undefined,
            title_override: platformTitleOverrides.youtube || undefined,
            description_override: customDescription,
          };
        }

        if (platform === "tiktok") {
          // Per-account derivation: honor each TikTok account's account-level disable
          // flags from creator_info. If the user enabled "Allow comments" but Account A
          // has comments disabled at the account level, Account A's row still posts with
          // comments off (which is what TikTok would do anyway), while Account B's row
          // respects the user's choice.
          const acctInfo = accountId ? ttCreatorInfoMap[accountId] : null;
          const effectiveAllowComments = ttAllowComments && !(acctInfo?.comment_disabled);
          const effectiveAllowDuet = ttAllowDuet && !(acctInfo?.duet_disabled);
          const effectiveAllowStitch = ttAllowStitch && !(acctInfo?.stitch_disabled);
          body.tiktok_settings = {
            privacy_level: ttPrivacyLevel,
            allow_comments: effectiveAllowComments,
            allow_duet: effectiveAllowDuet,
            allow_stitch: effectiveAllowStitch,
            brand_organic_toggle: ttBrandOrganic,
            brand_content_toggle: ttBrandContent,
            aigc_disclosure: aiGenerated,
            cover_timestamp_ms: secondsToMs(ttCoverSeconds, videoDuration),
            title_override: platformTitleOverrides.tiktok || undefined,
            description_override: customDescription,
          };
        }

        if (platform === "facebook") {
          body.facebook_settings = {
            title_override: platformTitleOverrides.facebook || undefined,
            description_override: customDescription,
          };
        }

        if (platform === "instagram") {
          body.instagram_settings = {
            ig_type: igType,
            first_comment: igFirstComment || undefined,
            ai_generated: aiGenerated || undefined,
            collaborators: igCollaborators.trim() || undefined,
            share_to_feed: igShareToFeed ? undefined : false,
            cover_offset_ms: secondsToMs(igCoverSeconds, videoDuration),
            user_tags: igUserTags.trim() || undefined,
            audio_name: igAudioName.trim() || undefined,
            title_override: platformTitleOverrides.instagram || undefined,
            description_override: customDescription,
          };
        }

        if (platform === "linkedin") {
          body.linkedin_settings = {
            title_override: platformTitleOverrides.linkedin || undefined,
            description_override: customDescription,
            visibility: linkedinVisibility !== "PUBLIC" ? linkedinVisibility : undefined,
            disable_reshare: liDisableReshare || undefined,
            alt_text: liAltText.trim() || undefined,
          };
        }

        if (platform === "bluesky") {
          body.bluesky_settings = {
            title_override: platformTitleOverrides.bluesky || undefined,
            description_override: customDescription,
            language: bskyLanguage || undefined,
            alt_text: bskyAltText.trim() || undefined,
            reply_gate: bskyReplyGate !== "everyone" ? bskyReplyGate : undefined,
            adult_label: bskyAdultLabel || undefined,
            graphic_media: bskyGraphicMedia || undefined,
            allow_quotes: bskyAllowQuotes ? undefined : false,
          };
        }

        if (platform === "x") {
          body.x_settings = {
            description_override: customDescription,
            reply_settings: xReplySettings !== "everyone" ? xReplySettings : undefined,
            made_with_ai: aiGenerated || undefined,
            paid_partnership: xPaidPartnership || undefined,
          };
        }

        if (platform === "pinterest") {
          const pinAccountId = accountId ?? pinAccountIds[0] ?? "";
          const board = boardToSave(pinBoardChoices, pinAccountId, pinBoards[pinAccountId], asDraft);
          body.pinterest_settings = {
            board_id: board.boardId,
            board_section_id: sectionToSave(board, pinSections[sectionsKey(pinAccountId, board.boardId)], asDraft),
            link: pinLink.trim() || undefined,
            alt_text: pinAltText.trim() || undefined,
            ai_generated: aiGenerated || undefined,
            cover_offset_ms: secondsToMs(pinCoverSeconds, videoDuration),
          };
        }
        } // end !isTextPost block

        if (asDraft) {
          attachDraftBase(body, isTextPost
            ? { title: "", description: textPostBody, hashtags }
            : { title, description, hashtags });
        }

        const res = await fetch("/api/scheduled-posts/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        });

        // No readable answer (a timeout, say) counts as a dropped connection: the row may exist.
        const out = await res.json();
        if (res.ok && out?.scheduledPost?.id) return null;
        if (out?.code === "account_not_connected") {
          if (connectedAccounts) {
            setConnectedAccounts((prev) => {
              if (!prev) return prev;
              const remaining = (prev[platform] ?? []).filter((a) => a.id !== accountId);
              const next = { ...prev, [platform]: remaining };
              if (!remaining.length) delete next[platform];
              return next;
            });
          }
          return `Connect ${platformName(platform)} to publish this post.`;
        }
        return out?.error || (asDraft ? "Could not save this draft." : "Could not submit this post.");
      };

      const { failures, connectionLost } = await createMissingPosts(targets, attempt.done, createPost);
      attempt.unsure = connectionLost;
      const accountFor = ({ platform, accountId }: PostTarget) => {
        const accounts = platformAccountsList[platform] ?? [];
        return accounts.length > 1 ? accounts.find((a) => a.id === accountId)?.profileName ?? null : null;
      };
      const labelFor = (target: PostTarget) => {
        const name = platformName(target.platform);
        const account = accountFor(target);
        return account ? `${name} (${account})` : name;
      };
      const errors = failures.map(({ target, error }) => postError(target.platform, accountFor(target), error));

      if (totalPostsToCreate === 0 || errors.length === totalPostsToCreate) {
        throw new Error(errors.join("\n") || "None of the selected platforms take text posts.");
      }

      // Every post created: now safe to delete the old draft. On a partial failure it stays, so no
      // platform's settings are lost.
      if (draftEditGroupId && mayDeleteEditedDraft(totalPostsToCreate, errors.length)) {
        await fetch(`/api/scheduled-posts?groupId=${encodeURIComponent(draftEditGroupId)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
      }

      if (errors.length > 0) {
        // Stay here with only the failed ones selected, so nothing has to be typed again.
        const left = selectionAfterFailure(failures.map((f) => f.target));
        setSelectedPlatforms(left.platforms);
        setSelectedAccountIds((prev) => ({ ...prev, ...left.accountIds }));
        const failedKeys = new Set(failures.map((f) => targetKey(f.target.platform, f.target.accountId)));
        const created = targets.filter((t) => !failedKeys.has(targetKey(t.platform, t.accountId))).map(labelFor);
        const action = asDraft ? "saved" : scheduleType === "now" ? "submitted" : "scheduled";
        alert(
          `${action[0].toUpperCase() + action.slice(1)}: ${created.join(", ")}\n\nNot ${action}:\n${errors.join("\n")}\n\n` +
          "Only the ones that didn't go through are still selected. Try again here to retry just those."
        );
        return;
      }

      if (asDraft) {
        window.location.href = connectAfterSave ? "/settings?tab=connected" : "/drafts";
        return;
      }
      if (!isTextPost && ytVisibility && platformsToSchedule.includes("youtube")) {
        safeSet(window.localStorage, accountStorageKey(YT_VISIBILITY_KEY, userId), ytVisibility);
      }
      track("post_submitted", { first_post: firstPost.current, when: scheduleType, platform_count: platformsToSchedule.length });
      window.location.href = firstPost.current ? `/uploads/done?group=${groupId}` : "/scheduled";
    } catch (e: any) {
      console.error(e);
      alert(e?.message || (asDraft ? "Could not save this draft." : "Could not submit this post."));
    } finally {
      setScheduling(false);
    }
  }

  async function handleSelectQueue() {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch(`/api/queue/next-slot?tz=${encodeURIComponent(tz)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);

      if (!json?.hasSchedule) {
        // No queue schedule — show a gentle prompt
        alert("You haven't set up a queue schedule yet. Go to Settings → Queue to add your preferred posting times.");
        return;
      }
      if (!json?.slot) {
        alert("No available queue slots in the next 28 days. Check your queue schedule in Settings → Queue.");
        return;
      }

      const slotDate = new Date(json.slot);
      const pad = (n: number) => String(n).padStart(2, "0");
      const local = `${slotDate.getFullYear()}-${pad(slotDate.getMonth() + 1)}-${pad(slotDate.getDate())}T${pad(slotDate.getHours())}:${pad(slotDate.getMinutes())}`;
      setScheduledForLocal(local);
      setScheduleNotice(null);
      setScheduleType("scheduled");
      setShowScheduleActions(false);
      setShowSchedulePicker(false);
      setQueuePreview(json.slotFormatted || new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(slotDate));
    } catch {
      alert("Failed to find next queue slot. Please try again.");
    }
  }


  function loadTemplate(t: PostTemplate) {
    // Older templates and ones saved without "Include title" leave the current title alone.
    const savedTitle = templateTitle(t);
    if (savedTitle !== null) setTitle(savedTitle);
    setDescription(t.description);
    setHashtags(t.hashtags);
    setSelectedPlatforms(
      t.platforms.filter(
        (p) => enabledPlatforms.some((pl) => pl.key === p)
      )
    );
    if (t.version === 2) {
      setPlatformDescOverrides(t.descriptionOverrides ?? {});
      if (savedTitle !== null) setPlatformTitleOverrides(t.titleOverrides ?? {});
    }

    // Per-platform settings; only fields the template has are applied. TikTok never has any
    // (see postTemplates.ts).
    const s = t.settings ?? {};
    const y = s.youtube ?? {};
    if (y.isShort !== undefined) {
      setYtIsShort(y.isShort);
      ytFormatChosenRef.current = true;
    }
    if (y.category !== undefined && YOUTUBE_CATEGORIES.some((c) => c.value === y.category)) setYtCategory(y.category as YouTubeCategory);
    if (y.visibility !== undefined) setYtVisibility(y.visibility);
    if (y.notifySubscribers !== undefined) setYtNotifySubscribers(y.notifySubscribers);
    if (y.allowEmbedding !== undefined) setYtAllowEmbedding(y.allowEmbedding);
    if (y.madeForKids !== undefined) setYtMadeForKids(y.madeForKids);
    if (y.publicStats !== undefined) setYtPublicStats(y.publicStats);
    if (y.tags !== undefined) setYtTags(y.tags);
    if (y.language !== undefined) setYtLanguage(y.language);
    if (y.license !== undefined) setYtLicense(y.license);
    // Only used if the playlist belongs to the selected channel (checked when rendering and scheduling).
    if (y.playlistId !== undefined) setYtPlaylistId(y.playlistId);
    const ig = s.instagram ?? {};
    if (ig.igType !== undefined) setIgType(ig.igType);
    if (ig.firstComment !== undefined) setIgFirstComment(ig.firstComment);
    if (ig.collaborators !== undefined) setIgCollaborators(ig.collaborators);
    if (ig.shareToFeed !== undefined) setIgShareToFeed(ig.shareToFeed);
    if (s.linkedin?.visibility !== undefined) setLinkedinVisibility(s.linkedin.visibility);
    if (s.linkedin?.disableReshare !== undefined) setLiDisableReshare(s.linkedin.disableReshare);
    if (s.x?.replySettings !== undefined) setXReplySettings(s.x.replySettings);
    if (s.bluesky?.language !== undefined) setBskyLanguage(s.bluesky.language);
    if (s.bluesky?.replyGate !== undefined) setBskyReplyGate(s.bluesky.replyGate);
    if (s.bluesky?.allowQuotes !== undefined) setBskyAllowQuotes(s.bluesky.allowQuotes);
    const pin = s.pinterest;
    if (pin?.boardId !== undefined) {
      const allPinIds = (platformAccountsList.pinterest ?? []).map((a) => a.id);
      setPinBoardChoices((prev) => applyTemplateBoard(prev, allPinIds, pinBoards, pin.boardId ?? "", pin.boardSectionId ?? ""));
    }
    if (s.pinterest?.link !== undefined) setPinLink(s.pinterest.link);
    setShowTemplatesMenu(false);
  }

  function saveCurrentTemplate(name: string) {
    const templateBoard = pinBoardOf(pinAccountIds[0] ?? "");
    const settings: TemplateSettings = {
      youtube: {
        isShort: ytIsShort,
        category: ytCategory,
        visibility: ytVisibility || undefined,
        notifySubscribers: ytNotifySubscribers,
        allowEmbedding: ytAllowEmbedding,
        madeForKids: ytMadeForKids,
        publicStats: ytPublicStats,
        tags: ytTags,
        language: ytLanguage,
        license: ytLicense,
        playlistId: ytPlaylistId,
      },
      instagram: {
        igType, firstComment: igFirstComment, collaborators: igCollaborators, shareToFeed: igShareToFeed,
      },
      linkedin: { visibility: linkedinVisibility, disableReshare: liDisableReshare },
      x: { replySettings: xReplySettings },
      bluesky: { language: bskyLanguage, replyGate: bskyReplyGate, allowQuotes: bskyAllowQuotes },
      // A template holds one board: the first account's.
      pinterest: { boardId: templateBoard.boardId, boardSectionId: templateBoard.sectionId, link: pinLink },
    };
    const newTemplate = buildTemplate({
      id: crypto.randomUUID(),
      name,
      includeTitle: templateIncludesTitle,
      title,
      description,
      hashtags,
      platforms: selectedPlatforms,
      titleOverrides: platformTitleOverrides,
      descriptionOverrides: platformDescOverrides,
      settings,
    });
    const updated = [...templates, newTemplate];
    setTemplates(updated);
    saveOwn(LEGACY_STORAGE_KEYS.templates, updated);
    setShowSaveTemplateName(false);
    setNewTemplateName("");
    setTemplateIncludesTitle(false);
    setShowTemplatesMenu(false);
  }

  function deleteTemplate(id: string) {
    const updated = templates.filter((t) => t.id !== id);
    setTemplates(updated);
    saveOwn(LEGACY_STORAGE_KEYS.templates, updated);
  }

  /**
   * Forgets everything made from the previous video, so none of it can end up in a post for the
   * next one. Leaves the chosen file, its extracted frame and the 9:16 style, which belong to the
   * next video by the time an upload starts.
   */
  function clearVideoState() {
    videoEpoch.current += 1;
    clearAiTools();
    autoTitle.current = null;
    scheduleAttempt.current = null;
    setLastUploadId(null);
    setSavedVideoName(null);
    setUploadFileSize(null);
    setRenderJobId(null);
    setThumbnail(null);
    setThumbnailPreview(null);
    setLastThumbnailPath(null);
    uploadedThumbnail.current = null;
    // 9:16 conversion
    setVerticalEnabled(false);
    setConversionJobId(null);
    setConversionStatus("idle");
    setVerticalUploadId(null);
    setConversionError(null);
    setConversionProgress(0);
    // Overlay burn
    setBurnJobId(null);
    setBurnStatus("idle");
    setBurnUploadId(null);
    setBurnSourceId(null);
    setBurnError(null);
    setBurnProgress(0);
  }

  /** The above plus the chosen file and its preview, for a next video that isn't a local file. */
  function clearFileAndPreview() {
    clearVideoState();
    setPendingUpload(null);
    setFile(null);
    chosenFile.current = null;
    setAutoThumb(null);
    setVideoPreviewUrl(null);
    setVideoDuration(null);
    setVideoWidth(null);
    setVideoHeight(null);
    setSourceVertical(false);
  }

  function resetUpload() {
    changingVideo.current = true;
    setStep("upload");
    clearFileAndPreview();
    setUploadProgress(0);
    setShowUploadConvertPicker(false);
    // TikTok wants its privacy, interaction and disclosure choices made fresh for every video.
    setTtPrivacyLevel("");
    setTtConsentChecked(false);
    setTtContentRightsChecked(false);
    setTtAllowComments(false);
    setTtAllowDuet(false);
    setTtAllowStitch(false);
    setTtCommercialToggle(false);
    setTtBrandOrganic(false);
    setTtBrandContent(false);
    // These describe the previous video too.
    setAiGenerated(false);
    setYtPaidPromotion(false);
    setXPaidPartnership(false);
    ytFormatChosenRef.current = false;
    setTtCoverSeconds("");
    setIgCoverSeconds("");
    setPinCoverSeconds("");
  }

  async function startConversion(overrideUploadId?: string, overrideStyle?: "crop" | "blur") {
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    const uploadId = overrideUploadId ?? lastUploadId;
    // Accept an explicit style param so callers don't have to race a setVerticalStyle update.
    const style = overrideStyle ?? verticalStyle;
    if (!token || !uploadId) return;
    const epoch = videoEpoch.current;
    setConversionStatus("pending");
    setConversionError(null);
    let json: any = null;
    try {
      const res = await fetch("/api/conversions", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ upload_id: uploadId, style }),
      });
      json = await res.json();
    } catch {}
    if (epoch !== videoEpoch.current) return;
    if (json?.ok) {
      setConversionJobId(json.jobId);
    } else {
      setConversionStatus("failed");
      setConversionError(json?.error || "Failed to start conversion.");
    }
  }

  /** Give up on a failed 9:16 conversion and post the original video. */
  function postOriginalVideo() {
    setVerticalEnabled(false);
    setConversionJobId(null);
    setConversionStatus("idle");
    setConversionError(null);
  }

  async function openBillingPortal() {
    setOpeningPortal(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Not logged in");
      const res = await fetch("/api/stripe/portal", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json().catch(() => null);
      if (!json?.url) throw new Error(json?.error || "No billing link");
      window.location.href = json.url;
    } catch (e) {
      console.error(e);
      setOpeningPortal(false);
      alert("Couldn't open billing. Please try again, or go to Settings > Subscription.");
    }
  }

  function settingsLink(tab: "subscription" | "connected") {
    return {
      href: postSettingsHref(tab),
      target: "_blank",
      rel: "noopener noreferrer",
      onClick: () => { returningFromSettings.current = true; },
    };
  }

  const connectActions = role === "member" ? (
    <p id="connect-help" tabIndex={-1} className="text-sm text-white/70 focus:outline-2 focus:outline-blue-300">Ask your team owner or an admin to connect an account.</p>
  ) : (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <a
        {...settingsLink("connected")}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 text-sm font-medium text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
      >
        <LinkSimple className="h-4 w-4" weight="bold" />
        Connect account<span className="sr-only"> (opens in a new tab)</span>
      </a>
      {!planBlocked && selectedPlatforms.length > 0 && (postMode === "video" ? lastUploadId : textPostBody.trim()) && (
        <button
          type="button"
          disabled={scheduling}
          onClick={() => handleSchedule(true, true)}
          className="min-h-11 text-sm font-medium text-blue-300 hover:underline focus-visible:outline-2 focus-visible:outline-blue-300 disabled:text-white/60"
        >
          Save as draft and connect
        </button>
      )}
    </div>
  );
  const onlyTikTok = selectedPlatforms.length === 1 && selectedPlatforms[0] === "tiktok";
  const durationLabel = videoLength(videoDuration);
  const postPreview = (
    <PostPreviewPanel
      selectedPlatforms={selectedPlatforms}
      title={title}
      titleOverrides={platformTitleOverrides}
      descriptionOverrides={platformDescOverrides}
      description={postMode === "text" ? textPostBody : description}
      hashtags={hashtags}
      videoPreviewUrl={postMode === "text" ? null : videoPreviewUrl}
      durationLabel={durationLabel}
      thumbnailPreview={postMode === "text" ? null : thumbnailPreview}
      platformAccounts={platformAccounts}
      ttNickname={platformAccounts.tiktok ? ttCreatorInfoMap[platformAccounts.tiktok.id]?.nickname ?? null : null}
      ytIsShort={ytIsShort}
      postMode={postMode}
      linkPreview={linkPreview}
      pinterestBoardName={previewBoardName}
    />
  );
  const videoStill = thumbnailPreview ?? autoThumbUrl;
  const videoIsVertical = sourceVertical || Boolean(verticalEnabled && verticalUploadId);
  const videoInfo = [
    durationLabel,
    videoWidth && videoHeight ? `${videoWidth}×${videoHeight}` : null,
    videoSize(uploadFileSize ?? file?.size),
  ].filter(Boolean).join(" · ");

  return (
    <>
    <div className="relative min-h-screen overflow-x-clip bg-[#050505] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute top-0 left-1/2 h-[620px] w-[900px] -translate-x-1/2 rounded-full bg-gradient-to-b from-blue-500/[0.08] via-purple-500/[0.06] to-transparent blur-3xl" />
        <div className="absolute bottom-0 right-0 h-[520px] w-[520px] rounded-full bg-gradient-to-t from-purple-500/[0.06] to-transparent blur-3xl" />
        <div className="absolute -top-20 left-[-6rem] h-64 w-64 rounded-full bg-pink-500/[0.05] blur-3xl" />
      </div>

      <AppNav confirmLeave={() => !uploading || confirm("Your video is still uploading. Leave this page and cancel it?")} />
      <div className={`relative z-10 mx-auto px-4 pt-6 sm:px-6 sm:pb-6 lg:px-8 lg:py-8 ${step === "upload" ? "max-w-4xl pb-6" : "max-w-7xl"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight sm:text-4xl">
            {draftEditGroupId ? "Edit draft" : "New post"}
          </h1>
          <div role="group" aria-label="Post type" className="flex gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1">
            <button
              type="button"
              disabled={uploading}
              aria-pressed={postMode === "video"}
              onClick={() => {
                if (postMode === "video") return;
                clearAiTools();
                scheduleAttempt.current = null;
                setPostMode("video");
                setStep("upload");
                setSelectedPlatforms(startPlatforms.current);
              }}
              className={`min-h-11 rounded-full border px-2 text-sm font-medium transition-colors sm:px-4 ${postMode === "video" ? "border-blue-400/50 bg-blue-400/20 text-blue-200" : "border-transparent text-white/80 hover:bg-white/10 hover:text-white"}`}
            >
              Video post
            </button>
            <button
              type="button"
              disabled={uploading || uploadProgress === 100}
              aria-pressed={postMode === "text"}
              onClick={() => {
                if (postMode === "text") return;
                clearAiTools();
                scheduleAttempt.current = null;
                setPostMode("text");
                setStep("details");
                setSelectedPlatforms((prev) => prev.filter((p) => TEXT_POST_PLATFORMS.has(p)));
              }}
              className={`min-h-11 rounded-full border px-2 text-sm font-medium transition-colors sm:px-4 ${postMode === "text" ? "border-blue-400/50 bg-blue-400/20 text-blue-200" : "border-transparent text-white/80 hover:bg-white/10 hover:text-white"}`}
            >
              Text post
            </button>
          </div>

        </div>

        {freeRemaining > 0 && (
          <aside className="my-4 rounded-xl border border-violet-400/30 bg-violet-400/10 p-4 text-sm text-white/85">
            <strong>{freeRemaining} free {freeRemaining === 1 ? "post" : "posts"} left.</strong>{" "}
            Send one video or text post to several platforms together and it counts once. Scheduled posts hold a spot until they finish. Failed posts release it. AI Clips and links on X require a plan.
          </aside>
        )}
        {planActive === false && planPastDue && !teamLoading && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-amber-400/30 bg-amber-300/10 p-5 text-sm text-amber-100 sm:p-6">
            {role && role !== "owner" ? (
              <span id="plan-help" tabIndex={-1} className="focus:outline-2 focus:outline-blue-300">Your team&apos;s last payment failed. Ask the team owner to update the card to keep scheduling.</span>
            ) : (
              <>
                <span>Your last payment failed. Update your card to keep scheduling.</span>
                <button type="button" onClick={openBillingPortal} disabled={openingPortal} className="min-h-11 rounded-full bg-amber-300 px-4 text-sm font-semibold text-black transition-colors hover:bg-amber-200 disabled:opacity-70">
                  {openingPortal ? "Opening..." : "Update card"}
                </button>
              </>
            )}
          </div>
        )}
        {planActive === false && !planPastDue && !teamLoading && (
          <div className="mt-6 flex flex-col gap-4 rounded-3xl border border-blue-300/20 bg-gradient-to-r from-blue-400/10 to-purple-400/10 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            {role && role !== "owner" ? (
              <p id="plan-help" tabIndex={-1} className="text-[15px] text-white/85 focus:outline-2 focus:outline-blue-300 sm:text-base">Ask your team owner to choose a plan so you can upload and post.</p>
            ) : (
              <>
                <div>
                  <p className="text-base font-semibold">{canStartTrial ? `Start your ${TRIAL_DAYS}-day free trial to upload and post.` : "Choose a plan to upload and post."}</p>
                  {canStartTrial && <p className="mt-2 text-sm text-white/75">A card is required, and you pay nothing today.</p>}
                </div>
                <Link
                  {...settingsLink("subscription")}
                  className={`inline-flex h-12 shrink-0 items-center justify-center rounded-full px-6 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 ${step === "upload"
                    ? "bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:from-blue-300 hover:to-purple-300"
                    : "border border-white/15 text-white hover:bg-white/10"}`}
                >
                  {canStartTrial ? "Start free trial" : "See plans"}<span className="sr-only"> (opens in a new tab)</span>
                </Link>
              </>
            )}
          </div>
        )}

        {/* Upload Step */}
        {step === "upload" && (
          <div className="mt-8">
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`relative rounded-3xl border border-dashed px-5 py-9 text-center transition-colors sm:px-6 sm:py-14 ${dragOver ? "border-blue-400/60 bg-blue-400/10" : file ? "border-blue-400/45 bg-blue-400/[0.06]" : "border-white/15 bg-white/[0.03] hover:border-blue-300/35 hover:bg-white/[0.05] focus-within:ring-2 focus-within:ring-blue-300"}`}
            >
              {uploadProgress === 100 && !uploading ? (
                <p role="status" className="flex items-center justify-center gap-2 text-emerald-300"><Check weight="bold" /> Video uploaded</p>
              ) : uploading ? (
                <div className="space-y-4">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10">
                    <CloudArrowUp className="h-8 w-8 text-blue-300 motion-safe:animate-pulse" weight="duotone" />
                  </div>
                  <div>
                    <p role="status" className="font-medium text-white">
                      {reconnecting ? "Connection interrupted. Reconnecting…" : uploadProgress >= 94 ? "Saving video…" : "Uploading…"}
                    </p>
                    <p className="mt-1 text-sm text-white/70">{uploadProgress}%</p>
                    <p className="mt-1 text-[13px] text-white/65">
                      {uploadProgress >= 94 ? "Your video has uploaded. Keep this tab open while we save it." :
                        "Keep this tab open. If your connection drops, the upload will resume here."}
                    </p>
                    {(uploadProgress < 94 || reconnecting) && (
                      <button type="button" onClick={() => uploadAbort.current?.abort()} className="mt-2 min-h-11 px-3 text-sm underline">
                        {uploadProgress < 94 ? "Cancel upload" : "Stop retrying"}
                      </button>
                    )}
                  </div>
                  <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress} className="w-full max-w-xs mx-auto h-2 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-blue-400 to-purple-400 transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
                  </div>
                </div>
              ) : file ? (
                <div className="space-y-4">
                  <div className="mx-auto w-fit max-w-full overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10">
                    {autoThumbUrl
                      ? <img src={autoThumbUrl} alt="" className="block h-auto w-auto max-h-36 max-w-56 object-contain" />
                      : <FilmStrip className="m-5 h-7 w-7 text-blue-300" weight="duotone" />}
                  </div>
                  <div>
                    <p className="text-base font-semibold [overflow-wrap:anywhere]">{file.name}</p>
                    <p className="mt-2 text-sm tabular-nums text-white/70">{videoInfo}</p>
                  </div>
                  <div className="flex flex-col items-center gap-4">
                    <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
                      {planActive !== false && (
                        <button type="button" onClick={() => doUpload(false)} disabled={planBlocked} className="h-12 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 px-6 text-[15px] font-semibold text-black hover:from-blue-300 hover:to-purple-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-70">
                          {completedUpload ? "Finish saving" : "Upload video"}
                        </button>
                      )}
                      {planActive !== false && (videoWidth === null || videoHeight === null || videoWidth > videoHeight) && (
                        <button
                          type="button"
                          disabled={planBlocked}
                          aria-expanded={showUploadConvertPicker}
                          onClick={() => setShowUploadConvertPicker((v) => !v)}
                          className="order-last inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 px-4 text-sm font-medium text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:text-white/60 sm:order-none"
                        >
                          <Crop className="h-4 w-4" weight="bold" />
                          {completedUpload ? "Save & convert to 9:16" : "Upload & convert to 9:16"}
                        </button>
                      )}
                      <button type="button" onClick={() => handleFileSelect(null)} className="min-h-11 rounded-full px-3 text-sm text-white/70 hover:text-white">Remove</button>
                    </div>
                    {planActive !== false && <p className="text-[13px] text-white/65">{completedUpload ? "Your file is already uploaded. Finish saving here without uploading it again." : "You’ll choose where and when to post next."}</p>}
                    {showUploadConvertPicker && (videoWidth === null || videoHeight === null || videoWidth > videoHeight) && (
                      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.02] p-3">
                        <p className="mb-2 text-sm font-medium text-white/75">Style</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(["blur", "crop"] as const).map((s) => (
                            <button aria-pressed={verticalStyle === s}
                              key={s}
                              type="button"
                              onClick={() => setVerticalStyle(s)}
                              className={`min-h-11 rounded-xl border px-3 py-2 text-[13px] transition-colors ${
                                verticalStyle === s
                                  ? "border-white/30 bg-white/10 text-white"
                                  : "border-white/10 bg-white/[0.02] text-white/65 hover:text-white hover:bg-white/[0.04]"
                              }`}
                            >
                              {s === "blur" ? "Blur background" : "Crop center"}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => { setShowUploadConvertPicker(false); doUpload(true); }}
                          disabled={planBlocked}
                          className="mt-2 min-h-11 w-full rounded-full border border-white/15 bg-white/5 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:text-white/60"
                        >
                          {completedUpload ? "Save & Convert" : "Upload & Convert"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10">
                    <CloudArrowUp className="h-8 w-8 text-blue-300/80" weight="duotone" />
                  </div>
                  <div>
                    <p className="text-lg font-semibold sm:hidden">Tap to choose a video</p>
                    <p className="hidden text-lg font-semibold sm:block">Choose a video</p>
                    <p className="mt-2 hidden text-sm text-white/70 sm:block">Browse files or drop a video here</p>
                    <p id="video-formats" className="mt-3 text-[13px] text-white/65">MP4, MOV, AVI or WebM</p>
                  </div>
                  <input aria-label="Choose a video" aria-describedby="video-formats" type="file" accept="video/*" onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                </div>
              )}
            </div>
            {fileSizeError && (
              <div role="alert" className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/[0.08] px-4 py-2.5 text-sm text-red-300">
                <Info className="h-4 w-4 shrink-0" weight="bold" />
                {fileSizeError}
              </div>
            )}

            {!file && (
              <>
                <div className="mt-5 flex items-center gap-3">
                  <div className="flex-1 h-px bg-white/[0.06]" />
                  <span className="shrink-0 text-[13px] text-white/60">or</span>
                  <div className="flex-1 h-px bg-white/[0.06]" />
                </div>
                {/* URL import side by side with Google Drive / Dropbox (each hidden until its env vars are set) */}
                <div
                  className={`mt-3 grid gap-3 ${
                    !accessToken || CLOUD_IMPORT_SOURCE_COUNT === 0
                      ? ""
                      : CLOUD_IMPORT_SOURCE_COUNT === 1
                      ? "sm:grid-cols-2"
                      : "sm:grid-cols-3"
                  }`}
                >
                  <button
                    onClick={() => setShowImportModal(true)}
                    disabled={planBlocked}
                    className="group w-full rounded-3xl border border-white/10 bg-white/[0.03] p-5 text-center transition-colors enabled:hover:border-blue-400/30 enabled:hover:bg-white/[0.04] disabled:opacity-50 disabled:pointer-events-none sm:p-6"
                  >
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] transition-colors group-hover:border-blue-400/30 group-hover:bg-blue-400/10">
                      <LinkSimple className="w-5 h-5 text-white/50 group-hover:text-blue-300 transition-colors" weight="bold" />
                    </div>
                    <p className="text-sm font-medium text-white/70 group-hover:text-white/90 transition-colors">Import from URL</p>
                    <p className="mt-1 text-xs text-white/60">Paste a clip link and we'll fetch it for you</p>
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/65">Twitch</span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/65">Kick</span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/65">Reddit</span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/65">Vimeo</span>
                    </div>
                  </button>

                  {accessToken && (
                    <CloudImportButtons
                      token={accessToken}
                      disabled={planBlocked}
                      onStarted={setCloudImport}
                    />
                  )}
                </div>
              </>
            )}

            <details className="group mx-auto mt-4 max-w-md text-sm">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 rounded-xl text-white/70 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-300 [&::-webkit-details-marker]:hidden">
                File size limits
                <CaretDown className="h-4 w-4 group-open:rotate-180 motion-safe:transition-transform" />
              </summary>
              <dl className="divide-y divide-white/10 px-4">
                {Object.entries(PLATFORM_SIZE_LIMITS).map(([platform, { label }]) => (
                  <div key={platform} className="flex justify-between gap-4 py-2.5">
                    <dt className="text-white/70">{platformName(platform)}{platform === "instagram" && " Reels"}</dt>
                    <dd className="tabular-nums">{label}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-white/70">Instagram Stories</dt>
                  <dd className="tabular-nums">{INSTAGRAM_LIMITS.story.label}</dd>
                </div>
              </dl>
            </details>
          </div>
        )}

        {/* Details Step */}
        {step === "details" && (
          <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,34%)]">
          <div ref={editorRef} className="min-w-0 space-y-6 [&_:focus-visible]:outline-blue-300 [&_button:focus-visible]:outline-2">
            {renderJobId && accessToken && (
              <RenderProgressBanner
                burnJobId={renderJobId}
                token={accessToken}
                onDone={async (doneUploadId, doneThumbPath) => {
                  // Posts scheduled from here on get the captioned thumbnail (unless one was picked)
                  if (doneThumbPath && !thumbnail) setLastThumbnailPath((cur) => cur ?? doneThumbPath);
                  const epoch = videoEpoch.current;
                  // Swap the preview to the captioned video once it exists
                  try {
                    const r = await fetch(`/api/uploads/${doneUploadId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
                    const j = await r.json();
                    if (j.signedUrl && epoch === videoEpoch.current) setVideoPreviewUrl(j.signedUrl);
                  } catch {}
                }}
              />
            )}
            <div className="rounded-3xl border border-white/10 bg-white/[0.03]">
              {postMode === "video" && (
                <div className="flex items-center gap-2 border-b border-white/10 p-5 sm:gap-3 sm:p-6">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/5 sm:w-20">
                    {videoStill ? <img src={videoStill} alt="" className="h-full w-full object-cover" /> : <FilmStrip className="h-6 w-6 text-blue-300" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file?.name || savedVideoName || title || "Video"}</p>
                    <p className="mt-1 text-[13px] text-white/65">{videoInfo}</p>
                  </div>
                  <button type="button" onClick={resetUpload} disabled={scheduling} aria-label="Change video" className="min-h-11 rounded-full border border-white/15 px-3 text-sm hover:bg-white/10 disabled:text-white/60">Change</button>
                </div>
              )}
              <div id="publish-to" className="border-b border-white/10 p-5 sm:p-6">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-semibold sm:text-xl">Publish to</h2>
                  <span className="text-[13px] text-white/65">{selectedPlatforms.length} selected</span>
                </div>
                {noAccounts && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-white/80">
                    <p>You haven&apos;t connected any accounts yet.</p>
                    {!disconnected.length && connectActions}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(postMode === "text" ? enabledPlatforms.filter((p) => TEXT_POST_PLATFORMS.has(p.key)) : enabledPlatforms).map((platform) => {
                    const selected = selectedPlatforms.includes(platform.key);
                    const needsAccount = connectedAccounts !== null && !platformAccountsList[platform.key]?.length;
                    return (
                      <button
                        key={platform.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => platform.available && togglePlatform(platform.key)}
                        disabled={!platform.available}
                        className={`flex min-h-11 min-w-0 items-center gap-1.5 rounded-xl border px-2 py-2 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 sm:text-sm xl:px-3 ${
                          selected && needsAccount ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                            : selected ? "border-blue-400/50 bg-blue-400/20 text-blue-200"
                            : needsAccount ? "border-white/10 bg-transparent text-white/60 hover:border-white/20 hover:bg-white/5 hover:text-white/80"
                            : "border-white/10 bg-white/5 text-white/80 hover:border-blue-300/30 hover:bg-white/10"
                        }`}
                      >
                        <span className={needsAccount && !selected ? "shrink-0 opacity-65" : "shrink-0"}>{platform.icon}</span>
                        <span>{platform.name}</span>
                        {needsAccount ? (
                          <>
                            <LinkSimple className="ml-auto h-4 w-4 shrink-0" weight="bold" />
                            <span className="sr-only">Connect account</span>
                          </>
                        ) : selected && <Check className="ml-auto h-4 w-4 shrink-0" weight="bold" />}
                        {(!platform.available || isComingSoon(platform.key)) && (
                          <span className="rounded-full bg-amber-400/15 px-1.5 py-0.5 text-xs text-amber-300">Soon</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {disconnected.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4">
                    <div role="status" className="space-y-1 text-sm font-medium text-amber-200">
                      {disconnected.map((p) => <p key={p}>Connect {platformName(p)} to publish here</p>)}
                    </div>
                    {connectActions}
                  </div>
                )}
                {/* Per-platform file size and length warnings */}
                {postMode === "video" && (() => {
                  const warnings = mediaWarnings({
                    platforms: selectedPlatforms,
                    sizeBytes: uploadFileSize ?? file?.size ?? null,
                    durationSec: videoDuration,
                    igType,
                  });
                  if (warnings.length === 0) return null;
                  return (
                    <div className="mt-3 space-y-1.5">
                      {warnings.map(({ platform: p, message }) => (
                        <div key={`${p}:${message}`} className="flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-300">
                          <Warning className="h-3.5 w-3.5 shrink-0" weight="duotone" />
                          <span className="capitalize font-medium">{p}</span>
                          <span className="text-amber-300/70">— {message}</span>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {/* Warn as soon as a not-yet-publishing platform is picked, rather than
                    letting the user find out when the scheduled post fails. */}
                {selectedPlatforms.filter(isComingSoon).length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {selectedPlatforms.filter(isComingSoon).map((p) => (
                      <div key={p} className="flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-300">
                        <Warning className="h-3.5 w-3.5 shrink-0" weight="duotone" />
                        <span className="capitalize font-medium">{p}</span>
                        <span className="text-amber-300/70">— {comingSoonNotice(p)?.short}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Account selection for selected platforms */}
                {selectedPlatforms.some((p) => (platformAccountsList[p]?.length ?? 0) > 0) && (
                  <div className="mt-3 space-y-2">
                    {/* Single-account platforms — compact wrapping pills */}
                    {(() => {
                      const singles = selectedPlatforms.filter((p) => platformAccountsList[p]?.length === 1 && !unpicked.includes(p));
                      if (singles.length === 0) return null;
                      return (
                        <div className="flex flex-wrap gap-1.5">
                          {singles.map((p) => {
                            const acct = platformAccountsList[p][0];
                            const platform = PLATFORMS.find((pl) => pl.key === p);
                            return (
                              <div key={p} className="flex min-w-0 max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
                                <div className="relative shrink-0">
                                  {acct.avatarUrl ? (
                                    <img src={proxiedAvatar(acct.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover" />
                                  ) : (
                                    <div className="h-5 w-5 rounded-full bg-white/10 flex items-center justify-center text-[9px] font-semibold text-white/50">{(acct.profileName || "?")[0]?.toUpperCase()}</div>
                                  )}
                                </div>
                                <div className="flex items-baseline gap-1.5 min-w-0">
                                  <span className="truncate text-[13px] font-medium text-white/85">{acct.profileName || "Account"}</span>
                                  <span className="shrink-0 text-[13px] text-white/60">{platform?.name}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                    {/* Multi-account platforms — expanded selectors */}
                    {selectedPlatforms.map((p) => {
                      const accts = platformAccountsList[p] || [];
                      if (!accts.length || (accts.length === 1 && !unpicked.includes(p))) return null;
                      const platform = PLATFORMS.find((pl) => pl.key === p);
                      const selectedIds = (selectedAccountIds[p] || []).filter((id) => accts.some((a) => a.id === id));
                      const oneOnly = isOneAccountPerPost(p);
                      return (
                        <div key={p} id={`accounts-${p}`} className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <span className="text-white/50">{platform?.icon}</span>
                            <span className="text-[13px] font-medium text-white/60">{platform?.name}</span>
                            <span className="text-[13px] text-white/60 max-sm:order-last max-sm:basis-full">{oneOnly ? "Choose one account" : "Choose accounts to post to"}</span>
                            {oneOnly ? (
                              <div className="ml-auto">
                                <InfoTip label={`Why only one ${platform?.name} account`} align="right">
                                  {ONE_ACCOUNT_PER_POST[p]} Posting the same thing on several accounts can get them suspended.
                                </InfoTip>
                              </div>
                            ) : selectedIds.length < accts.length ? (
                              <button type="button" onClick={() => setSelectedAccountIds((prev) => ({ ...prev, [p]: accts.map((a) => a.id) }))} className="ml-auto min-h-11 text-[13px] text-blue-300 hover:underline">
                                Select all
                              </button>
                            ) : (
                              <button type="button" onClick={() => setSelectedAccountIds((prev) => ({ ...prev, [p]: [] }))} className="ml-auto min-h-11 text-[13px] text-white/70 hover:text-white">
                                Deselect all
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {accts.map((acct) => {
                              const checked = selectedIds.includes(acct.id);
                              return (
                                <button
                                  key={acct.id}
                                  type="button"
                                  aria-pressed={checked}
                                  onClick={() => toggleAccountSelection(p, acct.id)}
                                  className={`flex min-h-11 max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${checked ? "border-blue-400/50 bg-blue-400/15 text-blue-200" : "border-white/10 bg-white/5 text-white/65 hover:border-white/20 hover:text-white"}`}
                                >
                                  {acct.avatarUrl && <img src={proxiedAvatar(acct.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-4 w-4 rounded-full object-cover" />}
                                  <span className="truncate">{acct.profileName || "Account"}</span>
                                  <span className={`ml-0.5 h-1.5 w-1.5 rounded-full ${checked ? "bg-blue-400" : "bg-white/20"}`} />
                                </button>
                              );
                            })}
                          </div>
                          {selectedIds.length === 0 && (
                            <p className="mt-2 text-[13px] text-amber-200">
                              {oneOnly ? `Choose the ${platform?.name} account to post to` : `Select at least one account to post to ${platform?.name}`}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {postMode === "video" && selectedPlatforms.includes("youtube") && (
                  <YouTubeVisibility value={ytVisibility} onChange={(value) => {
                    visibilityChosen.current = true;
                    setYtVisibility(value);
                  }} />
                )}
                {postMode === "video" && selectedPlatforms.includes("tiktok") && !disconnected.includes("tiktok") && !unpicked.includes("tiktok") && (
                  <>
                    {ttCreatorError && (
                      <div role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                        <p>{ttCreatorError}</p>
                        <button type="button" onClick={recheckTikTok} disabled={ttRechecking} className="mt-2 min-h-11 rounded-full border border-white/15 px-3 py-1 text-[13px] text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50">
                          {ttRechecking ? "Checking..." : "Check again"}
                        </button>
                      </div>
                    )}
                    {ttAggregate && !ttAggregate.canPost && (
                      <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                        <p className="text-sm text-amber-300">
                          {ttAggregate.cannotPostReasons.join(" • ")}
                          {ttAggregate.cannotPostReasons.length < ttAggregate.ids.length && ". Uncheck those accounts to post to the others."}
                        </p>
                        <button type="button" onClick={recheckTikTok} disabled={ttRechecking} className="mt-2 min-h-11 rounded-full border border-white/15 px-3 py-1 text-[13px] text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50">
                          {ttRechecking ? "Checking..." : "Check again"}
                        </button>
                      </div>
                    )}
                    {!ttCreatorError && (ttCreatorLoading || ttAggregate?.canPost) && (
                      <TikTokVisibility
                        options={ttCreatorLoading ? [] : ttAggregate?.privacyOptions ?? []}
                        loading={ttCreatorLoading}
                        branded={ttBrandContent}
                        value={ttPrivacyLevel}
                        onChange={setTtPrivacyLevel}
                      />
                    )}
                    {ttAggregate && ttAggregate.canPost && ttAggregate.privacyOptions.length === 0 && (
                      <p className="mt-2 text-[13px] text-red-300">Your selected TikTok accounts ({ttAggregate.nicknames.join(", ")}) don&apos;t share any privacy options. Uncheck one and post separately.</p>
                    )}
                    {ttAggregate && !ttCreatorLoading && ttAggregate.ids.length > 1 && ttAggregate.privacyOptions.length > 0 && (
                      <p className="mt-2 text-[13px] text-white/60 [overflow-wrap:anywhere]">Shown options are supported by all selected accounts ({ttAggregate.nicknames.join(", ")}).</p>
                    )}
                  </>
                )}
              </div>

              {/* Templates */}
                <div className="flex items-center justify-between gap-2 px-5 pt-3 sm:px-6">
                {postMode === "video" && <label htmlFor="video-title" className="text-sm font-semibold">Video title</label>}
                <div
                  className="relative"
                  ref={templatesMenuRef}
                  onKeyDown={(e) => { if (e.key === "Escape") setShowTemplatesMenu(false); }}
                >
                  <button
                    type="button"
                    aria-haspopup="true"
                    aria-expanded={showTemplatesMenu}
                    onClick={() => { setShowTemplatesMenu((v) => !v); setShowSaveTemplateName(false); setTemplateIncludesTitle(false); }}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors ${showTemplatesMenu ? "bg-white/[0.12] text-white" : "bg-white/[0.06] text-white/75 hover:bg-white/[0.09] hover:text-white"}`}
                  >
                    <Stack className="w-4 h-4" weight="duotone" />
                    Templates
                    {templates.length > 0 && <span className="tabular-nums text-white/40">{templates.length}</span>}
                    <CaretDown className={`w-3 h-3 text-white/40 transition-transform ${showTemplatesMenu ? "rotate-180" : ""}`} weight="bold" />
                  </button>

                  {showTemplatesMenu && (
                    <div className={`absolute ${postMode === "video" ? "right-0" : "left-0"} top-[calc(100%+8px)] z-30 w-[min(20rem,calc(100vw-4rem))] overflow-hidden rounded-2xl bg-[#161618] p-1.5 shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_24px_60px_rgba(0,0,0,0.6)]`}>
                      {(legacyTemplates.length > 0 || legacyPresets.length > 0) && (() => {
                        const n = legacyTemplates.length + legacyPresets.length;
                        return (
                          <div className="mb-1.5 rounded-xl bg-white/[0.05] p-3">
                            <p className="text-sm text-white/85">{n} saved {n === 1 ? "item" : "items"} found in this browser</p>
                            <p className="mt-1 text-xs leading-relaxed text-white/45">
                              Saved before templates were tied to accounts, possibly by another account that used this browser.
                            </p>
                            <div className="mt-2.5 flex gap-2">
                              <button type="button" onClick={claimLegacySaved} className="rounded-full bg-white px-3 py-1 text-xs font-medium text-black transition-colors hover:bg-white/90">
                                Add to this account
                              </button>
                              <button type="button" onClick={dismissLegacySaved} className="rounded-full px-3 py-1 text-xs text-white/60 transition-colors hover:text-white">
                                Not mine
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                      {templates.length === 0 && !showSaveTemplateName && legacyTemplates.length === 0 && legacyPresets.length === 0 && (
                        <div className="px-3 pb-2 pt-3">
                          <p className="text-sm text-white/80">No templates yet</p>
                          <p className="mt-1 text-xs leading-relaxed text-white/45">Save this post&apos;s caption, hashtags and platform settings to reuse them next time.</p>
                        </div>
                      )}
                      {templates.length > 0 && (
                        <ul className="max-h-72 overflow-y-auto">
                          {templates.map((t) => (
                            <li key={t.id} className="group relative">
                              <button
                                type="button"
                                onClick={() => loadTemplate(t)}
                                className="flex w-full flex-col gap-1.5 rounded-xl px-3 py-2.5 pr-10 text-left transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.06] focus-visible:outline-none"
                              >
                                <span className="truncate text-sm text-white/90">{t.name}</span>
                                <span className="flex items-center gap-2 text-white/40">
                                  {t.platforms.length === 0 ? (
                                    <span className="text-xs">Caption only</span>
                                  ) : (
                                    t.platforms.map((p) => {
                                      const platform = PLATFORMS.find((pl) => pl.key === p);
                                      return platform ? (
                                        <span key={p} title={platform.name} className="flex [&_svg]:h-3.5 [&_svg]:w-3.5">{platform.icon}</span>
                                      ) : null;
                                    })
                                  )}
                                  {templateTitle(t) !== null && (
                                    <span className="rounded-md bg-white/[0.07] px-1.5 py-px text-[11px] text-white/55">Title</span>
                                  )}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteTemplate(t.id)}
                                aria-label={`Delete template ${t.name}`}
                                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-white/40 opacity-100 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                              >
                                <XIcon className="w-3 h-3" weight="bold" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className={templates.length > 0 ? "mt-1.5 border-t border-white/[0.08] pt-1.5" : ""}>
                        {showSaveTemplateName ? (
                          <form
                            className="space-y-3 p-2"
                            onSubmit={(e) => { e.preventDefault(); if (newTemplateName.trim()) saveCurrentTemplate(newTemplateName.trim()); }}
                          >
                            <input
                              type="text"
                              value={newTemplateName}
                              onChange={(e) => setNewTemplateName(e.target.value)}
                              placeholder="Template name"
                              aria-label="Template name"
                              maxLength={60}
                              autoFocus
                              className="w-full rounded-lg bg-white/[0.07] px-3 py-2 text-sm text-white placeholder-white/35 outline-none ring-1 ring-transparent transition focus:ring-white/25"
                            />
                            <div className="flex items-center justify-between gap-3">
                              <span className="min-w-0">
                                <span className="block text-sm text-white/80">Include title</span>
                                <span className="block truncate text-xs text-white/40">{title.trim() ? title.trim() : "The title box is empty"}</span>
                              </span>
                              <Toggle checked={templateIncludesTitle} onChange={setTemplateIncludesTitle} label="Include title" />
                            </div>
                            <p className="text-xs leading-relaxed text-white/40">
                              Saves your description, hashtags, platforms and their settings. TikTok&apos;s settings are left out because TikTok asks you to choose them on every post.
                            </p>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => { setShowSaveTemplateName(false); setNewTemplateName(""); setTemplateIncludesTitle(false); }}
                                className="rounded-full px-3.5 py-1.5 text-sm text-white/60 transition-colors hover:text-white"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={!newTemplateName.trim()}
                                className="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-black transition-opacity hover:bg-white/90 disabled:opacity-40"
                              >
                                Save template
                              </button>
                            </div>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowSaveTemplateName(true)}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white"
                          >
                            <Plus className="w-3.5 h-3.5" weight="bold" />
                            Save as template
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Text Post Composer — replaces Title/Description/Hashtags for text mode */}
              {postMode === "text" && (
                <div className="border-b border-white/10 p-5 sm:p-6">
                  <TextPostComposer
                    body={textPostBody}
                    onBodyChange={setTextPostBody}
                    selectedPlatforms={selectedPlatforms}
                    linkPreview={linkPreview}
                    linkPreviewLoading={linkPreviewLoading}
                    onLinkPreview={setLinkPreview}
                    onLinkPreviewLoadingChange={setLinkPreviewLoading}
                    platformDescOverrides={platformDescOverrides}
                    hashtags={hashtags}
                    accessToken={accessToken}
                    textareaRef={descriptionRef as React.RefObject<HTMLTextAreaElement | null>}
                  />
                </div>
              )}

              {/* Title — video mode only */}
              {postMode === "video" && (
              <div className="px-5 pt-2 sm:px-6">
                <input id="video-title" aria-label="Video title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter a title for your video" className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-base font-medium text-white placeholder-white/55 outline-none focus:border-blue-300/40 focus:bg-white/10" />
                {selectedPlatforms.includes("youtube") && (() => {
                  const count = Array.from(platformTitleOverrides.youtube || title).length;
                  return (
                    <p className={`mt-2 text-right text-[13px] ${count > YOUTUBE_TITLE_MAX ? "text-red-400" : "text-white/60"}`}>
                      YouTube title {count} / {YOUTUBE_TITLE_MAX}
                    </p>
                  );
                })()}
              </div>
              )}

              <div className="border-b border-white/10 p-5 sm:p-6">
                {postMode === "video" && (
                  <>
                    <label htmlFor="shared-caption" className="mb-2 block text-sm font-semibold">Shared caption</label>
                    <textarea id="shared-caption" ref={descriptionRef} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What would you like to share?" rows={4} className="w-full resize-none rounded-xl border border-white/10 bg-white/5 p-3 text-[15px] text-white placeholder-white/55 outline-none focus:border-blue-300/40 focus:bg-white/10 sm:text-base" />
                  </>
                )}

                <div className={`flex flex-wrap items-center gap-2 ${postMode === "video" ? "mt-2" : ""}`}>
                  {postMode === "video" && (
                    <div className="relative" ref={emojiPickerRef}>
                      <button type="button" aria-expanded={showEmojiPicker} onClick={() => setShowEmojiPicker(!showEmojiPicker)} className={`flex size-11 items-center justify-center rounded-xl transition-colors ${showEmojiPicker ? "bg-white/10 text-white" : "text-white/65 hover:bg-white/10 hover:text-white"}`} title="Add emoji">
                        <Smiley className="w-5 h-5" weight="duotone" />
                      </button>
                      {/* Emoji Picker */}
                      {showEmojiPicker && (
                        <div className="absolute bottom-full left-0 z-50 mb-2 w-[min(20rem,calc(100vw-4.75rem))] overflow-hidden rounded-xl border border-white/10 bg-neutral-900/95 shadow-xl backdrop-blur">
                          {/* Category Tabs */}
                          <div className="flex border-b border-white/5">
                            {Object.keys(EMOJI_CATEGORIES).map((cat) => (
                              <button aria-pressed={selectedEmojiCategory === cat} key={cat} onClick={() => setSelectedEmojiCategory(cat)} className={`flex-1 px-3 py-2 text-xs transition-colors ${selectedEmojiCategory === cat ? "bg-white/10 text-white" : "text-white/40 hover:text-white"}`}>
                                {cat}
                              </button>
                            ))}
                          </div>
                          {/* Emoji Grid */}
                          <div className="p-3">
                            <div className="grid grid-cols-8 gap-1">
                              {EMOJI_CATEGORIES[selectedEmojiCategory as keyof typeof EMOJI_CATEGORIES].map((emoji) => (
                                <button key={emoji} onClick={() => handleEmojiSelect(emoji)} className="w-full h-8 flex items-center justify-center text-xl hover:bg-white/10 rounded-lg transition-colors">
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCaptionPanel(!showCaptionPanel)}
                    className="flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10"
                  >
                    <Sparkle className="w-3.5 h-3.5" weight="fill" />
                    AI Caption
                  </button>
                  <button
                    type="button"
                    onClick={handleScorePost}
                    disabled={scoreLoading || (!title && !description && !textPostBody)}
                    className="flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
                  >
                    <ChartBar className={`w-3.5 h-3.5 ${scoreLoading ? "motion-safe:animate-spin" : ""}`} weight="duotone" />
                    {scoreLoading ? "Scoring..." : "Score Post"}
                  </button>
                  {postMode === "video" && (
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[13px] text-white/60">
                      {selectedPlatforms.includes("bluesky") && (() => {
                        const count = countBlueskyGraphemes(videoCaption("bluesky", captionInput));
                        return <span className={count > BLUESKY_MAX_GRAPHEMES ? "text-red-400" : ""}>Bluesky {count} / {BLUESKY_MAX_GRAPHEMES}</span>;
                      })()}
                      {selectedPlatforms.includes("x") && (() => {
                        const count = xWeightedLength(videoCaption("x", captionInput));
                        return <span className={count > X_CAPTION_LIMIT ? "text-amber-400" : ""}>X {count} / {X_CAPTION_LIMIT}</span>;
                      })()}
                      {(selectedPlatforms.length === 0 || selectedPlatforms.some((p) => p !== "bluesky" && p !== "x")) && (
                        <span>{description.length} / {maxCharLimit}</span>
                      )}
                    </div>
                  )}
                  {/* Virality score badge */}
                  {viralityScore && (
                    <div className="flex items-center gap-2">
                      <div className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                        viralityScore.score >= 80 ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" :
                        viralityScore.score >= 60 ? "bg-blue-500/20 text-blue-300 border border-blue-500/30" :
                        viralityScore.score >= 40 ? "bg-yellow-500/20 text-yellow-300 border border-yellow-500/30" :
                        "bg-red-500/20 text-red-300 border border-red-500/30"
                      }`}>
                        <span className="tabular-nums">{viralityScore.score}</span>
                        <span className="text-[10px] opacity-70">/100</span>
                        <span className="font-semibold">{viralityScore.grade}</span>
                      </div>
                    </div>
                  )}
                </div>
                {postMode === "video" && (selectedPlatforms.includes("bluesky") || selectedPlatforms.includes("x")) && (
                  <p className="mt-2 text-[13px] text-white/60">
                    Bluesky and X counts include the title and hashtags.
                    {selectedPlatforms.includes("x") && xWeightedLength(videoCaption("x", captionInput)) > X_CAPTION_LIMIT && (
                      <span className="text-amber-400/80"> The X post will be cut off at {X_CAPTION_LIMIT} characters.</span>
                    )}
                  </p>
                )}

                {/* Caption generation panel */}
                {showCaptionPanel && (
                  <div className="mt-4 rounded-xl border border-purple-400/20 bg-purple-500/[0.04] p-4">
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                      <span className="text-xs text-white/50">Tone:</span>
                      {(["casual", "hype", "professional", "funny", "storytelling"] as const).map((t) => (
                        <button
                          key={t}
                          aria-pressed={captionTone === t}
                          onClick={() => setCaptionTone(t)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            captionTone === t
                              ? "bg-purple-500/20 text-purple-300 border border-purple-400/30"
                              : "text-white/30 hover:text-white/50 border border-transparent"
                          }`}
                        >
                          {t.charAt(0).toUpperCase() + t.slice(1)}
                        </button>
                      ))}
                    </div>
                    <input aria-label={postMode === "text" ? "What the post is about" : "What's happening in this clip"}
                      ref={captionNoteRef}
                      type="text"
                      value={aiContext}
                      onChange={(e) => setAiContext(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleGenerateCaption()}
                      maxLength={500}
                      placeholder={postMode === "text" ? "What's this post about? (optional)" : "What's happening in this clip? (optional)"}
                      className="mb-3 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-purple-300/40 focus:bg-white/10"
                    />
                    {captionNotice && (
                      <p role="status" className={`mb-3 text-xs ${captionNotice.isQuestion ? "text-purple-300" : "text-red-400"}`}>
                        {captionNotice.isQuestion ? `The AI needs a hint: ${captionNotice.text}` : captionNotice.text}
                      </p>
                    )}
                    {!captionResult && (
                      <button
                        onClick={handleGenerateCaption}
                        disabled={captionLoading || !canGenerateCaption}
                        className="w-full rounded-lg bg-purple-500/20 py-2 text-sm font-medium text-purple-300 transition-colors hover:bg-purple-500/30 disabled:opacity-50"
                      >
                        {!captionLoading ? "Generate Caption" : postMode === "text" ? "Reading your post..." : "Looking at your video..."}
                      </button>
                    )}

                    {/* Caption options */}
                    {captionResult && (
                      <div className="space-y-2">
                        {postMode === "video" && captionResult.whatISee && (
                          <p className="text-xs text-white/40">What the AI saw: <span className="text-white/60">{captionResult.whatISee}</span></p>
                        )}
                        {captionResult.captions.map((option) => (
                          <div key={option.text} className="flex items-start gap-3 rounded-lg border border-white/[0.06] bg-white/[0.03] p-3">
                            <div className="min-w-0 flex-1">
                              {option.angle && <p className="mb-1 text-xs text-white/40">{option.angle}</p>}
                              <p className="whitespace-pre-wrap break-words text-sm text-white/80">{option.text}</p>
                            </div>
                            <button
                              onClick={() => applyCaption(option.text)}
                              className="shrink-0 rounded-lg bg-purple-500/30 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-purple-500/40"
                            >
                              Use
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={handleGenerateCaption}
                          className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/50 transition-colors hover:text-white/70 hover:bg-white/[0.04]"
                        >
                          Regenerate
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Virality score breakdown */}
                {viralityScore && viralityScore.breakdown && (
                  <div className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.04] p-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
                      {Object.entries(viralityScore.breakdown).map(([key, val]: [string, any]) => (
                        <div key={key} className="text-center">
                          <p className="text-[10px] text-white/35 uppercase tracking-wider">{key}</p>
                          <p className={`text-lg font-bold tabular-nums ${
                            val.score >= 8 ? "text-emerald-400" :
                            val.score >= 6 ? "text-blue-400" :
                            val.score >= 4 ? "text-yellow-400" : "text-red-400"
                          }`}>{val.score}/10</p>
                          <p className="text-[10px] text-white/30 mt-0.5 line-clamp-2">{val.tip}</p>
                        </div>
                      ))}
                    </div>
                    {viralityScore.topTip && (
                      <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                        <p className="text-xs text-emerald-300/70">
                          <span className="font-medium">Top tip:</span> {viralityScore.topTip}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Hashtags */}
              <div className="border-b border-white/10 p-5 sm:p-6">
                <label htmlFor="post-hashtag" className="mb-2 block text-sm font-medium text-white/75">Hashtags</label>
                <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-white/10 bg-white/5 min-h-11 focus-within:border-blue-300/50" onClick={() => hashtagInputRef.current?.focus()}>
                  {hashtags.map((tag) => (
                    <span key={tag} className="inline-flex max-w-full items-center gap-1 rounded-full border border-blue-400/20 bg-blue-400/15 py-1 pl-3 pr-1.5 text-sm text-blue-200">
                      <span className="text-blue-400/70">#</span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{tag}</span>
                      <button onClick={() => removeHashtag(tag)} aria-label={`Remove hashtag ${tag}`} className="ml-1 rounded-full p-0.5 text-blue-300/70 transition-colors hover:bg-white/10 hover:text-white">
                        <XIcon className="w-3.5 h-3.5" weight="bold" />
                      </button>
                    </span>
                  ))}
                  <input id="post-hashtag" aria-label="Add a hashtag" aria-describedby="hashtag-hint"
                    ref={hashtagInputRef}
                    type="text"
                    value={hashtagInput}
                    onChange={(e) => setHashtagInput(e.target.value)}
                    onKeyDown={handleHashtagKeyDown}
                    onBlur={addHashtag}
                    placeholder="Add a hashtag"
                    className="flex-1 min-w-[120px] bg-transparent text-sm text-white placeholder-white/55 outline-none"
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p id="hashtag-hint" className="text-[13px] text-white/60">Enter or comma to add</p>
                  {aiQuestion === null && (
                    <button
                      onClick={handleAiSuggest}
                      disabled={aiLoading}
                      className="flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
                    >
                      <Sparkle className={`w-3.5 h-3.5 ${aiLoading ? "motion-safe:animate-spin" : ""}`} weight="fill" />
                      {!aiLoading ? "Suggest Tags" : postMode === "text" ? "Reading your post..." : "Looking at your video..."}
                    </button>
                  )}
                </div>

                {aiError && <p role="status" className="mt-2 text-xs text-red-400">{aiError}</p>}

                {/* Asked only when the AI can't tell what the post is about */}
                {aiQuestion !== null && (
                  <div className="mt-3 rounded-xl border border-blue-400/30 bg-blue-400/[0.08] p-4">
                    <label className="mb-2 block text-xs font-medium text-blue-300">{aiQuestion || defaultQuestion(postMode === "text")}</label>
                    <input aria-label="What the video is about"
                      type="text"
                      value={aiContext}
                      onChange={(e) => setAiContext(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && aiContext.trim() && handleAiSuggest()}
                      placeholder="e.g. Warzone gameplay highlights with funny moments"
                      className="w-full rounded-lg border border-blue-400/30 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/60"
                      autoFocus
                    />
                    <div className="flex items-center justify-end gap-2 mt-3">
                      <button
                        onClick={() => setAiQuestion(null)}
                        className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/70 transition-colors hover:bg-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleAiSuggest}
                        disabled={!aiContext.trim()}
                        className="min-h-11 rounded-full border border-white/15 bg-white/5 px-4 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
                      >
                        Generate Tags
                      </button>
                    </div>
                  </div>
                )}

                {/* AI Suggestions Panel */}
                {aiSuggestions.length > 0 && (
                  <div className="mt-3 rounded-xl border border-blue-400/30 bg-blue-400/[0.08] p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-medium text-blue-300">Suggested tags</span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={addAllSuggestedTags}
                          disabled={hashtags.length >= maxHashtagsFor(selectedPlatforms)}
                          className="text-xs text-blue-300 transition-colors hover:text-blue-200 disabled:opacity-40"
                        >
                          Add all
                        </button>
                        <button
                          onClick={() => setAiSuggestions([])}
                          className="text-xs text-white/40 transition-colors hover:text-white/70"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {aiSuggestions.map((s) => (
                        <button
                          key={s.tag}
                          onClick={() => addSuggestedTag(s.tag)}
                          className="group relative inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-400/15 py-1.5 pl-3 pr-2.5 text-sm text-blue-200 transition-all hover:border-blue-300/40 hover:bg-blue-400/20"
                          title={s.reason}
                        >
                          <span className="text-blue-400/70">#</span>
                          <span>{s.tag}</span>
                          <Plus className="h-3.5 w-3.5 text-blue-300/50 group-hover:text-blue-200" weight="bold" />
                        </button>
                      ))}
                    </div>
                    <p className="mt-3 text-[11px] text-white/40">Click a tag to add it. Hover for why it was suggested. Add all stops at {maxHashtagsFor(selectedPlatforms)} tags in total for the platforms you picked.</p>
                  </div>
                )}
              </div>
              {/* end hashtags */}

              {/* Label as AI-generated — video mode only */}
              {postMode === "video" && !onlyTikTok && (
              <div className="border-b border-white/10 p-5 sm:p-6">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm text-white">Label as AI-generated</p>
                      <div
                        className="relative"
                        onMouseEnter={() => setShowAiLabelInfo(true)}
                        onMouseLeave={() => setShowAiLabelInfo(false)}
                      >
                        <button
                          type="button"
                          aria-label="Which platforms support the AI label"
                          aria-expanded={showAiLabelInfo}
                          onClick={() => setShowAiLabelInfo((v) => !v)}
                          onBlur={() => setShowAiLabelInfo(false)}
                          className="flex text-white/40 transition-colors hover:text-white/70"
                        >
                          <Info className="h-4 w-4" weight="bold" />
                        </button>
                        {showAiLabelInfo && (
                          <div role="tooltip" className="absolute left-0 top-full z-50 mt-2 w-72 rounded-lg border border-white/15 bg-neutral-900 p-3 text-xs text-white/70 shadow-xl">
                            <p className="mb-1.5 font-medium text-white">Adds each platform&apos;s own AI label on:</p>
                            <ul className="space-y-0.5">
                              <li><span className="text-white">TikTok</span>: &quot;Creator labeled as AI-generated&quot;</li>
                              <li><span className="text-white">YouTube</span>: &quot;Altered or synthetic content&quot;</li>
                              <li><span className="text-white">Instagram</span>: &quot;AI info&quot;</li>
                              <li><span className="text-white">X</span>: &quot;Made with AI&quot;</li>
                              <li><span className="text-white">Pinterest</span>: &quot;AI modified&quot;</li>
                            </ul>
                            <p className="mt-2 text-white/50">Facebook, LinkedIn and Bluesky don&apos;t let apps set an AI label. They detect AI content from the video file on their own.</p>
                          </div>
                        )}
                      </div>
                    </div>
                    <p className="mt-0.5 text-xs text-white/40">
                      {!aiGenerated
                        ? "For realistic video made or altered with AI"
                        : aiLabelTargets.length > 0
                        ? `Will be labeled on ${aiLabelTargets.map((p) => AI_LABEL_PLATFORM_NAMES[p]).join(", ")}`
                        : "None of your selected platforms support this label"}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={aiGenerated}
                    aria-label="Label as AI-generated"
                    onClick={() => setAiGenerated((v) => !v)}
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${aiGenerated ? "bg-blue-500" : "bg-white/10"}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${aiGenerated ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                </div>
              </div>
              )}

              {/* Thumbnail — video mode only */}
              {postMode === "video" && (
              <div className="border-b border-white/10 p-5 sm:p-6">
                <div className="flex items-start gap-4">
                  <div className="relative w-32 h-20 rounded-lg border border-white/10 bg-white/5 overflow-hidden flex-shrink-0">
                    {thumbnailPreview ? (
                      <img src={thumbnailPreview} alt="Thumbnail" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-white/20">
                        <ImageIcon className="w-6 h-6" weight="duotone" />
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="text-sm text-white">Thumbnail</p>
                    {!videoIsVertical && videoWidth != null && videoHeight != null && videoWidth >= videoHeight && (
                      <p className="mt-0.5 text-[13px] text-white/60">1280x720 recommended</p>
                    )}
                    <label className="mt-2 inline-flex cursor-pointer rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-white/70 transition-colors hover:bg-white/10">
                      {thumbnail ? "Change" : "Upload"}
                      <input type="file" accept="image/*" onChange={handleThumbnailChange} className="hidden" />
                    </label>
                  </div>
                </div>
              </div>
              )} {/* end postMode === "video" thumbnail */}

              {/* Scheduling */}
              <div id="publishing-time" className="scroll-mt-5 p-5 sm:p-6">
                <div className="space-y-4" ref={schedulePickerRef}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-semibold sm:text-xl">When to publish</p>
                    <div className="relative">
                      <button
                        id="when-to-publish"
                        type="button"
                        aria-expanded={showScheduleActions}
                        onClick={() => setShowScheduleActions((v) => !v)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white/85 transition-colors hover:bg-white/[0.08]"
                      >
                        <span>{queuePreview ? "Add to queue" : scheduleType === "now" ? "Now" : "Set date and time"}</span>
                        <CaretDown className={`h-4 w-4 text-white/60 motion-safe:transition-transform ${showScheduleActions ? "rotate-180" : ""}`} weight="bold" />
                      </button>

                      {showScheduleActions && (
                        <div className="absolute right-0 bottom-[calc(100%+10px)] z-30 w-72 overflow-hidden rounded-2xl border border-white/12 bg-[#0e1118] shadow-[0_24px_60px_rgba(2,6,23,0.6)]">
                          <button aria-pressed={scheduleType === "scheduled" && !queuePreview}
                            type="button"
                            onClick={() => {
                              setScheduleType("scheduled");
                              setShowScheduleActions(false);
                              setShowSchedulePicker(true);
                              setQueuePreview(null);
                            }}
                            className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${scheduleType === "scheduled" && !queuePreview ? "bg-white/[0.08]" : "hover:bg-white/[0.06]"}`}
                          >
                            <span className="mt-1 inline-block h-2 w-2 rounded-full bg-blue-300" />
                            <span>
                              <span className="block text-sm font-semibold text-white">Set date and time</span>
                              <span className="mt-0.5 block text-xs text-white/55">Choose a specific time to publish.</span>
                            </span>
                          </button>
                          <button aria-pressed={scheduleType === "now"}
                            type="button"
                            onClick={() => {
                              setScheduleType("now");
                              setShowScheduleActions(false);
                              setShowSchedulePicker(false);
                              setQueuePreview(null);
                            }}
                            className={`flex w-full items-start gap-3 border-t border-white/10 px-4 py-3 text-left transition-colors ${scheduleType === "now" ? "bg-white/[0.08]" : "hover:bg-white/[0.06]"}`}
                          >
                            <span className="mt-1 inline-block h-2 w-2 rounded-full bg-blue-300" />
                            <span>
                              <span className="block text-sm font-semibold text-white">Now</span>
                              <span className="mt-0.5 block text-[13px] text-white/65">Post as soon as you submit.</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSelectQueue}
                            className={`flex w-full items-start gap-3 border-t border-white/10 px-4 py-3 text-left transition-colors ${queuePreview ? "bg-white/[0.08]" : "hover:bg-white/[0.06]"}`}
                          >
                            <span className="mt-1 inline-block h-2 w-2 rounded-full bg-purple-300" />
                            <span>
                              <span className="block text-sm font-semibold text-white">Add to queue</span>
                              <span className="mt-0.5 block text-xs text-white/55">Use the next free time in your queue.</span>
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {scheduleType === "now" && !queuePreview && (
                    <p className="text-[13px] text-white/65">We&apos;ll start posting when you press the publish button.</p>
                  )}

                  {queuePreview && (
                    <div className="rounded-2xl border border-purple-300/20 bg-purple-400/[0.06] p-4">
                      <p className="text-sm text-purple-100">Will be queued for: <span className="font-semibold">{queuePreview}</span></p>
                    </div>
                  )}

                  {scheduleType === "scheduled" && (
                    <div className="space-y-4">
                      <button
                        type="button"
                        onClick={() => setShowSchedulePicker((v) => !v)}
                        className="group w-full rounded-2xl border border-white/12 bg-gradient-to-r from-[#121722] to-[#0d111a] px-4 py-3 text-left transition-all hover:border-blue-300/35"
                      >
                        <span className="block text-[13px] font-medium text-white/65">Scheduled for</span>
                        <span className="mt-1 block text-xl font-semibold text-white">{scheduleSummary}</span>
                        <span className="mt-1 inline-flex items-center gap-2 text-xs text-white/55">
                          <span>{timezoneLabel}</span>
                          <span className="h-1 w-1 rounded-full bg-white/35" />
                          <span>{showSchedulePicker ? "Hide calendar" : "Click to change"}</span>
                        </span>
                      </button>

                      {scheduleTimePassed ? (
                        <p role="alert" className="text-sm text-amber-300">{PAST_TIME_MESSAGE}</p>
                      ) : scheduleNotice && (
                        <p role="status" className="text-sm text-amber-300">{scheduleNotice}</p>
                      )}

                      {showSchedulePicker && (
                        <div className="rounded-2xl border border-white/12 bg-[#0d1118]/95 p-4 shadow-[0_28px_60px_rgba(2,6,23,0.7)]">
                          <div className="grid gap-4 lg:grid-cols-[1.25fr_0.9fr]">
                            <div>
                              <div className="mb-3 flex items-center justify-between">
                                <p className="text-sm font-semibold text-white">{formatMonthLabel(calendarCursor)}</p>
                                <div className="inline-flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setCalendarCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                                    aria-label="Previous month"
                                  >
                                    <CaretLeft className="h-4 w-4" weight="bold" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCalendarCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                                    aria-label="Next month"
                                  >
                                    <CaretRight className="h-4 w-4" weight="bold" />
                                  </button>
                                </div>
                              </div>

                              <div className="mb-2 grid grid-cols-7 gap-1">
                                {["S", "M", "T", "W", "T", "F", "S"].map((label, idx) => (
                                  <span key={`${label}-${idx}`} className="py-1 text-center text-[11px] font-medium text-white/40">
                                    {label}
                                  </span>
                                ))}
                              </div>

                              <div className="grid grid-cols-7 gap-1">
                                {calendarDays.map(({ key, date, inCurrentMonth }) => {
                                  const dateKey = toDatePart(date);
                                  const isSelected = dateKey === scheduledDatePart;
                                  const todayKey = toDatePart(new Date());
                                  const isToday = dateKey === todayKey;
                                  const isPast = dateKey < todayKey;
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      disabled={isPast}
                                      aria-pressed={isSelected}
                                      aria-label={date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                                      onClick={() => { setScheduledForLocal(combineLocalDateTime(dateKey, scheduledTimePart)); setScheduleNotice(null); }}
                                      className={`rounded-xl py-2 text-center text-sm transition-colors disabled:cursor-not-allowed disabled:text-white/55 disabled:hover:bg-transparent ${
                                        isSelected
                                          ? "bg-blue-500 font-semibold text-white shadow-[0_10px_25px_rgba(59,130,246,0.45)]"
                                          : inCurrentMonth
                                            ? "text-white/85 hover:bg-white/10"
                                            : "text-white/60 hover:bg-white/5"
                                      } ${!isSelected && isToday ? "ring-1 ring-white/30" : ""}`}
                                    >
                                      {date.getDate()}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                              <p className="text-xs font-medium uppercase tracking-[0.16em] text-white/45">Select Time</p>
                              <div className="mt-3 flex items-center gap-2 rounded-lg border border-blue-300/35 bg-blue-400/[0.14] px-3 py-2 text-blue-100">
                                <Clock className="h-4 w-4 text-blue-200" weight="duotone" />
                                <span className="text-sm font-semibold text-blue-50">{formatTimeOptionLabel(scheduledTimePart)}</span>
                              </div>
                              <div className="mt-3 max-h-64 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-black/20 p-1.5">
                                {timeOptions.map((option) => {
                                  const isSelected = option.value === scheduledTimePart;
                                  return (
                                    <button
                                      key={option.value}
                                      type="button"
                                      disabled={isPastLocalTime(combineLocalDateTime(scheduledDatePart, option.value), Date.now())}
                                      aria-pressed={isSelected}
                                      onClick={() => { setScheduledForLocal(combineLocalDateTime(scheduledDatePart, option.value)); setScheduleNotice(null); }}
                                      className={`w-full rounded-xl px-2.5 py-1.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:text-white/55 disabled:hover:bg-transparent ${
                                        isSelected
                                          ? "bg-blue-500 text-white"
                                          : "text-white/75 hover:bg-white/10 hover:text-white"
                                      }`}
                                    >
                                      {option.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="mt-3 text-[13px] text-white/65">{timezoneLabel}</p>
                            </div>
                          </div>

                          <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                            <button
                              type="button"
                              onClick={() => setShowScheduleActions(true)}
                              className="inline-flex items-center gap-2 text-sm text-white/70 transition-colors hover:text-white"
                            >
                              <CaretLeft className="h-4 w-4" weight="bold" />
                              More posting actions
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowSchedulePicker(false)}
                              className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white/85 transition-colors hover:bg-white/10"
                            >
                              Done
                              <Check className="h-4 w-4" weight="bold" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* YouTube Settings */}
            {postMode === "video" && selectedPlatforms.includes("youtube") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <h2 className="flex items-center gap-3 whitespace-nowrap text-lg font-semibold sm:text-xl">
                    <span className="text-red-500">{PLATFORMS.find(p => p.key === "youtube")?.icon}</span>
                    YouTube Settings
                  </h2>
                  {(platformAccountsList.youtube?.length ?? 0) > 1 ? (
                    <div className="flex min-w-0 items-baseline gap-1.5 text-[13px] [overflow-wrap:anywhere]">
                      <span className="shrink-0 text-white/60">Posting to:</span>
                      <span className="text-white/70">
                        {(selectedAccountIds.youtube || []).map((id) => platformAccountsList.youtube?.find((a) => a.id === id)?.profileName || "Account").join(", ") || <span className="text-amber-200">none selected</span>}
                      </span>
                    </div>
                  ) : platformAccounts.youtube?.profileName ? (
                    <div className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.youtube.avatarUrl && (
                        <img src={proxiedAvatar(platformAccounts.youtube.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />
                      )}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.youtube.profileName}</span></span>
                    </div>
                  ) : null}
                </div>

                {/* Presets */}
                {ytPresets.length > 0 && (
                  <div className="border-b border-white/10 bg-white/[0.01] p-5 sm:p-6">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-white/40">Load preset:</span>
                      {ytPresets.map((preset) => (
                        <div key={preset.name} className="flex items-center gap-1">
                          <button onClick={() => loadYtPreset(preset)} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/70 transition-colors hover:bg-white/10">
                            {preset.name}
                          </button>
                          <button onClick={() => deleteYtPreset(preset.name)} aria-label={`Delete preset ${preset.name}`} className="rounded-full p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white">
                            <XIcon className="w-3 h-3" weight="bold" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-5 sm:p-6 space-y-4">
                  <div>
                    <FormatPicker
                      options={[
                        { value: "short", label: "Short", hint: "Vertical, up to 3 min", icon: <DeviceMobile className="h-4 w-4" weight="bold" /> },
                        { value: "video", label: "Video", hint: "Regular upload", icon: <MonitorPlay className="h-4 w-4" weight="bold" /> },
                      ]}
                      value={ytIsShort ? "short" : "video"}
                      onChange={(v) => {
                        ytFormatChosenRef.current = true;
                        setYtIsShort(v === "short");
                      }}
                    />
                    {ytIsShort && videoWidth !== null && videoHeight !== null && (videoWidth > videoHeight || (videoDuration !== null && videoDuration > 180)) && (
                      <p className="mt-1.5 text-xs text-amber-400/70">
                        YouTube only shows vertical or square videos up to 3 minutes as Shorts. This one will appear as a regular video.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="yt-category" className="mb-2 block text-sm font-medium text-white/80">Category</label>
                    <select id="yt-category" value={ytCategory} onChange={(e) => setYtCategory(e.target.value as YouTubeCategory)} className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-blue-300/40">
                      {YOUTUBE_CATEGORIES.map((cat) => (<option key={cat.value} value={cat.value} className="bg-neutral-900">{cat.label}</option>))}
                    </select>
                  </div>

                  <div className="flex flex-wrap gap-x-6 gap-y-3 pt-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={ytNotifySubscribers} onChange={(e) => setYtNotifySubscribers(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                      <span className="text-sm text-white/70">Notify Subscribers</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={ytMadeForKids} onChange={(e) => setYtMadeForKids(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                      <span className="text-sm text-white/70">Made for Kids</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={ytPaidPromotion} onChange={(e) => setYtPaidPromotion(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                      <span className="text-sm text-white/70">Includes paid promotion</span>
                    </label>
                  </div>
                  <p className="-mt-1 text-[13px] text-white/60">
                    Comments follow your channel&apos;s comment settings in YouTube Studio. YouTube doesn&apos;t let apps change them per video.
                  </p>

                  <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <label htmlFor="yt-tags" className="text-[13px] text-white/75">Tags</label>
                        <InfoTip label="How YouTube tags work">
                          <p>Tags work on Shorts and regular videos alike. ClipDash sends them to YouTube as real tags, not as text in your description.</p>
                          <p className="mt-2">Viewers don&apos;t see tags, and YouTube says they play a minimal role in discovery. Your title, description and hashtags matter more, especially for Shorts.</p>
                          <p className="mt-2 text-white/60">YouTube Studio&apos;s upload defaults only apply to uploads made on youtube.com, not to videos posted through apps like ClipDash. To reuse tags, save them in a template or in Settings → Upload Defaults.</p>
                        </InfoTip>
                      </div>
                      <input id="yt-tags" type="text" value={ytTags} onChange={(e) => setYtTags(e.target.value)} placeholder="Comma-separated, e.g. warzone, gaming highlights" className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/50 outline-none focus:border-blue-300/40" />
                      <p className="mt-1 text-[13px] text-white/60">Search keywords, separate from the hashtags in your description. 500 characters in total.</p>
                    </div>
                    <div>
                      <label htmlFor="yt-language" className="block text-[13px] text-white/75 mb-1.5">Video language</label>
                      <select id="yt-language" aria-label="Video language" value={ytLanguage} onChange={(e) => setYtLanguage(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40">
                        <option value="" className="bg-neutral-900">Not set</option>
                        {YOUTUBE_LANGUAGES.map((l) => (<option key={l.value} value={l.value} className="bg-neutral-900">{l.label}</option>))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="yt-playlist" className="block text-[13px] text-white/75 mb-1.5">Add to playlist</label>
                      {ytSingleAccountId ? (
                        <>
                          <select id="yt-playlist" aria-label="Add to playlist"
                            value={ytPlaylists.some((pl) => pl.id === ytPlaylistId) ? ytPlaylistId : ""}
                            onChange={(e) => setYtPlaylistId(e.target.value)}
                            disabled={ytPlaylistsFor !== ytSingleAccountId}
                            className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40 disabled:opacity-50"
                          >
                            <option value="" className="bg-neutral-900">{ytPlaylistsFor !== ytSingleAccountId ? "Loading playlists..." : "None"}</option>
                            {ytPlaylists.map((pl) => (<option key={pl.id} value={pl.id} className="bg-neutral-900">{pl.title}</option>))}
                          </select>
                          {ytPlaylistsFor === ytSingleAccountId && ytPlaylists.length === 0 && (
                            <p className="mt-1 text-[13px] text-white/60">No playlists found on this channel.</p>
                          )}
                        </>
                      ) : (
                        <p className="text-[13px] text-white/75">
                          {ytChannels.length === 0 ? "Choose a channel first." : "Select a single YouTube channel to add this video to a playlist."}
                        </p>
                      )}
                    </div>
                  </div>

                  <MoreOptions
                    platformName="YouTube"
                    changedCount={
                      Number(!ytAllowEmbedding) + Number(!ytPublicStats) + Number(ytLicense !== "youtube")
                      + Number(Boolean(ytRecordingDate)) + Number(ytLocalizations.some((l) => l.language))
                    }
                  >
                    <div className="flex flex-wrap gap-x-6 gap-y-3">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={ytAllowEmbedding} onChange={(e) => setYtAllowEmbedding(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                        <span className="text-sm text-white/70">Allow Embedding</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={ytPublicStats} onChange={(e) => setYtPublicStats(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                        <span className="text-sm text-white/70">Show Like Count</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs text-white/40 mb-1.5">License</label>
                        <select aria-label="License" value={ytLicense} onChange={(e) => setYtLicense(e.target.value as "youtube" | "creativeCommon")} className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40">
                          <option value="youtube" className="bg-neutral-900">Standard YouTube License</option>
                          <option value="creativeCommon" className="bg-neutral-900">Creative Commons (Attribution)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="yt-recording-date" className="block text-xs text-white/40 mb-1.5">Recording date</label>
                        <input
                          id="yt-recording-date"
                          type="date"
                          value={ytRecordingDate}
                          max={toDatePart(new Date())}
                          onChange={(e) => setYtRecordingDate(e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none [color-scheme:dark] focus:border-blue-300/40"
                        />
                      </div>
                    </div>
                    {/* Translations: title and description shown to viewers in other languages */}
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs text-white/40">Translations</p>
                        <InfoTip label="About YouTube translations">
                          Viewers whose YouTube is set to one of these languages see your translated title and description instead. YouTube needs the video language set first.
                        </InfoTip>
                      </div>
                      {!ytLanguage ? (
                        <p className="mt-2 text-xs text-white/30">Set the video language to add translations.</p>
                      ) : (
                        <div className="mt-2 space-y-3">
                          {ytLocalizations.map((loc, i) => {
                            const taken = new Set(ytLocalizations.filter((_, j) => j !== i).map((l) => l.language));
                            const update = (patch: Partial<typeof loc>) =>
                              setYtLocalizations((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
                            return (
                              <div key={i} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                                <div className="flex items-center gap-2">
                                  <select
                                    value={loc.language}
                                    onChange={(e) => update({ language: e.target.value })}
                                    aria-label="Translation language"
                                    className="flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40"
                                  >
                                    <option value="" className="bg-neutral-900">Choose a language</option>
                                    {YOUTUBE_LANGUAGES.filter((l) => l.value !== ytLanguage && (!taken.has(l.value) || l.value === loc.language)).map((l) => (
                                      <option key={l.value} value={l.value} className="bg-neutral-900">{l.label}</option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => setYtLocalizations((prev) => prev.filter((_, j) => j !== i))}
                                    aria-label="Remove translation"
                                    className="rounded-lg p-2 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
                                  >
                                    <XIcon className="h-3.5 w-3.5" weight="bold" />
                                  </button>
                                </div>
                                <input aria-label="Translated title" type="text" value={loc.title} maxLength={100} onChange={(e) => update({ title: e.target.value })} placeholder="Translated title" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                                <textarea aria-label="Translated description" value={loc.description} maxLength={5000} onChange={(e) => update({ description: e.target.value })} placeholder="Translated description (optional)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                                {loc.language && !loc.title.trim() && (
                                  <p className="text-xs text-amber-400/70">Add a title, or this translation will be skipped.</p>
                                )}
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => setYtLocalizations((prev) => [...prev, { language: "", title: "", description: "" }])}
                            className="flex items-center gap-1.5 text-xs text-blue-400/80 transition-colors hover:text-blue-300"
                          >
                            <Plus className="h-3.5 w-3.5" weight="bold" />
                            Add a translation
                          </button>
                        </div>
                      )}
                    </div>
                  </MoreOptions>

                  {/* Per-platform caption override */}
                  <div className="pt-4 border-t border-white/10">
                    <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "youtube" ? null : "youtube")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                      <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "youtube" ? "rotate-90" : ""}`} weight="bold" />
                      Customize caption for YouTube
                    </button>
                    {openCaptionOverride === "youtube" && (
                      <div className="mt-3 space-y-2">
                        <input aria-label="YouTube title" type="text" value={platformTitleOverrides.youtube || ""} onChange={(e) => setPlatformTitleOverrides((p) => ({ ...p, youtube: e.target.value }))} placeholder="Title (optional — uses global title)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                        <textarea aria-label="YouTube description" value={platformDescOverrides.youtube || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, youtube: e.target.value }))} placeholder="Description (optional — uses global description)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      </div>
                    )}
                  </div>

                  {/* Save Preset */}
                  <div className="pt-4 border-t border-white/10">
                    {showSavePreset ? (
                      <div className="flex items-center gap-2">
                        <input aria-label="Preset name" type="text" value={newPresetName} onChange={(e) => setNewPresetName(e.target.value)} placeholder="Preset name..." className="flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" autoFocus />
                        <button onClick={saveYtPreset} disabled={!newPresetName.trim()} className="rounded-lg bg-blue-400 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-blue-300 disabled:opacity-50">Save</button>
                        <button onClick={() => { setShowSavePreset(false); setNewPresetName(""); }} className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 transition-colors hover:bg-white/10">Cancel</button>
                      </div>
                    ) : (
                      <button onClick={() => setShowSavePreset(true)} className="flex items-center gap-2 text-sm text-white/70 transition-colors hover:text-white">
                        <Stack className="w-4 h-4" weight="duotone" />
                        Save current settings as preset
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TikTok Settings */}
            {postMode === "video" && selectedPlatforms.includes("tiktok") && (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <h2 className="flex items-center gap-3 whitespace-nowrap text-lg font-semibold sm:text-xl">
                    <span className="text-white">{PLATFORMS.find(p => p.key === "tiktok")?.icon}</span>
                    TikTok Settings
                  </h2>
                  {(platformAccountsList.tiktok?.length ?? 0) > 1 ? (
                    <div className="flex min-w-0 items-baseline gap-1.5 text-[13px] [overflow-wrap:anywhere]">
                      <span className="shrink-0 text-white/60">Posting to:</span>
                      <span className="text-white/70">
                        {(selectedAccountIds.tiktok || []).map((id) => platformAccountsList.tiktok?.find((a) => a.id === id)?.profileName || "Account").join(", ") || <span className="text-amber-200">none selected</span>}
                      </span>
                    </div>
                  ) : (ttAggregate?.nicknames[0] || platformAccounts.tiktok?.profileName) ? (
                    <div className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.tiktok?.avatarUrl && (
                        <img src={proxiedAvatar(platformAccounts.tiktok.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />
                      )}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{ttAggregate?.nicknames[0] || platformAccounts.tiktok?.profileName}</span></span>
                    </div>
                  ) : null}
                </div>

                <div className="p-5 sm:p-6 space-y-5">
                  {/* ── Points 2–4: Interaction settings ── */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                    <p className="text-[13px] font-semibold text-white/60 uppercase tracking-wider">Interaction settings</p>

                    {/* Point 2: Allow Comments */}
                    <div className={`flex items-center justify-between ${ttAggregate?.allCommentDisabled ? "opacity-40" : ""}`}>
                      <div>
                        <p className="text-sm text-white/80">Allow comments</p>
                        {ttAggregate?.allCommentDisabled && <p className="text-[13px] text-white/60">Disabled on your TikTok account</p>}
                        {ttAggregate && !ttAggregate.allCommentDisabled && ttAggregate.anyCommentDisabled && (
                          <p className="text-[13px] text-white/60">Disabled at account level for: {ttAggregate.commentDisabledAccounts.join(", ")} — they&apos;ll post with comments off regardless.</p>
                        )}
                      </div>
                      <button role="switch" aria-checked={ttAllowComments} aria-label="Allow comments"
                        type="button"
                        disabled={!!ttAggregate?.allCommentDisabled}
                        onClick={() => setTtAllowComments((v) => !v)}
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ttAllowComments ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${ttAllowComments ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>

                    {/* Point 3: Allow Duet */}
                    <div className={ttAggregate?.allDuetDisabled ? "opacity-40" : ""}>
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-white/80">Allow Duet</p>
                        <button role="switch" aria-checked={ttAllowDuet} aria-label="Allow Duet"
                          type="button"
                          disabled={!!ttAggregate?.allDuetDisabled}
                          onClick={() => setTtAllowDuet((v) => !v)}
                          className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ttAllowDuet ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
                        >
                          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${ttAllowDuet ? "translate-x-5" : "translate-x-0"}`} />
                        </button>
                      </div>
                      {ttAggregate?.allDuetDisabled && <p className="text-[13px] text-white/60 mt-1">Disabled on your TikTok account</p>}
                      {ttAggregate && !ttAggregate.allDuetDisabled && ttAggregate.anyDuetDisabled && (
                        <p className="text-[13px] text-white/60 mt-1">Disabled at account level for: {ttAggregate.duetDisabledAccounts.join(", ")} — they&apos;ll post with duet off regardless.</p>
                      )}
                      {ttAllowDuet && ttPrivacyLevel === "SELF_ONLY" && (
                        <p className="text-[13px] text-amber-200 mt-1">Duet is not available for private posts — this setting will apply when posting publicly.</p>
                      )}
                    </div>

                    {/* Point 4: Allow Stitch */}
                    <div className={ttAggregate?.allStitchDisabled ? "opacity-40" : ""}>
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-white/80">Allow Stitch</p>
                        <button role="switch" aria-checked={ttAllowStitch} aria-label="Allow Stitch"
                          type="button"
                          disabled={!!ttAggregate?.allStitchDisabled}
                          onClick={() => setTtAllowStitch((v) => !v)}
                          className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ttAllowStitch ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
                        >
                          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${ttAllowStitch ? "translate-x-5" : "translate-x-0"}`} />
                        </button>
                      </div>
                      {ttAggregate?.allStitchDisabled && <p className="text-[13px] text-white/60 mt-1">Disabled on your TikTok account</p>}
                      {ttAggregate && !ttAggregate.allStitchDisabled && ttAggregate.anyStitchDisabled && (
                        <p className="text-[13px] text-white/60 mt-1">Disabled at account level for: {ttAggregate.stitchDisabledAccounts.join(", ")} — they&apos;ll post with stitch off regardless.</p>
                      )}
                      {ttAllowStitch && ttPrivacyLevel === "SELF_ONLY" && (
                        <p className="text-[13px] text-amber-200 mt-1">Stitch is not available for private posts — this setting will apply when posting publicly.</p>
                      )}
                    </div>
                  </div>

                  {/* ── Point 5: Content disclosure ── */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                    <p className="text-[13px] font-semibold text-white/60 uppercase tracking-wider">Content disclosure</p>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-white/80">Disclose video content</p>
                        <p className="text-[13px] text-white/60 mt-0.5">Turn on if this video promotes a brand, product, or service</p>
                      </div>
                      <button role="switch" aria-checked={ttCommercialToggle} aria-label="Disclose video content"
                        type="button"
                        onClick={() => {
                          const next = !ttCommercialToggle;
                          setTtCommercialToggle(next);
                          if (!next) { setTtBrandOrganic(false); setTtBrandContent(false); }
                        }}
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ttCommercialToggle ? "bg-blue-500" : "bg-white/10"}`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${ttCommercialToggle ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>

                    {ttCommercialToggle && (
                      <div
                        id="tt-disclosure"
                        className="relative space-y-2"
                        onMouseEnter={() => setTtDisclosureHover(true)}
                        onMouseLeave={() => setTtDisclosureHover(false)}
                      >
                        {/* Hover tooltip — shown when toggle is on but neither box is checked */}
                        {ttDisclosureHover && !ttBrandOrganic && !ttBrandContent && (
                          <div className="absolute -top-10 left-1/2 -translate-x-1/2 z-50 hidden sm:block whitespace-nowrap rounded-lg border border-white/15 bg-neutral-900 px-3 py-1.5 text-xs text-white shadow-xl">
                            You need to indicate if your content promotes yourself, a third party, or both.
                            <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-900" />
                          </div>
                        )}
                        <label className={`flex items-start gap-3 cursor-pointer rounded-xl border p-3 transition-colors ${ttBrandOrganic ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/[0.02]"}`}>
                          <input
                            type="checkbox"
                            checked={ttBrandOrganic}
                            onChange={(e) => setTtBrandOrganic(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-blue-400 shrink-0 focus:outline-2 focus:outline-offset-2 focus:outline-blue-300"
                          />
                          <div>
                            <p className={`text-sm font-medium ${ttBrandOrganic ? "text-white" : "text-white/80"}`}>Your Brand</p>
                            <p className="text-[13px] text-white/60">You are promoting yourself or your own business</p>
                            <p className="text-[13px] text-blue-300 mt-0.5">Your video will be labeled as &quot;{yourBrandLabel(ttBrandContent)}&quot;</p>
                          </div>
                        </label>
                        <label className={`flex items-start gap-3 cursor-pointer rounded-xl border p-3 transition-colors ${ttBrandContent ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/[0.02]"}`}>
                          <input
                            type="checkbox"
                            checked={ttBrandContent}
                            onChange={(e) => setTtBrandContent(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-blue-400 shrink-0 focus:outline-2 focus:outline-offset-2 focus:outline-blue-300"
                          />
                          <div>
                            <p className={`text-sm font-medium ${ttBrandContent ? "text-white" : "text-white/80"}`}>Branded Content</p>
                            <p className="text-[13px] text-white/60">You are promoting another brand or a third party (paid partnership)</p>
                            <p className="text-[13px] text-blue-300 mt-0.5">Your video will be labeled as &quot;Paid partnership&quot;</p>
                          </div>
                        </label>
                        {!ttBrandOrganic && !ttBrandContent && (
                          <p className="text-[13px] text-amber-200 px-1">Select at least one option above to continue</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* AI-generated content disclosure */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-2">
                    <p className="text-[13px] font-semibold text-white/60 uppercase tracking-wider">AI-generated content</p>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-white/80">Label as AI-generated</p>
                        <p className="text-[13px] text-white/60 mt-0.5">This video was created or significantly assisted by AI</p>
                      </div>
                      <button role="switch" aria-checked={aiGenerated} aria-label="Label as AI-generated"
                        type="button"
                        onClick={() => setAiGenerated((v) => !v)}
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${aiGenerated ? "bg-blue-500" : "bg-white/10"}`}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${aiGenerated ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>
                    {aiGenerated && (
                      <p className="text-[13px] text-blue-300">TikTok will label this post as AI-generated content. {!onlyTikTok && <>This is the same switch as &quot;Label as AI-generated&quot; in the post details.</>}</p>
                    )}
                  </div>

                  {/* Duration warning */}
                  {ttAggregate && ttAggregate.maxDuration > 0 && videoDuration !== null && videoDuration > ttAggregate.maxDuration && (
                    <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                      <p className="text-sm text-red-300">
                        Video is {Math.round(videoDuration)}s — exceeds the maximum of {ttAggregate.maxDuration}s
                        {ttAggregate.ids.length > 1 ? " across your selected TikTok accounts." : " for your TikTok account."}
                      </p>
                    </div>
                  )}

                  {/* Consent checkboxes — required before scheduling */}
                  <div className="space-y-3">
                    {/* Checkbox 1: TikTok's required Music Usage Confirmation (exact wording) */}
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        id="tt-consent"
                        type="checkbox"
                        checked={ttConsentChecked}
                        onChange={(e) => setTtConsentChecked(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-white shrink-0 focus:outline-2 focus:outline-offset-2 focus:outline-blue-300"
                      />
                      <span className="text-sm text-white/75">
                        {ttBrandContent ? (
                          <>By posting, you agree to TikTok&apos;s{" "}
                            <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline underline-offset-2 hover:text-blue-300">Branded Content Policy</a>
                            {" "}and{" "}
                            <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline underline-offset-2 hover:text-blue-300">Music Usage Confirmation</a>.
                          </>
                        ) : (
                          <>By posting, you agree to TikTok&apos;s{" "}
                            <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline underline-offset-2 hover:text-blue-300">Music Usage Confirmation</a>.
                          </>
                        )}
                      </span>
                    </label>

                    {/* Checkbox 2: Content rights confirmation */}
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        id="tt-rights"
                        type="checkbox"
                        checked={ttContentRightsChecked}
                        onChange={(e) => setTtContentRightsChecked(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-white shrink-0 focus:outline-2 focus:outline-offset-2 focus:outline-blue-300"
                      />
                      <span className="text-sm text-white/75">
                        I confirm I am the creator or authorized rights holder of this content and consent to it being published on TikTok on my behalf.
                      </span>
                    </label>
                  </div>

                  {/* Processing notice */}
                  <p className="text-[13px] text-white/60 pt-1">
                    Content may take a few minutes to appear on your TikTok profile after publishing.
                  </p>

                  <MoreOptions platformName="TikTok" changedCount={Number(ttCoverSeconds.trim() !== "")}>
                    <div className="space-y-2">
                      <label className="block text-xs text-white/40">Cover frame</label>
                      <div className="flex items-center gap-3">
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={ttCoverSeconds}
                          onChange={(e) => setTtCoverSeconds(e.target.value)}
                          placeholder="0"
                          aria-label="TikTok cover frame, in seconds"
                          className="w-24 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40"
                        />
                        <span className="text-xs text-white/40">Seconds into the video. Optional: TikTok picks a frame if blank.</span>
                      </div>
                      {ttCoverSeconds.trim() !== "" && secondsToMs(ttCoverSeconds, videoDuration) === undefined && (
                        <p className="text-xs text-amber-400/70">That time isn&apos;t within the video, so it will be ignored.</p>
                      )}
                    </div>
                  </MoreOptions>

                  {/* Per-platform caption override */}
                  <div className="pt-4 border-t border-white/10">
                    <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "tiktok" ? null : "tiktok")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                      <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "tiktok" ? "rotate-90" : ""}`} weight="bold" />
                      Customize caption for TikTok
                    </button>
                    {openCaptionOverride === "tiktok" && (
                      <div className="mt-3 space-y-2">
                        <input aria-label="TikTok title" type="text" value={platformTitleOverrides.tiktok || ""} onChange={(e) => setPlatformTitleOverrides((p) => ({ ...p, tiktok: e.target.value }))} placeholder="Title (optional — uses global title)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                        <textarea aria-label="TikTok description" value={platformDescOverrides.tiktok || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, tiktok: e.target.value }))} placeholder="Description (optional — uses global description)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Instagram Settings */}
            {postMode === "video" && selectedPlatforms.includes("instagram") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-pink-500">{PLATFORMS.find(p => p.key === "instagram")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">Instagram Settings</h2>
                  {(platformAccountsList.instagram?.length ?? 0) > 1 ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      <span className="text-[13px] text-white/60">Posting to:</span>
                      <span className="text-xs text-white/70">{(selectedAccountIds.instagram || []).map((id) => platformAccountsList.instagram?.find((a) => a.id === id)?.profileName || "Account").join(", ") || <span className="text-amber-400/70">none selected</span>}</span>
                    </div>
                  ) : platformAccounts.instagram?.profileName ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.instagram.avatarUrl && (
                        <img src={proxiedAvatar(platformAccounts.instagram.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />
                      )}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.instagram.profileName}</span></span>
                    </div>
                  ) : null}
                </div>
                <div className="p-5 sm:p-6 space-y-4">
                  <div>
                    <FormatPicker
                      label="Post Type"
                      options={[
                        { value: "reel", label: "Reel", icon: <FilmStrip className="h-4 w-4" weight="bold" /> },
                        { value: "post", label: "Post", icon: <ImageSquare className="h-4 w-4" weight="bold" /> },
                        { value: "story", label: "Story", icon: <ClockCountdown className="h-4 w-4" weight="bold" /> },
                      ]}
                      value={igType}
                      onChange={(v) => setIgType(v as InstagramType)}
                    />
                    <p className="text-xs text-white/30 mt-1.5">
                      {igType === "story" ? "Video will be posted as a Story (24hr, no caption)" : "Video will be published as a Reel"}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs text-white/40 mb-1.5">First Comment</label>
                    <input aria-label="First Comment" type="text" value={igFirstComment} onChange={(e) => setIgFirstComment(e.target.value)} placeholder="Add hashtags or a comment..." className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                  </div>
                  <div>
                    <label className="block text-xs text-white/40 mb-1.5">Tag people</label>
                    <input aria-label="Tag people" type="text" value={igUserTags} onChange={(e) => setIgUserTags(e.target.value)} placeholder="Usernames, e.g. @friend, @brand" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    {parseList(igUserTags).length > normalizeInstagramUserTags(igUserTags).length ? (
                      <p className="mt-1 text-xs text-amber-400/70">
                        Only {normalizeInstagramUserTags(igUserTags).map((u) => `@${u}`).join(", ") || "valid usernames"} will be tagged (max 20; letters, numbers, periods and underscores).
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-white/30">Tagged accounts are notified, and the {igType === "story" ? "story" : "reel"} appears on their profile&apos;s Tagged tab.</p>
                    )}
                  </div>

                  {igType !== "story" && (
                    <div>
                      <label className="block text-xs text-white/40 mb-1.5">Collaborators</label>
                      <input aria-label="Collaborators" type="text" value={igCollaborators} onChange={(e) => setIgCollaborators(e.target.value)} placeholder="Up to 3 usernames, e.g. @friend, @brand" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      {parseList(igCollaborators).length > normalizeInstagramCollaborators(igCollaborators).length ? (
                        <p className="mt-1 text-xs text-amber-400/70">
                          Only {normalizeInstagramCollaborators(igCollaborators).map((u) => `@${u}`).join(", ") || "valid usernames"} will be invited (max 3; letters, numbers, periods and underscores).
                        </p>
                      ) : (
                        <p className="mt-1 text-xs text-white/30">They get an invite to be shown as co-authors of the post.</p>
                      )}
                    </div>
                  )}
                  {igType !== "story" && (
                    <MoreOptions
                      platformName="Instagram"
                      changedCount={Number(Boolean(igAudioName.trim())) + Number(igCoverSeconds.trim() !== "") + Number(!igShareToFeed)}
                    >
                      <div>
                        <label className="block text-xs text-white/40 mb-1.5">Audio name</label>
                        <input aria-label="Audio name" type="text" value={igAudioName} maxLength={100} onChange={(e) => setIgAudioName(e.target.value)} placeholder="Name your original audio (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                        <p className="mt-1 text-xs text-white/30">Shown instead of &quot;Original audio&quot;. Instagram lets you rename it only once.</p>
                      </div>
                      <div>
                        <label className="block text-xs text-white/40 mb-1.5">Cover frame</label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            step={0.1}
                            value={igCoverSeconds}
                            onChange={(e) => setIgCoverSeconds(e.target.value)}
                            placeholder="0"
                            aria-label="Instagram cover frame, in seconds"
                            className="w-24 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40"
                          />
                          <span className="text-xs text-white/40">seconds in{thumbnail || lastThumbnailPath ? " (blank uses your thumbnail)" : " (optional)"}</span>
                        </div>
                        {igCoverSeconds.trim() !== "" && secondsToMs(igCoverSeconds, videoDuration) === undefined && (
                          <p className="mt-1 text-xs text-amber-400/70">That time isn&apos;t within the video, so it will be ignored.</p>
                        )}
                      </div>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={igShareToFeed} onChange={(e) => setIgShareToFeed(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                        <span className="text-sm text-white/70">Also show in main feed</span>
                      </label>
                    </MoreOptions>
                  )}

                  {/* Per-platform caption override */}
                  <div className="pt-4 border-t border-white/10">
                    <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "instagram" ? null : "instagram")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                      <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "instagram" ? "rotate-90" : ""}`} weight="bold" />
                      Customize caption for Instagram
                    </button>
                    {openCaptionOverride === "instagram" && (
                      <div className="mt-3 space-y-2">
                        <input aria-label="Instagram title" type="text" value={platformTitleOverrides.instagram || ""} onChange={(e) => setPlatformTitleOverrides((p) => ({ ...p, instagram: e.target.value }))} placeholder="Title (optional — uses global title)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                        <textarea aria-label="Instagram description" value={platformDescOverrides.instagram || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, instagram: e.target.value }))} placeholder="Description (optional — uses global description)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Facebook caption override */}
            {selectedPlatforms.includes("facebook") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-blue-500">{PLATFORMS.find(p => p.key === "facebook")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">Facebook Settings</h2>
                  {(platformAccountsList.facebook?.length ?? 0) > 1 ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      <span className="text-[13px] text-white/60">Posting to:</span>
                      <span className="text-xs text-white/70">{(selectedAccountIds.facebook || []).map((id) => platformAccountsList.facebook?.find((a) => a.id === id)?.profileName || "Page").join(", ") || <span className="text-amber-400/70">none selected</span>}</span>
                    </div>
                  ) : platformAccounts.facebook?.profileName ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.facebook.avatarUrl && <img src={proxiedAvatar(platformAccounts.facebook.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.facebook.profileName}</span></span>
                    </div>
                  ) : null}
                </div>
                <div className="p-5 sm:p-6">
                  {postMode === "text" && (
                    <>
                    <p className="text-xs text-white/40 mb-3">Optionally customize the text for Facebook. Leave blank to use the base text.</p>
                    <textarea aria-label="Facebook description" value={platformDescOverrides.facebook || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, facebook: e.target.value }))} placeholder="Custom text for Facebook (optional)" rows={3} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    <p className="mt-1.5 text-xs text-white/30 text-right">{(platformDescOverrides.facebook || "").length}/63,206</p>
                    </>
                  )}
                  {postMode === "video" && (
                  <>
                  <p className="mb-4 text-xs text-white/40">Facebook shows every video as a Reel, at any length.</p>
                  <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "facebook" ? null : "facebook")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                    <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "facebook" ? "rotate-90" : ""}`} weight="bold" />
                    Customize caption for Facebook
                  </button>
                  {openCaptionOverride === "facebook" && (
                    <div className="mt-3 space-y-2">
                      <input aria-label="Facebook title" type="text" value={platformTitleOverrides.facebook || ""} onChange={(e) => setPlatformTitleOverrides((p) => ({ ...p, facebook: e.target.value }))} placeholder="Title (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      <textarea aria-label="Facebook description" value={platformDescOverrides.facebook || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, facebook: e.target.value }))} placeholder="Description (optional)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            )}

            {/* LinkedIn caption override */}
            {selectedPlatforms.includes("linkedin") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-blue-400">{PLATFORMS.find(p => p.key === "linkedin")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">LinkedIn Settings</h2>
                  {(platformAccountsList.linkedin?.length ?? 0) > 1 ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      <span className="text-[13px] text-white/60">Posting to:</span>
                      <span className="text-xs text-white/70">{(selectedAccountIds.linkedin || []).map((id) => platformAccountsList.linkedin?.find((a) => a.id === id)?.profileName || "Profile").join(", ") || <span className="text-amber-400/70">none selected</span>}</span>
                    </div>
                  ) : platformAccounts.linkedin?.profileName ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.linkedin.avatarUrl && <img src={proxiedAvatar(platformAccounts.linkedin.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.linkedin.profileName}</span></span>
                    </div>
                  ) : null}
                </div>
                <div className="p-5 sm:p-6">
                  <div className="mb-4">
                    <label className="block text-xs text-white/40 mb-1.5">Audience visibility</label>
                    <select aria-label="Audience visibility" value={linkedinVisibility} onChange={(e) => setLinkedinVisibility(e.target.value as typeof linkedinVisibility)} className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40">
                      <option value="PUBLIC" className="bg-neutral-900">Anyone, on or off LinkedIn</option>
                      <option value="LOGGED_IN" className="bg-neutral-900">Anyone signed in to LinkedIn</option>
                      <option value="CONNECTIONS" className="bg-neutral-900">Connections only</option>
                    </select>
                  </div>
                  <MoreOptions
                    platformName="LinkedIn"
                    className="mb-4"
                    changedCount={Number(liDisableReshare) + Number(postMode === "video" && Boolean(liAltText.trim()))}
                  >
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={!liDisableReshare} onChange={(e) => setLiDisableReshare(!e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                      <span className="text-sm text-white/70">Allow others to repost</span>
                    </label>
                    {postMode === "video" && (
                      <div>
                        <label className="block text-xs text-white/40 mb-1.5">Alt text</label>
                        <textarea aria-label="Alt text" value={liAltText} onChange={(e) => setLiAltText(e.target.value)} maxLength={1000} rows={2} placeholder="Describe the video for people using screen readers (optional)" className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      </div>
                    )}
                  </MoreOptions>
                  {postMode === "text" && (
                    <>
                    <p className="text-xs text-white/40 mb-3">Optionally customize the text for LinkedIn. Leave blank to use the base text.</p>
                    <textarea aria-label="LinkedIn description" value={platformDescOverrides.linkedin || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, linkedin: e.target.value }))} placeholder="Custom text for LinkedIn (optional)" rows={3} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    <p className="mt-1.5 text-xs text-white/30 text-right">{(platformDescOverrides.linkedin || "").length}/3,000</p>
                    </>
                  )}
                  {postMode === "video" && (
                  <>
                  <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "linkedin" ? null : "linkedin")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                    <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "linkedin" ? "rotate-90" : ""}`} weight="bold" />
                    Customize caption for LinkedIn
                  </button>
                  {openCaptionOverride === "linkedin" && (
                    <div className="mt-3 space-y-2">
                      <input aria-label="LinkedIn title" type="text" value={platformTitleOverrides.linkedin || ""} onChange={(e) => setPlatformTitleOverrides((p) => ({ ...p, linkedin: e.target.value }))} placeholder="Title (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      <textarea aria-label="LinkedIn description" value={platformDescOverrides.linkedin || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, linkedin: e.target.value }))} placeholder="Description (optional)" rows={2} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            )}

            {/* Bluesky Settings */}
            {selectedPlatforms.includes("bluesky") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-sky-400">{PLATFORMS.find(p => p.key === "bluesky")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">Bluesky Settings</h2>
                  {(platformAccountsList.bluesky?.length ?? 0) > 1 ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      <span className="text-[13px] text-white/60">Posting to:</span>
                      <span className="text-xs text-white/70">{(selectedAccountIds.bluesky || []).map((id) => platformAccountsList.bluesky?.find((a) => a.id === id)?.profileName || "Account").join(", ") || <span className="text-amber-400/70">none selected</span>}</span>
                    </div>
                  ) : platformAccounts.bluesky?.profileName ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.bluesky.avatarUrl && <img src={proxiedAvatar(platformAccounts.bluesky.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.bluesky.profileName}</span></span>
                    </div>
                  ) : null}
                </div>
                <div className="p-5 sm:p-6">
                  {postMode === "video" && (
                    <p className="text-xs text-white/40 mb-3">Video will be posted as a Bluesky video post. Caption is limited to 300 characters.</p>
                  )}
                  {postMode === "video" && (
                    <div className="mb-4 space-y-4">
                      <div>
                        <label className="block text-xs text-white/40 mb-1.5">Who can reply</label>
                        <select aria-label="Who can reply" value={bskyReplyGate} onChange={(e) => setBskyReplyGate(e.target.value as typeof bskyReplyGate)} className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40">
                          <option value="everyone" className="bg-neutral-900">Everyone</option>
                          <option value="following" className="bg-neutral-900">People you follow</option>
                          <option value="followers" className="bg-neutral-900">Your followers</option>
                          <option value="mentioned" className="bg-neutral-900">People you mention</option>
                          <option value="nobody" className="bg-neutral-900">Nobody</option>
                        </select>
                      </div>
                      <MoreOptions
                        platformName="Bluesky"
                        className=""
                        changedCount={
                          Number(Boolean(bskyLanguage)) + Number(Boolean(bskyAltText.trim())) + Number(Boolean(bskyAdultLabel))
                          + Number(bskyGraphicMedia) + Number(!bskyAllowQuotes)
                        }
                      >
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Post language</label>
                          <select aria-label="Post language" value={bskyLanguage} onChange={(e) => setBskyLanguage(e.target.value)} className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40">
                            <option value="" className="bg-neutral-900">Not set</option>
                            {LANGUAGE_OPTIONS.map((l) => (<option key={l.value} value={l.value} className="bg-neutral-900">{l.label}</option>))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Alt text</label>
                          <textarea aria-label="Alt text" value={bskyAltText} onChange={(e) => setBskyAltText(e.target.value)} maxLength={1000} rows={2} placeholder="Describe the video for people using screen readers (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40 resize-none" />
                        </div>
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Content warning</label>
                          <div className="flex flex-wrap gap-2">
                            {([
                              { value: "", label: "None" },
                              { value: "sexual", label: "Suggestive" },
                              { value: "nudity", label: "Nudity" },
                              { value: "porn", label: "Adult" },
                            ] as const).map((o) => (
                              <button aria-pressed={bskyAdultLabel === o.value}
                                key={o.value || "none"}
                                type="button"
                                onClick={() => setBskyAdultLabel(o.value)}
                                className={`rounded-lg border px-3 py-1.5 text-xs transition-colors ${bskyAdultLabel === o.value ? "border-blue-300/40 bg-blue-400/15 text-blue-100" : "border-white/10 bg-white/5 text-white/60 hover:text-white/80"}`}
                              >
                                {o.label}
                              </button>
                            ))}
                          </div>
                          <label className="mt-2.5 flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={bskyGraphicMedia} onChange={(e) => setBskyGraphicMedia(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                            <span className="text-sm text-white/70">Graphic media</span>
                            <span className="text-xs text-white/30">Violence, gore or injury</span>
                          </label>
                        </div>
                        <label className="flex cursor-pointer items-center gap-2">
                          <input type="checkbox" checked={bskyAllowQuotes} onChange={(e) => setBskyAllowQuotes(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                          <span className="text-sm text-white/70">Allow quote posts</span>
                        </label>
                      </MoreOptions>
                    </div>
                  )}
                  {postMode === "text" && (
                    <>
                    <p className="text-xs text-white/40 mb-3">Optionally customize the text for Bluesky. Leave blank to use the base text.</p>
                    <textarea aria-label="Bluesky caption" value={platformDescOverrides.bluesky || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, bluesky: e.target.value }))} placeholder="Custom text for Bluesky (optional)" rows={3} maxLength={300} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    <p className="mt-1.5 text-xs text-white/30 text-right">{(platformDescOverrides.bluesky || "").length}/300</p>
                    </>
                  )}
                  {postMode === "video" && (
                  <>
                  <button type="button" onClick={() => setOpenCaptionOverride(openCaptionOverride === "bluesky" ? null : "bluesky")} className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors">
                    <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "bluesky" ? "rotate-90" : ""}`} weight="bold" />
                    Customize caption for Bluesky
                  </button>
                  {openCaptionOverride === "bluesky" && (
                    <div className="mt-3 space-y-2">
                      <textarea aria-label="Bluesky caption" value={platformDescOverrides.bluesky || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, bluesky: e.target.value }))} placeholder="Caption (optional, max 300 chars)" rows={3} maxLength={300} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                      <p className="text-xs text-white/30 text-right">{(platformDescOverrides.bluesky || "").length}/300</p>
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            )}

            {/* X Settings */}
            {selectedPlatforms.includes("x") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-white/80">{PLATFORMS.find(p => p.key === "x")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">X Settings</h2>
                  {(platformAccountsList.x?.length ?? 0) > 1 ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      <span className="text-[13px] text-white/60">Posting to:</span>
                      <span className="text-xs text-white/70">{(selectedAccountIds.x || []).map((id) => platformAccountsList.x?.find((a) => a.id === id)?.profileName || "Account").join(", ") || <span className="text-amber-400/70">none selected</span>}</span>
                    </div>
                  ) : platformAccounts.x?.profileName ? (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.x.avatarUrl && <img src={proxiedAvatar(platformAccounts.x.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.x.profileName}</span></span>
                    </div>
                  ) : null}
                </div>
                <div className="p-5 sm:p-6 space-y-4">
                  {postMode === "video" && (
                    <p className="text-xs text-white/40">Video will be posted as a tweet. 280 character limit applies.</p>
                  )}

                  <div>
                    <label className="text-xs text-white/50 mb-1.5 block">Who can reply</label>
                    <select
                      aria-label="Who can reply"
                      value={xReplySettings}
                      onChange={(e) => setXReplySettings(e.target.value as typeof xReplySettings)}
                      className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40"
                    >
                      <option value="everyone" className="bg-neutral-900">Everyone</option>
                      <option value="following" className="bg-neutral-900">Accounts you follow</option>
                      <option value="verified" className="bg-neutral-900">Verified accounts</option>
                      <option value="mentionedUsers" className="bg-neutral-900">Only accounts you mention</option>
                      <option value="subscribers" className="bg-neutral-900">Subscribers only</option>
                    </select>
                  </div>
                  <MoreOptions platformName="X" className="" changedCount={Number(xPaidPartnership)}>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={xPaidPartnership} onChange={(e) => setXPaidPartnership(e.target.checked)} className="w-4 h-4 rounded border-white/20 bg-white/5 accent-white" />
                      <span className="text-sm text-white/70">Paid partnership</span>
                      <span className="text-xs text-white/30">Adds X&apos;s &quot;Paid partnership&quot; label</span>
                    </label>
                  </MoreOptions>

                  {postMode === "text" && (
                    <>
                    <p className="text-xs text-white/40">Optionally customize the tweet text. Leave blank to use the base text.</p>
                    <textarea aria-label="X caption" value={platformDescOverrides.x || ""} onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, x: e.target.value }))} placeholder="Custom tweet text (optional)" rows={3} className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    <p className="mt-1.5 text-xs text-white/30 text-right">{xWeightedLength(platformDescOverrides.x || "")}/280</p>
                    </>
                  )}
                  {postMode === "video" && (
                  <>
                  <button
                    type="button"
                    onClick={() => setOpenCaptionOverride(openCaptionOverride === "x" ? null : "x")}
                    className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors"
                  >
                    <CaretRight className={`w-3 h-3 transition-transform ${openCaptionOverride === "x" ? "rotate-90" : ""}`} weight="bold" />
                    Customize tweet text
                  </button>
                  {openCaptionOverride === "x" && (
                    <div className="mt-3 space-y-2">
                      <textarea aria-label="X caption"
                        value={platformDescOverrides.x || ""}
                        onChange={(e) => setPlatformDescOverrides((p) => ({ ...p, x: e.target.value }))}
                        placeholder="Tweet text (max 280 characters)"
                        rows={3}
                        className="w-full resize-none rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40"
                      />
                      <p className="text-xs text-white/30 text-right">{xWeightedLength(platformDescOverrides.x || "")}/280</p>
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            )}

            {/* Pinterest Settings */}
            {postMode === "video" && selectedPlatforms.includes("pinterest") && (
              <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] backdrop-blur-xl">
                <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.02] p-5 sm:p-6">
                  <div className="text-red-400">{PLATFORMS.find(p => p.key === "pinterest")?.icon}</div>
                  <h2 className="text-lg font-semibold sm:text-xl">Pinterest Settings</h2>
                  <ComingSoonBadge provider="pinterest" />
                  {platformAccounts.pinterest?.profileName && (
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                      {platformAccounts.pinterest.avatarUrl && <img src={proxiedAvatar(platformAccounts.pinterest.avatarUrl) ?? ""} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-5 w-5 rounded-full object-cover ring-1 ring-white/10" />}
                      <span className="text-[13px] text-white/60">Posting as <span className="text-white/80 font-medium">{platformAccounts.pinterest.profileName}</span></span>
                    </div>
                  )}
                </div>
                <div className="p-5 sm:p-6 space-y-4">
                  <ComingSoonNote provider="pinterest" />
                  {pinAccountIds.length === 0 && (
                    <p className="text-xs text-white/50">
                      {(platformAccountsList.pinterest?.length ?? 0) > 0 ? "Choose a Pinterest account to pick its board." : "Connect Pinterest in Settings to choose a board."}
                    </p>
                  )}
                  {pinAccountIds.map((id) => {
                    const board = pinBoardOf(id);
                    const sectionKey = sectionsKey(id, board.boardId);
                    return (
                      <PinterestBoardPicker
                        key={id}
                        accountName={pinAccountName(id)}
                        boards={pinBoards[id]}
                        sections={pinSections[sectionKey]}
                        board={board}
                        onBoard={(boardId) => setPinBoardChoices((prev) => ({ ...prev, [id]: { boardId, sectionId: "" } }))}
                        onSection={(sectionId) => setPinBoardChoices((prev) => ({ ...prev, [id]: { boardId: board.boardId, sectionId } }))}
                        onRetryBoards={() => retryPinBoards(id)}
                        onRetrySections={() => retryPinSections(sectionKey)}
                      />
                    );
                  })}
                  <div>
                    <label className="block text-xs text-white/40 mb-1.5">Destination link</label>
                    <input aria-label="Destination link" type="url" value={pinLink} onChange={(e) => setPinLink(e.target.value)} placeholder="https://your-site.com (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40" />
                    {pinLink.trim() !== "" && !pinterestExtras({ link: pinLink }).link && (
                      <p className="mt-1 text-xs text-amber-400/70">Enter a full link starting with https://. This one will be skipped.</p>
                    )}
                  </div>
                  <MoreOptions
                    platformName="Pinterest"
                    changedCount={Number(Boolean(pinAltText.trim())) + Number(pinCoverSeconds.trim() !== "")}
                  >
                    <div>
                      <label className="block text-xs text-white/40 mb-1.5">Alt text</label>
                      <textarea aria-label="Alt text" value={pinAltText} onChange={(e) => setPinAltText(e.target.value)} maxLength={500} rows={2} placeholder="Describe the Pin for people using screen readers (optional)" className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40 resize-none" />
                    </div>
                    <div>
                      <label className="block text-xs text-white/40 mb-1.5">Cover frame</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={pinCoverSeconds}
                          onChange={(e) => setPinCoverSeconds(e.target.value)}
                          placeholder="0"
                          aria-label="Pinterest cover frame, in seconds"
                          className="w-24 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-blue-300/40"
                        />
                        <span className="text-xs text-white/40">seconds in{thumbnail || lastThumbnailPath ? " (blank uses your thumbnail)" : " (optional)"}</span>
                      </div>
                      {pinCoverSeconds.trim() !== "" && secondsToMs(pinCoverSeconds, videoDuration) === undefined && (
                        <p className="mt-1 text-xs text-amber-400/70">That time isn&apos;t within the video, so it will be ignored.</p>
                      )}
                    </div>
                  </MoreOptions>
                </div>
              </div>
            )}

            {/* Post-upload 9:16 convert card — for imported clips and any landscape upload not yet converted */}
            {lastUploadId
              && postMode !== "text"
              && videoWidth != null && videoHeight != null && videoWidth > videoHeight
              && conversionStatus !== "pending" && conversionStatus !== "processing"
              && !verticalUploadId
              && !burnUploadId
              && !["pending", "transcribing", "burning"].includes(burnStatus) && (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04]">
                    <Crop className="h-4 w-4 text-white/60" weight="bold" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white">Convert to 9:16</p>
                    <p className="mt-0.5 text-xs text-white/40">Reformat this clip for TikTok, Reels, and YouTube Shorts.</p>
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-white/[0.06]">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-white/30 mb-2">Style</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["blur", "crop"] as const).map((s) => (
                      <button aria-pressed={verticalStyle === s}
                        key={s}
                        type="button"
                        onClick={() => setVerticalStyle(s)}
                        className={`rounded-lg border px-3 py-1.5 text-xs transition-all ${
                          verticalStyle === s
                            ? "border-white/30 bg-white/10 text-white"
                            : "border-white/10 bg-white/[0.02] text-white/40 hover:text-white/70 hover:bg-white/[0.04]"
                        }`}
                      >
                        {s === "blur" ? "Blur background" : "Crop center"}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={async () => {
                        setVerticalEnabled(true);
                        await startConversion(lastUploadId);
                      }}
                      className="ml-auto rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-black transition-all hover:bg-white/90"
                    >
                      {conversionStatus === "failed" ? "Retry conversion" : "Convert to 9:16"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Enhance Video Panel */}
            {lastUploadId && (
              <div className="[&>div]:rounded-3xl [&>div]:bg-white/[0.03] [&>div>button]:p-5 sm:[&>div>button]:p-6">
                <EnhanceVideoPanel
                  uploadId={workingUploadId({ uploadId: lastUploadId, verticalEnabled, verticalUploadId })}
                  videoKey={lastUploadId}
                  sourceIsVertical={videoIsVertical}
                  converting={conversionRunning(verticalEnabled, conversionStatus)}
                  teamId={teamId ?? ""}
                  videoWidth={videoWidth}
                  videoHeight={videoHeight}
                  thumbnailUrl={thumbnailPreview ?? autoThumbUrl}
                  burnStatus={burnStatus}
                  burnError={burnError}
                  onBurnStart={(jobId, sourceId, videoKey) => {
                    if (videoKey !== lastUploadId) return;
                    setBurnSourceId(sourceId);
                    setBurnJobId(jobId);
                    setBurnStatus("pending");
                    setBurnProgress(0);
                    setBurnUploadId(null);
                    setBurnError(null);
                  }}
                />
              </div>
            )}

            {/* Action Buttons */}
            {(() => {
              const verticalPending = conversionRunning(verticalEnabled, conversionStatus);
              const burnPending = burnJobId !== null && burnStatus !== "done" && burnStatus !== "failed";
              const showJobDetails = verticalPending || burnPending ||
                (verticalEnabled && conversionStatus === "failed") || (burnJobId && burnStatus === "failed");
              const publishBlocked = scheduling || planBlocked || selectedPlatforms.length === 0 || !!ttValidationError || !!accountProblem || scheduleTimePassed || !!captionProblem || !!pinBoardProblem || !!ytVisibilityProblem || verticalPending || burnPending;
              const next = scheduling ? null : nextPostAction({
                planBlocked, checkingPlan, planPastDue, canStartTrial, teamLoading, role,
                disconnected, noAccounts, unpicked, selectedPlatforms, ytVisibilityProblem, tikTokAction: ttProblem?.action,
              });
              const publishLabel = scheduleType === "now" ? "Publish now" : "Schedule";
              const locked = next ? next.kind === "wait" || (next.kind === "billing" && openingPortal) : publishBlocked;
              const blockReason = next || scheduling ? null : ttValidationError || (scheduleTimePassed ? PAST_TIME_MESSAGE : captionProblem ?? pinBoardProblem);
              const actionClass = `flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-center text-[13px] font-semibold leading-4 motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 sm:flex-none sm:px-5 sm:text-sm xl:px-7 ${
                locked ? "cursor-not-allowed border border-white/10 bg-white/10 text-white/60"
                  : "bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:from-blue-300 hover:to-purple-300"
              }`;
              return (
                <div ref={actionBarRef} className={`sticky bottom-0 z-20 rounded-t-2xl border border-white/10 bg-neutral-950 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_28px_rgba(0,0,0,0.32)] sm:rounded-2xl ${showJobDetails ? "" : "lg:grid lg:grid-cols-[minmax(0,1fr)_auto]"}`}>
                  <div className="flex min-w-0 items-center justify-between gap-1 border-b border-white/10 px-2 sm:gap-2 sm:px-3 lg:border-0">
                    <button
                      type="button"
                      aria-controls="publishing-time"
                      onClick={() => {
                        const picker = document.getElementById("when-to-publish");
                        picker?.scrollIntoView({ block: "center" });
                        picker?.focus({ preventScroll: true });
                        setShowScheduleActions(true);
                      }}
                      className="flex min-h-11 min-w-0 items-center gap-1 rounded-xl px-1 text-left text-[13px] leading-4 text-white/85 hover:text-white sm:gap-2 sm:text-sm"
                    >
                      <Clock className="hidden h-4 w-4 shrink-0 text-blue-300 sm:block" />
                      <span>When: {scheduleType === "now" ? "Now" : scheduleSummary}</span>
                      <CaretDown className="h-3.5 w-3.5 shrink-0" weight="bold" />
                    </button>
                    <button type="button" aria-haspopup="dialog" onClick={() => setPreviewOpen(true)}
                      className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1 text-[13px] font-medium text-blue-300 sm:text-sm lg:hidden">
                      <Eye className="h-5 w-5" /> Preview
                    </button>
                  </div>
                  <div role="status" className="lg:order-first lg:col-span-2">
                    {next && (
                      <span className="sr-only">
                        {next.kind === "focus" && !planBlocked ? accountProblem || ytVisibilityProblem || ttValidationError || next.label : next.label}
                      </span>
                    )}
                    {blockReason && (
                      <div className="flex items-center gap-2 bg-amber-400/[0.07] px-3 py-1 text-[13px] leading-4 text-amber-200 lg:rounded-t-2xl lg:px-4 lg:py-2">
                        <Warning className="h-4 w-4 shrink-0" weight="duotone" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{blockReason}</span>
                      </div>
                    )}
                  </div>

                  {/* YouTube wants its notice beside the button that uploads; while the button leads elsewhere it says something else. */}
                  {!next && selectedPlatforms.includes("youtube") && (
                    <YouTubeUploadNotice
                      buttonLabel={publishLabel}
                      className="px-3 pt-2 text-[11px] leading-snug lg:order-first lg:col-span-2 lg:px-4"
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 p-2 sm:flex-nowrap sm:gap-3 sm:p-3 lg:justify-end">
                    <button type="button" onClick={() => handleSchedule(true)} disabled={scheduling || planBlocked} className="min-h-11 shrink-0 rounded-full border border-white/15 bg-white/5 px-3 text-[13px] text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:text-white/60 sm:px-5 sm:text-sm">Save as draft</button>

                    {/* Conversion progress — sits between the two buttons */}
                    {verticalEnabled && (conversionStatus === "pending" || conversionStatus === "processing") && (
                      <div className="order-first flex flex-1 basis-full flex-col gap-1.5 min-w-0 sm:order-none sm:basis-0">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <div className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-white/20 border-t-purple-400 motion-safe:animate-spin" />
                            <span className="text-xs text-white/60">Converting to 9:16</span>
                          </div>
                          <span className="text-xs font-medium text-white/50 tabular-nums">{Math.round(conversionProgress)}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-purple-500 motion-safe:transition-[width] duration-500 ease-out"
                            style={{ width: `${conversionProgress}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {verticalEnabled && conversionStatus === "failed" && (
                      <div className="order-first flex flex-1 basis-full items-center gap-1.5 min-w-0 sm:order-none sm:basis-0">
                        <XIcon className="w-3.5 h-3.5 shrink-0 text-red-400" weight="bold" />
                        <span role="alert" className="min-w-0 flex-1 text-xs text-red-300">
                          {conversionError || "Conversion failed."} The original video will be posted unless you retry.
                        </span>
                        <button type="button" onClick={() => startConversion()} className="shrink-0 rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 transition-colors hover:bg-white/10">Retry</button>
                        <button type="button" onClick={postOriginalVideo} className="shrink-0 rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 transition-colors hover:bg-white/10">Use original</button>
                      </div>
                    )}

                    {/* Burn progress */}
                    {burnJobId && (burnStatus === "pending" || burnStatus === "transcribing" || burnStatus === "burning") && (
                      <div className="order-first flex flex-1 basis-full flex-col gap-1.5 min-w-0 sm:order-none sm:basis-0">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <div className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-white/20 border-t-purple-400 motion-safe:animate-spin" />
                            <span className="text-xs text-white/60">
                              {burnStatus === "transcribing" ? "Transcribing audio…" : burnStatus === "burning" ? "Burning overlays…" : "Starting burn…"}
                            </span>
                          </div>
                          <span className="text-xs font-medium text-white/50 tabular-nums">{Math.round(burnProgress)}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-purple-500 to-violet-500 motion-safe:transition-[width] duration-500 ease-out"
                            style={{ width: `${burnProgress}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {burnJobId && burnStatus === "failed" && (
                      <div className="order-first flex flex-1 basis-full items-center gap-1.5 min-w-0 sm:order-none sm:basis-0">
                        <XIcon className="w-3.5 h-3.5 shrink-0 text-red-400" weight="bold" />
                        <span role="alert" className="truncate text-xs text-red-300">{burnError || "Burn failed."}</span>
                      </div>
                    )}

                    {next?.kind === "settings" ? (
                      <a {...settingsLink(next.tab)} className={actionClass}>
                        {next.label}<span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (next?.kind === "focus") focusPostField(next.target);
                          else if (next?.kind === "billing") void openBillingPortal();
                          else if (!next) void handleSchedule(false);
                        }}
                        disabled={locked}
                        aria-controls={next?.kind === "focus" ? next.target : undefined}
                        title={blockReason ?? undefined}
                        className={actionClass}
                      >
                        {locked && !next && !scheduling && !verticalPending && !burnPending && (
                          <Lock className="h-4 w-4 shrink-0" weight="bold" />
                        )}
                        {scheduling ? "Submitting..." : next?.kind === "billing" && openingPortal ? "Opening..."
                          : next?.label ?? publishLabel}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          {widePreview ? (
            <aside className="sticky top-5 max-h-[calc(100dvh-2.5rem)] overflow-y-auto rounded-3xl">
              {postPreview}
            </aside>
          ) : previewOpen && (
            <Modal labelledBy="preview-heading" onClose={() => setPreviewOpen(false)} className="max-w-md rounded-3xl bg-neutral-950">
              <div className="sticky top-0 z-10 flex items-center justify-between rounded-t-3xl bg-neutral-950 px-4 py-2">
                <h2 id="preview-heading" className="font-semibold">Post preview</h2>
                <button type="button" onClick={() => setPreviewOpen(false)} className="min-h-11 rounded-full px-3 text-sm font-medium text-blue-300">Done</button>
              </div>
              {postPreview}
            </Modal>
          )}
          </div>
        )}
      </div>
    </div>

    {/* Import from URL modal */}
    {(showImportModal || cloudImport) && accessToken && (
      <ImportModal
        token={accessToken}
        cloudImport={cloudImport}
        onClose={() => { setShowImportModal(false); setCloudImport(null); }}
        onImported={async (uploadId, importedTitle, options) => {
          setShowImportModal(false);
          setCloudImport(null);
          clearFileAndPreview();
          setLastUploadId(uploadId);
          setSavedVideoName(importedTitle);
          if (!changingVideo.current) {
            setTitle(importedTitle);
            if (cloudImport) autoTitle.current = importedTitle;
          }
          changingVideo.current = false;
          setStep("details");
          // Fetch signed URL and bootstrap thumbnail + dimensions + duration so
          // the post-upload "Convert to 9:16" card and Enhance Video preview both
          // have the data they need.
          const { width, height } = await swapPreviewToUpload(uploadId, accessToken);
          // If the user opted into 9:16 conversion in the import modal, kick it off
          // automatically. Skip when we know the source is already portrait — but if
          // dims couldn't be read, honor the user's intent and convert anyway.
          if (options?.convertTo916) {
            const isLandscapeOrUnknown = width == null || height == null || width > height;
            if (isLandscapeOrUnknown) {
              setVerticalEnabled(true);
              setVerticalStyle(options.convertStyle);
              await startConversion(uploadId, options.convertStyle);
            }
          }
        }}
      />
    )}
    </>
  );
}

