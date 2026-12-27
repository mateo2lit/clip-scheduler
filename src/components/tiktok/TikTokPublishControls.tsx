"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { yourBrandLabel, type TikTokChoices, type TtAggregate } from "@/lib/tiktokChoices";

// TikTok's required posting controls (privacy with no default, comment/duet/stitch off until
// turned on, commercial content disclosure, consent lines) for the approval page. They follow the
// composer's (src/app/uploads/page.tsx), so both show the same UX. The host owns the
// state: it passes the choices and applies each patch from onChange. Renders the creator-info
// error banner and the card body; the host renders the card header (nickname) around it.
export type TikTokPublishControlsProps = {
  choices: TikTokChoices;
  onChange: (patch: Partial<TikTokChoices>) => void;
  aggregate: TtAggregate | null;
  creatorError: string | null;
  videoDuration: number | null;
  // Rendered between the content disclosure and the can_post warning.
  aiLabelSlot?: ReactNode;
  // Rendered at the end of the card body, after the processing notice (the composer's More options and caption override).
  children?: ReactNode;
};

export function TikTokPublishControls({ choices, onChange, aggregate, creatorError, videoDuration, aiLabelSlot, children }: TikTokPublishControlsProps) {
  const [disclosureHover, setDisclosureHover] = useState(false);

  return (
    <>
      {creatorError && (
        <div role="alert" className="mx-5 mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {creatorError}
        </div>
      )}

      <div className="p-5 space-y-5">
        {/* ── Point 1: Who can watch this video ── */}
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-2">
          <p className="text-xs font-semibold text-white/50 uppercase tracking-wider">Who can watch this video</p>
          <select aria-label="Who can watch this video on TikTok"
            value={choices.privacyLevel}
            onChange={(e) => onChange({ privacyLevel: e.target.value })}
            className={`w-full rounded-lg border px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40 ${!choices.privacyLevel ? "border-amber-500/30 bg-amber-500/5" : "border-white/10 bg-white/5"}`}
          >
            <option value="" className="bg-neutral-900">Select who can watch...</option>
            {aggregate ? (
              aggregate.privacyOptions.map((opt) => (
                <option
                  key={opt}
                  value={opt}
                  disabled={choices.brandContent && opt === "SELF_ONLY"}
                  title={choices.brandContent && opt === "SELF_ONLY" ? "Branded content visibility cannot be set to private" : undefined}
                  className="bg-neutral-900 disabled:text-white/30"
                >
                  {opt === "SELF_ONLY"
                    ? `Private${choices.brandContent ? " — unavailable for branded content" : ""}`
                    : opt === "MUTUAL_FOLLOW_FRIENDS" ? "Friends"
                    : opt === "FOLLOWER_OF_CREATOR" ? "Followers"
                    : opt === "PUBLIC_TO_EVERYONE" ? "Everyone"
                    : opt}
                </option>
              ))
            ) : (
              <>
                <option value="PUBLIC_TO_EVERYONE" className="bg-neutral-900">Everyone</option>
                <option value="MUTUAL_FOLLOW_FRIENDS" className="bg-neutral-900">Friends</option>
                <option value="FOLLOWER_OF_CREATOR" className="bg-neutral-900">Followers</option>
                <option value="SELF_ONLY" disabled={choices.brandContent} className="bg-neutral-900">
                  {`Private${choices.brandContent ? " — unavailable for branded content" : ""}`}
                </option>
              </>
            )}
          </select>
          {aggregate && aggregate.canPost && aggregate.privacyOptions.length === 0 && (
            <p className="text-xs text-red-400/80">Your selected TikTok accounts ({aggregate.nicknames.join(", ")}) don&apos;t share any privacy options. Uncheck one and post separately.</p>
          )}
          {!choices.privacyLevel && (!aggregate || aggregate.privacyOptions.length > 0) && <p className="text-xs text-amber-400/70">Required: select who can watch this video</p>}
          {choices.brandContent && <p className="text-xs text-amber-400/70">Branded content cannot be set to &quot;Private&quot;</p>}
          {aggregate && aggregate.ids.length > 1 && aggregate.privacyOptions.length > 0 && (
            <p className="text-xs text-white/60">Shown options are supported by all selected accounts ({aggregate.nicknames.join(", ")}).</p>
          )}
        </div>

        {/* ── Points 2–4: Interaction settings ── */}
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <p className="text-xs font-semibold text-white/50 uppercase tracking-wider">Interaction settings</p>

          {/* Point 2: Allow Comments */}
          <div className={`flex items-center justify-between ${aggregate?.allCommentDisabled ? "opacity-40" : ""}`}>
            <div>
              <p className="text-sm text-white/80">Allow comments</p>
              {aggregate?.allCommentDisabled && <p className="text-xs text-white/60">Disabled on your TikTok account</p>}
              {aggregate && !aggregate.allCommentDisabled && aggregate.anyCommentDisabled && (
                <p className="text-xs text-white/60">Disabled at account level for: {aggregate.commentDisabledAccounts.join(", ")} — they&apos;ll post with comments off regardless.</p>
              )}
            </div>
            <button
              type="button"
              role="switch" aria-checked={choices.allowComments} aria-label="Allow comments"
              disabled={!!aggregate?.allCommentDisabled}
              onClick={() => onChange({ allowComments: !choices.allowComments })}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${choices.allowComments ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${choices.allowComments ? "translate-x-5" : "translate-x-0"}`} />
            </button>
          </div>

          {/* Point 3: Allow Duet */}
          <div className={aggregate?.allDuetDisabled ? "opacity-40" : ""}>
            <div className="flex items-center justify-between">
              <p className="text-sm text-white/80">Allow Duet</p>
              <button
                type="button"
                role="switch" aria-checked={choices.allowDuet} aria-label="Allow Duet"
              disabled={!!aggregate?.allDuetDisabled}
                onClick={() => onChange({ allowDuet: !choices.allowDuet })}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${choices.allowDuet ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
              >
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${choices.allowDuet ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>
            {aggregate?.allDuetDisabled && <p className="text-xs text-white/60 mt-1">Disabled on your TikTok account</p>}
            {aggregate && !aggregate.allDuetDisabled && aggregate.anyDuetDisabled && (
              <p className="text-xs text-white/60 mt-1">Disabled at account level for: {aggregate.duetDisabledAccounts.join(", ")} — they&apos;ll post with duet off regardless.</p>
            )}
            {choices.allowDuet && choices.privacyLevel === "SELF_ONLY" && (
              <p className="text-xs text-amber-400/70 mt-1">Duet is not available for private posts — this setting will apply when posting publicly.</p>
            )}
          </div>

          {/* Point 4: Allow Stitch */}
          <div className={aggregate?.allStitchDisabled ? "opacity-40" : ""}>
            <div className="flex items-center justify-between">
              <p className="text-sm text-white/80">Allow Stitch</p>
              <button
                type="button"
                role="switch" aria-checked={choices.allowStitch} aria-label="Allow Stitch"
              disabled={!!aggregate?.allStitchDisabled}
                onClick={() => onChange({ allowStitch: !choices.allowStitch })}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${choices.allowStitch ? "bg-blue-500" : "bg-white/10"} disabled:cursor-not-allowed`}
              >
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${choices.allowStitch ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>
            {aggregate?.allStitchDisabled && <p className="text-xs text-white/60 mt-1">Disabled on your TikTok account</p>}
            {aggregate && !aggregate.allStitchDisabled && aggregate.anyStitchDisabled && (
              <p className="text-xs text-white/60 mt-1">Disabled at account level for: {aggregate.stitchDisabledAccounts.join(", ")} — they&apos;ll post with stitch off regardless.</p>
            )}
            {choices.allowStitch && choices.privacyLevel === "SELF_ONLY" && (
              <p className="text-xs text-amber-400/70 mt-1">Stitch is not available for private posts — this setting will apply when posting publicly.</p>
            )}
          </div>
        </div>

        {/* ── Point 5: Content disclosure ── */}
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <p className="text-xs font-semibold text-white/50 uppercase tracking-wider">Content disclosure</p>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-white/80">Disclose video content</p>
              <p className="text-xs text-white/60 mt-0.5">Turn on if this video promotes a brand, product, or service</p>
            </div>
            <button
              type="button"
              role="switch" aria-checked={choices.commercialToggle} aria-label="Disclose video content"
              onClick={() => {
                const next = !choices.commercialToggle;
                if (!next) onChange({ commercialToggle: false, brandOrganic: false, brandContent: false });
                else onChange({ commercialToggle: true });
              }}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${choices.commercialToggle ? "bg-blue-500" : "bg-white/10"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${choices.commercialToggle ? "translate-x-5" : "translate-x-0"}`} />
            </button>
          </div>

          {choices.commercialToggle && (
            <div
              className="relative space-y-2"
              onMouseEnter={() => setDisclosureHover(true)}
              onMouseLeave={() => setDisclosureHover(false)}
            >
              {/* Hover tooltip — shown when toggle is on but neither box is checked */}
              {disclosureHover && !choices.brandOrganic && !choices.brandContent && (
                <div className="absolute -top-10 left-1/2 -translate-x-1/2 z-50 whitespace-nowrap rounded-lg border border-white/15 bg-neutral-900 px-3 py-1.5 text-xs text-white shadow-xl">
                  You need to indicate if your content promotes yourself, a third party, or both.
                  <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-900" />
                </div>
              )}
              <label className={`flex items-start gap-3 cursor-pointer rounded-xl border p-3 transition-colors ${choices.brandOrganic ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/[0.02]"}`}>
                <input
                  type="checkbox"
                  checked={choices.brandOrganic}
                  onChange={(e) => onChange({ brandOrganic: e.target.checked })}
                  className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-blue-400 shrink-0"
                />
                <div>
                  <p className={`text-sm font-medium ${choices.brandOrganic ? "text-white" : "text-white/80"}`}>Your Brand</p>
                  <p className="text-xs text-white/60">You are promoting yourself or your own business</p>
                  <p className="text-xs text-blue-400/70 mt-0.5">Your video will be labeled as &quot;{yourBrandLabel(choices.brandContent)}&quot;</p>
                </div>
              </label>
              <label className={`flex items-start gap-3 cursor-pointer rounded-xl border p-3 transition-colors ${choices.brandContent ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/[0.02]"}`}>
                <input
                  type="checkbox"
                  checked={choices.brandContent}
                  onChange={(e) => onChange({ brandContent: e.target.checked })}
                  className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-blue-400 shrink-0"
                />
                <div>
                  <p className={`text-sm font-medium ${choices.brandContent ? "text-white" : "text-white/80"}`}>Branded Content</p>
                  <p className="text-xs text-white/60">You are promoting another brand or a third party (paid partnership)</p>
                  <p className="text-xs text-blue-400/70 mt-0.5">Your video will be labeled as &quot;Paid partnership&quot;</p>
                </div>
              </label>
              {!choices.brandOrganic && !choices.brandContent && (
                <p className="text-xs text-amber-400/70 px-1">Select at least one option above to continue</p>
              )}
            </div>
          )}
        </div>

        {/* AI-generated content disclosure: the host renders it (the composer's switch is shared with the post details) */}
        {aiLabelSlot}

        {/* can_post warning */}
        {aggregate && !aggregate.canPost && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
            <p className="text-sm text-amber-300">
              {aggregate.cannotPostReasons.join(" • ")}
              {aggregate.cannotPostReasons.length < aggregate.ids.length && ". Uncheck those accounts to post to the others."}
            </p>
          </div>
        )}

        {/* Duration warning */}
        {aggregate && aggregate.maxDuration > 0 && videoDuration !== null && videoDuration > aggregate.maxDuration && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3">
            <p className="text-sm text-red-300">
              Video is {Math.round(videoDuration)}s — exceeds the maximum of {aggregate.maxDuration}s
              {aggregate.ids.length > 1 ? " across your selected TikTok accounts." : " for your TikTok account."}
            </p>
          </div>
        )}

        {/* Consent checkboxes — required before scheduling */}
        <div className="space-y-3">
          {/* Checkbox 1: TikTok's required Music Usage Confirmation (exact wording) */}
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={choices.consentChecked}
              onChange={(e) => onChange({ consentChecked: e.target.checked })}
              className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-white shrink-0"
            />
            <span className="text-sm text-white/75">
              {choices.brandContent ? (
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
              type="checkbox"
              checked={choices.contentRightsChecked}
              onChange={(e) => onChange({ contentRightsChecked: e.target.checked })}
              className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/5 accent-white shrink-0"
            />
            <span className="text-sm text-white/75">
              I confirm I am the creator or authorized rights holder of this content and consent to it being published on TikTok on my behalf.
            </span>
          </label>
        </div>

        {/* Processing notice */}
        <p className="text-xs text-white/60 pt-1">
          Content may take a few minutes to appear on your TikTok profile after publishing.
        </p>

        {children}
      </div>
    </>
  );
}
