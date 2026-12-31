"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { ArrowDown, ArrowUp, Camera, Plus, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";

type BioLink = {
  /** Set for links that are already saved, so saving again keeps their click count. */
  id?: string;
  clicks?: number;
  title: string;
  url: string;
  icon: string;
};

export default function LinkInBioSettingsPage() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Form state
  const [slug, setSlug] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [theme, setTheme] = useState("dark");
  const [accentColor, setAccentColor] = useState("#8b5cf6");
  const [showRecentPosts, setShowRecentPosts] = useState(true);
  const [links, setLinks] = useState<BioLink[]>([]);
  const [existingSlug, setExistingSlug] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    async function boot() {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) {
        window.location.href = "/login";
        return;
      }
      setAuthToken(auth.session.access_token);

      // Load existing bio page
      const json = await fetch("/api/bio", {
        headers: { Authorization: `Bearer ${auth.session.access_token}` },
      })
        .then((res) => res.json())
        .catch(() => null);

      // Don't open an empty form over a page that exists: saving it would replace the real one.
      if (!json?.ok) setLoadError(true);
      if (json?.ok && json.page) {
        setSlug(json.page.slug);
        setDisplayName(json.page.display_name);
        setBio(json.page.bio || "");
        setAvatarUrl(json.page.avatar_url || null);
        setTheme(json.page.theme);
        setAccentColor(json.page.accent_color);
        setShowRecentPosts(json.page.show_recent_posts);
        setExistingSlug(json.page.slug);
        setLinks(
          (json.links || []).map((l: any) => ({
            id: l.id,
            clicks: l.clicks ?? 0,
            title: l.title,
            url: l.url,
            icon: l.icon || "",
          }))
        );
      }

      setLoading(false);
    }
    boot();
  }, []);

  async function handleSave() {
    if (!authToken || !slug) return;
    setSaving(true);
    setSaved(false);

    try {
      const res = await fetch("/api/bio", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          slug,
          display_name: displayName,
          bio,
          avatar_url: avatarUrl,
          theme,
          accent_color: accentColor,
          show_recent_posts: showRecentPosts,
          links: links
            .filter((l) => l.title && l.url)
            .map(({ id, title, url, icon }) => ({ id, title, url, icon })),
        }),
      });

      const json = await res.json();
      if (!json.ok) {
        alert(json.error || "Failed to save");
      } else {
        setExistingSlug(slug);
        setSaved(true);
        setTimeout(() => setSaved(false), 3000);
      }
    } catch {
      alert("Failed to save bio page");
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !authToken) return;
    setUploadingAvatar(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/bio/avatar", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: form,
      });
      const json = await res.json();
      if (json.ok) {
        setAvatarUrl(json.url);
      } else {
        alert(json.error || "Failed to upload photo");
      }
    } catch {
      alert("Failed to upload photo");
    } finally {
      setUploadingAvatar(false);
      e.target.value = "";
    }
  }

  function addLink() {
    setLinks([...links, { title: "", url: "", icon: "" }]);
  }

  function removeLink(idx: number) {
    setLinks(links.filter((_, i) => i !== idx));
  }

  function moveLink(idx: number, by: -1 | 1) {
    const next = [...links];
    const [moved] = next.splice(idx, 1);
    next.splice(idx + by, 0, moved);
    setLinks(next);
  }

  function updateLink(idx: number, field: keyof BioLink, value: string) {
    setLinks(links.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-white/20 border-t-white/60 rounded-full animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#050505] flex flex-col items-center justify-center gap-4 text-white">
        <p className="text-sm text-white/60">Your bio page couldn&apos;t be loaded. Nothing was changed.</p>
        <button
          onClick={() => window.location.reload()}
          className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/80 hover:bg-white/10 transition-colors"
        >
          Try again
        </button>
      </div>
    );
  }

  const siteUrl = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-x-clip">
      <AppNav />

      <div className="relative z-10 mx-auto max-w-5xl px-4 pt-6 pb-16 sm:px-6 sm:pt-8">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Link in Bio</h1>
          <a href="#bio-preview" className="flex min-h-11 items-center rounded-full border border-white/10 bg-white/5 px-4 text-sm font-medium lg:hidden">Preview</a>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr] lg:gap-7">
          {/* Settings */}
          <div id="bio-editor" className="scroll-mt-4 space-y-4">
            {/* URL */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
              <label htmlFor="bio-slug" className="block text-sm font-medium text-white/80 mb-2">Your Bio URL</label>
              <div className="flex items-center gap-0 rounded-xl border border-white/10 bg-white/5 overflow-hidden">
                <span className="px-3 text-sm text-white/60 shrink-0">{siteUrl}/bio/</span>
                <input
                  id="bio-slug"
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))}
                  placeholder="username"
                  className="min-w-0 flex-1 bg-transparent px-1 py-2.5 text-sm text-white outline-none"
                />
              </div>
              {existingSlug && slug && slug !== existingSlug && (
                <p className="mt-2 text-xs text-amber-300/80">
                  When you save, /bio/{existingSlug} stops working. Update the link everywhere you shared it.
                </p>
              )}
            </div>

            {/* Profile */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 space-y-4">
              {/* Avatar */}
              <div className="flex items-center gap-4">
                <label className="relative cursor-pointer group shrink-0">
                  <input
                    type="file"
                    aria-label="Upload a profile photo"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="sr-only"
                    onChange={handleAvatarUpload}
                    disabled={uploadingAvatar}
                  />
                  <div
                    className="w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold relative overflow-hidden"
                    style={{ background: accentColor + "30", color: accentColor }}
                  >
                    {uploadingAvatar ? (
                      <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-60" />
                    ) : avatarUrl ? (
                      <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      displayName?.[0]?.toUpperCase() || "?"
                    )}
                    <div className="absolute inset-0 bg-black/50 opacity-60 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-full">
                      <Camera className="w-5 h-5 text-white" weight="bold" />
                    </div>
                  </div>
                </label>
                <div>
                  <p className="text-sm font-medium text-white/80">Profile Photo</p>
                  <p className="text-xs text-white/60 mt-0.5">JPG, PNG, WebP · max 5 MB</p>
                  {avatarUrl && (
                    <button
                      onClick={() => setAvatarUrl(null)}
                      className="text-xs text-red-400 hover:text-red-300 mt-1 transition-colors"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div className="border-t border-white/[0.06]" />
              <div>
                <label htmlFor="bio-name" className="block text-sm font-medium text-white/80 mb-1.5">Display Name</label>
                <input
                  id="bio-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name or brand"
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/50 outline-none focus:border-blue-300/40"
                />
              </div>
              <div>
                <label htmlFor="bio-text" className="block text-sm font-medium text-white/80 mb-1.5">Bio</label>
                <textarea
                  id="bio-text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="A short description..."
                  rows={2}
                  className="w-full resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-white/50 outline-none focus:border-blue-300/40"
                />
              </div>
            </div>

            {/* Theme */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
              <p className="text-xs text-white/60 mb-3">Theme</p>
              <div className="flex gap-3">
                <button
                  onClick={() => setTheme("dark")}
                  aria-pressed={theme === "dark"}
                  className={`flex-1 rounded-xl py-3 text-sm font-medium transition-all border ${
                    theme === "dark"
                      ? "bg-white/10 text-white border-white/20"
                      : "bg-white/[0.02] text-white/60 border-white/[0.06] hover:border-white/10"
                  }`}
                >
                  Dark
                </button>
                <button
                  onClick={() => setTheme("light")}
                  aria-pressed={theme === "light"}
                  className={`flex-1 rounded-xl py-3 text-sm font-medium transition-all border ${
                    theme === "light"
                      ? "bg-white/10 text-white border-white/20"
                      : "bg-white/[0.02] text-white/60 border-white/[0.06] hover:border-white/10"
                  }`}
                >
                  Light
                </button>
              </div>
              <div className="mt-4">
                <label htmlFor="bio-accent" className="block text-sm font-medium text-white/80 mb-1.5">Accent Color</label>
                <div className="flex items-center gap-3">
                  <input
                    id="bio-accent"
                    type="color"
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="w-10 h-10 rounded-lg border border-white/10 cursor-pointer bg-transparent"
                  />
                  <div className="flex gap-2">
                    {[["#8b5cf6", "Purple"], ["#3b82f6", "Blue"], ["#ec4899", "Pink"], ["#10b981", "Green"], ["#f59e0b", "Amber"], ["#ef4444", "Red"]].map(([c, name]) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={name}
                        aria-pressed={accentColor === c}
                        onClick={() => setAccentColor(c)}
                        className={`w-7 h-7 rounded-full transition-transform ${
                          accentColor === c ? "scale-110 ring-2 ring-white/30" : "hover:scale-105"
                        }`}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Options */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRecentPosts}
                  onChange={(e) => setShowRecentPosts(e.target.checked)}
                  className="w-4 h-4 rounded accent-purple-500"
                />
                <span className="text-sm text-white/70">Show recent posted content</span>
              </label>
            </div>

            {/* Links */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
              <div className="flex items-center justify-between mb-4">
                <label className="text-xs text-white/60">Custom Links</label>
                <button
                  onClick={addLink}
                  className="flex items-center gap-1 text-xs text-blue-300 hover:text-blue-200 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" weight="bold" />
                  Add Link
                </button>
              </div>
              <div className="space-y-3">
                {links.map((link, idx) => (
                  <div key={idx} className="flex gap-2 items-start">
                    <div className="flex-1 space-y-1.5">
                      <input
                        type="text"
                        value={link.title}
                        onChange={(e) => updateLink(idx, "title", e.target.value)}
                        placeholder="Link title"
                        aria-label={`Link ${idx + 1} title`}
                        className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder-white/50 outline-none focus:border-blue-300/40"
                      />
                      <input
                        type="url"
                        value={link.url}
                        onChange={(e) => updateLink(idx, "url", e.target.value)}
                        placeholder="https://..."
                        aria-label={`Link ${idx + 1} address`}
                        className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder-white/50 outline-none focus:border-blue-300/40"
                      />
                      {link.id && (
                        <p className="text-[11px] text-white/60 tabular-nums">
                          {link.clicks ?? 0} {link.clicks === 1 ? "click" : "clicks"}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col">
                      <button
                        onClick={() => removeLink(idx)}
                        aria-label={`Remove link ${link.title || idx + 1}`}
                        className="p-1.5 rounded-lg text-white/60 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      >
                        <XIcon className="w-4 h-4" weight="bold" />
                      </button>
                      <button
                        onClick={() => moveLink(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Move link ${link.title || idx + 1} up`}
                        className="p-1.5 rounded-lg text-white/60 hover:text-white/90 hover:bg-white/5 transition-colors disabled:opacity-30"
                      >
                        <ArrowUp className="w-4 h-4" weight="bold" />
                      </button>
                      <button
                        onClick={() => moveLink(idx, 1)}
                        disabled={idx === links.length - 1}
                        aria-label={`Move link ${link.title || idx + 1} down`}
                        className="p-1.5 rounded-lg text-white/60 hover:text-white/90 hover:bg-white/5 transition-colors disabled:opacity-30"
                      >
                        <ArrowDown className="w-4 h-4" weight="bold" />
                      </button>
                    </div>
                  </div>
                ))}
                {links.length === 0 && (
                  <p className="text-xs text-white/60">No links yet. Click "Add Link" to add your first link.</p>
                )}
              </div>
            </div>

            {/* Save */}
            <p role="status" className="sr-only">{saved ? "Bio page saved" : ""}</p>
            <button
              onClick={handleSave}
              disabled={saving || !slug}
              className="min-h-12 w-full rounded-full bg-white py-3 text-sm font-semibold text-black hover:bg-white/90 disabled:opacity-60"
            >
              {saving ? "Saving..." : saved ? "Saved!" : existingSlug ? "Update Bio Page" : "Create Bio Page"}
            </button>
          </div>

          {/* Preview */}
          <div id="bio-preview" className="scroll-mt-4 lg:sticky lg:top-8 lg:self-start">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Preview</h2>
              <a className="flex min-h-11 items-center px-2 text-sm text-blue-300 lg:hidden" href="#bio-editor">Back to editor</a>
            </div>
            <div className="rounded-2xl border border-white/10 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/10 bg-white/[0.02]">
                <div className="flex items-center gap-2">
                  <span className="flex-1 break-all text-center text-xs text-white/70">
                    {siteUrl}/bio/{slug || "username"}
                  </span>
                </div>
              </div>
              <div
                className={`p-8 min-h-[400px] ${theme === "dark" ? "bg-[#050505]" : "bg-gray-50"}`}
              >
                <div className="text-center mb-6">
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={displayName}
                      className="w-14 h-14 rounded-full mx-auto mb-3 object-cover"
                    />
                  ) : (
                    <div
                      className="w-14 h-14 rounded-full mx-auto mb-3 flex items-center justify-center text-lg font-bold"
                      style={{ background: accentColor + "30", color: accentColor }}
                    >
                      {displayName?.[0]?.toUpperCase() || "?"}
                    </div>
                  )}
                  <p
                    className={`font-bold text-sm ${theme === "dark" ? "text-white" : "text-gray-900"}`}
                  >
                    {displayName || "Your Name"}
                  </p>
                  {bio && (
                    <p
                      className={`text-xs mt-1 ${theme === "dark" ? "text-white/60" : "text-gray-500"}`}
                    >
                      {bio}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  {links.filter((l) => l.title).map((link, i) => (
                    <div
                      key={i}
                      className={`rounded-xl border px-4 py-2.5 text-center text-xs font-medium ${
                        theme === "dark"
                          ? "border-white/10 bg-white/[0.04] text-white/80"
                          : "border-gray-200 bg-white text-gray-700"
                      }`}
                      style={{ borderColor: accentColor + "30" }}
                    >
                      {link.title}
                    </div>
                  ))}
                </div>

                {showRecentPosts && (
                  <div className="mt-6">
                    <p className={`text-[10px] uppercase tracking-wider font-semibold mb-2 ${theme === "dark" ? "text-white/60" : "text-gray-600"}`}>
                      Recent Content
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[1, 2, 3, 4].map((i) => (
                        <div
                          key={i}
                          className={`aspect-square rounded-lg ${theme === "dark" ? "bg-white/[0.04]" : "bg-gray-100"}`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
