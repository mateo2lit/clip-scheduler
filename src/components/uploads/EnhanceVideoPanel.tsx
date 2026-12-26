// src/components/uploads/EnhanceVideoPanel.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import {
  OverlayConfig, OverlayLayer, TitleLayer, TextLayer, ImageLayer,
  DEFAULT_TITLE_LAYER, DEFAULT_TEXT_LAYER, DEFAULT_IMAGE_LAYER,
} from "@/types/overlayBurn";
import { DEFAULT_SUBTITLE_STYLE } from "@/app/ai-clips/types";
import {
  PencilSimple, CaretDown, CaretRight, TextT, TextAlignLeft, Image as ImageIcon,
  Check, X as XIcon,
} from "@phosphor-icons/react/dist/ssr";
import { SubtitleStylePicker } from "@/components/ai-clips/SubtitleStylePicker";
import { VideoOverlayPreview } from "@/components/uploads/VideoOverlayPreview";

const FONTS = ["Montserrat", "Oswald", "Anton", "Bebas Neue", "Poppins", "Rubik", "Arial"];

interface BrandAsset {
  id: string;
  name: string;
  file_path: string;
  signedUrl: string | null;
}

type ExternalBurnStatus = "idle" | "pending" | "transcribing" | "burning" | "done" | "failed";

interface EnhancePanelProps {
  /** The video overlays are added to: the 9:16 conversion when there is one, otherwise the upload. */
  uploadId: string | null;
  /** Identifies the user's video. Overlay settings reset when it changes, not when it is converted. */
  videoKey: string | null;
  /** The source is already portrait, so there is nothing to reframe. */
  sourceIsVertical?: boolean;
  /** A 9:16 conversion is running; overlays have to wait for its result. */
  converting?: boolean;
  teamId: string;
  videoWidth: number | null;
  videoHeight: number | null;
  thumbnailUrl?: string | null;
  onBurnStart: (jobId: string, sourceUploadId: string, videoKey: string | null) => void;
  /** Passed down from parent so panel can reflect job progress/failure */
  burnStatus?: ExternalBurnStatus;
  burnError?: string | null;
}

const DEFAULT_CONFIG: OverlayConfig = {
  captions: { enabled: false, style: { ...DEFAULT_SUBTITLE_STYLE } },
  layers: [],
  mode: "landscape",
};

// ── Toggle ────────────────────────────────────────────────────────────────────

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
        checked ? "bg-blue-500" : "bg-white/15"
      }`}
    >
      <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ${checked ? "translate-x-4" : "translate-x-0"}`} />
    </button>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function EnhanceVideoPanel({
  uploadId,
  videoKey,
  sourceIsVertical = false,
  converting = false,
  teamId,
  videoWidth,
  videoHeight,
  thumbnailUrl,
  onBurnStart,
  burnStatus = "idle",
  burnError,
}: EnhancePanelProps) {
  const [open, setOpen] = useState(false);
  const [chosenConfig, setConfig] = useState<OverlayConfig>(DEFAULT_CONFIG);
  // "landscape" keeps the source's own shape, which is what a portrait source needs.
  const config: OverlayConfig = sourceIsVertical ? { ...chosenConfig, mode: "landscape" } : chosenConfig;
  const [brandAssets, setBrandAssets] = useState<BrandAsset[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const addImageRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setConfig(DEFAULT_CONFIG);
    setSubmitError(null);
  }, [videoKey]);

  useEffect(() => {
    if (!open) return;
    loadBrandAssets();
  }, [open]);

  async function loadBrandAssets() {
    setLoadingAssets(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      const res = await fetch("/api/brand-assets", { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json();
      if (json.ok) setBrandAssets(json.assets);
    } catch {}
    finally { setLoadingAssets(false); }
  }

  function updateCaptions(partial: Partial<OverlayConfig["captions"]>) {
    setConfig((c) => ({ ...c, captions: { ...c.captions, ...partial } }));
  }

  function addLayer(layer: OverlayLayer) {
    setConfig((c) => ({ ...c, layers: [...c.layers, layer] }));
  }

  function removeLayer(index: number) {
    setConfig((c) => ({ ...c, layers: c.layers.filter((_, i) => i !== index) }));
  }

  function updateLayer(index: number, partial: Partial<OverlayLayer>) {
    setConfig((c) => ({
      ...c,
      layers: c.layers.map((l, i) => i === index ? { ...l, ...partial } as OverlayLayer : l),
    }));
  }

  async function handleImageUpload(file: File, layerIndex: number | null, saveToAccount: boolean) {
    setUploadingImage(true);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "png";
      const path = `${teamId}/brand/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("clips").upload(path, file, { contentType: file.type });
      if (error) throw error;
      const { data: signed } = await supabase.storage.from("clips").createSignedUrl(path, 3600);
      const publicUrl = signed?.signedUrl ?? null;
      if (saveToAccount) {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (token) {
          await fetch("/api/brand-assets", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ name: file.name, filePath: path, fileSize: file.size }),
          });
          await loadBrandAssets();
        }
      }
      if (layerIndex !== null) {
        updateLayer(layerIndex, { filePath: path, publicUrl: publicUrl ?? undefined } as Partial<ImageLayer>);
      } else {
        addLayer({ ...DEFAULT_IMAGE_LAYER, filePath: path, publicUrl: publicUrl ?? undefined });
      }
    } catch (e: any) {
      alert("Image upload failed: " + (e?.message || "Unknown error"));
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleBurn() {
    if (!uploadId || converting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Not logged in");
      const res = await fetch("/api/overlay-burn", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ sourceUploadId: uploadId, overlayConfig: config }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Failed to start burn");
      onBurnStart(json.jobId, uploadId, videoKey);
    } catch (e: any) {
      setSubmitError(e?.message || "Unknown error");
    } finally {
      setSubmitting(false);
    }
  }

  const hasContent =
    config.captions.enabled ||
    config.layers.some((l) =>
      l.type !== "image" ? !!(l as TextLayer | TitleLayer).text.trim() : !!(l as ImageLayer).filePath
    );

  const isRunning = burnStatus === "pending" || burnStatus === "transcribing" || burnStatus === "burning";

  // Landscape preview fits 260px column at height 140; portrait at height 260
  // The 9:16 conversion is 1080x1920, while videoWidth and videoHeight are the uploaded file's.
  const converted = sourceIsVertical && !(videoWidth && videoHeight && videoHeight > videoWidth);
  const previewHeight = config.mode === "landscape" && !sourceIsVertical ? 140 : 260;

  return (
    <div className="rounded-2xl border border-white/10 overflow-hidden">
      {/* Header */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex items-center gap-2">
          <PencilSimple className="w-4 h-4 text-white/70" weight="bold" />
          <span className="text-sm font-medium text-white/80">Enhance Video</span>
          {hasContent && <span className="rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/70">Active</span>}
          {isRunning && <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">Processing…</span>}
          {burnStatus === "done" && <span className="rounded-full bg-green-500/15 px-2 py-0.5 text-[10px] text-green-300">Done</span>}
          {burnStatus === "failed" && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] text-red-300">Failed</span>}
        </div>
        <CaretDown className={`w-4 h-4 text-white/40 transition-transform ${open ? "rotate-180" : ""}`} weight="bold" />
      </button>

      {open && (
        <div className="border-t border-white/10 flex flex-col">

          {/* Mode selector — full width */}
          {!sourceIsVertical && (
          <div className="flex gap-1.5 px-4 pt-3 pb-2.5">
            {(["landscape", "portrait_blur", "portrait_crop"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={config.mode === m}
                onClick={() => setConfig((c) => ({ ...c, mode: m }))}
                className={`rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                  config.mode === m
                    ? "border-white/30 bg-white/10 text-white"
                    : "border-transparent bg-white/[0.03] text-white/60 hover:bg-white/[0.06] hover:text-white/90"
                }`}
              >
                {m === "landscape" ? "Original" : m === "portrait_blur" ? "9:16 Blur" : "9:16 Crop"}
              </button>
            ))}
          </div>
          )}

          {/* Two-column body: controls left, preview right (stacked, preview first, on phones) */}
          <div className="flex flex-col-reverse border-t border-white/[0.06] sm:flex-row">

            {/* Left: scrollable controls */}
            <div className="flex-1 min-w-0 px-4 py-3 space-y-3 sm:max-h-[480px] sm:overflow-y-auto">

              {/* Captions */}
              <CaptionsSection
                enabled={config.captions.enabled}
                style={config.captions.style}
                onToggle={(v) => updateCaptions({ enabled: v })}
                onStyleChange={(s) => updateCaptions({ style: s })}
              />

              {/* Layer cards */}
              {config.layers.map((layer, i) => (
                <LayerCard
                  key={i}
                  layer={layer}
                  brandAssets={brandAssets}
                  onUpdate={(p) => updateLayer(i, p)}
                  onRemove={() => removeLayer(i)}
                  onImageUpload={(file, save) => handleImageUpload(file, i, save)}
                />
              ))}

              {/* Add layer toolbar */}
              <div className="flex flex-wrap gap-2 pt-1">
                <AddButton
                  icon={<TextT className="w-3.5 h-3.5" weight="bold" />}
                  label="Title"
                  onClick={() => addLayer({ ...DEFAULT_TITLE_LAYER })}
                />
                <AddButton
                  icon={<TextAlignLeft className="w-3.5 h-3.5" weight="bold" />}
                  label="Text"
                  onClick={() => addLayer({ ...DEFAULT_TEXT_LAYER })}
                />
                <AddButton
                  icon={<ImageIcon className="w-3.5 h-3.5" weight="duotone" />}
                  label={uploadingImage ? "Uploading…" : "Image"}
                  onClick={() => addImageRef.current?.click()}
                  disabled={uploadingImage}
                />
                <input ref={addImageRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImageUpload(f, null, false); e.target.value = ""; }} />
              </div>

              {/* Brand assets */}
              {brandAssets.length > 0 && (
                <div>
                  <p className="text-[10px] text-white/60 uppercase tracking-wider mb-2">Saved images</p>
                  <div className="flex flex-wrap gap-2">
                    {brandAssets.map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => addLayer({ ...DEFAULT_IMAGE_LAYER, assetId: asset.id, filePath: asset.file_path, publicUrl: asset.signedUrl ?? undefined })}
                        title={asset.name}
                        className="rounded-lg border border-white/10 bg-white/5 p-1 hover:bg-white/10 transition-colors"
                      >
                        {asset.signedUrl
                          ? <img src={asset.signedUrl} alt={asset.name} className="w-8 h-8 object-contain rounded" />
                          : <span className="text-xs text-white/60 px-1">{asset.name}</span>
                        }
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {loadingAssets && <p className="text-xs text-white/60">Loading saved images…</p>}

            </div>

            {/* Right: preview — fixed width, not scrollable */}
            <div className="flex w-full flex-shrink-0 items-start justify-center border-b border-white/[0.06] px-3 py-3 sm:w-[270px] sm:border-b-0 sm:border-l">
              <VideoOverlayPreview
                config={config}
                thumbnailUrl={thumbnailUrl}
                videoWidth={converted ? 1080 : videoWidth}
                videoHeight={converted ? 1920 : videoHeight}
                previewHeight={previewHeight}
                onLayerUpdate={(idx, updates) => updateLayer(idx, updates)}
              />
            </div>

          </div>

          {/* Burn CTA — full width, pinned at bottom */}
          <div className="border-t border-white/[0.06] px-4 pb-4 pt-3 space-y-2">

            {/* In-panel burn status */}
            {isRunning && (
              <div className="flex items-center gap-2 rounded-lg bg-blue-500/10 border border-blue-500/20 px-3 py-2">
                <div className="h-3 w-3 flex-shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-blue-400" />
                <span className="text-xs text-blue-300">
                  {burnStatus === "transcribing" ? "Transcribing audio…" : burnStatus === "burning" ? "Burning overlays…" : "Starting burn…"}
                </span>
              </div>
            )}
            {burnStatus === "done" && (
              <div role="status" className="flex items-center gap-2 rounded-lg bg-green-500/10 border border-green-500/20 px-3 py-2">
                <Check className="w-3.5 h-3.5 flex-shrink-0 text-green-400" weight="bold" />
                <span className="text-xs text-green-300">Burn complete — schedule the enhanced video below</span>
              </div>
            )}
            {burnStatus === "failed" && (
              <div role="alert" className="flex items-center gap-2 rounded-lg bg-red-500/10 border border-red-500/20 px-3 py-2">
                <XIcon className="w-3.5 h-3.5 flex-shrink-0 text-red-400" weight="bold" />
                <span className="text-xs text-red-300">{burnError || "The video didn't finish rendering. Please try again."}</span>
              </div>
            )}
            {submitError && (
              <p role="alert" className="text-xs text-red-400">{submitError}</p>
            )}

            <button
              type="button"
              onClick={handleBurn}
              disabled={submitting || isRunning || converting || !uploadId || !hasContent}
              className="w-full rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-black shadow-lg hover:bg-white/90 disabled:opacity-40 transition-all"
            >
              {submitting ? "Starting…" : isRunning ? "Burn in progress…" : burnStatus === "done" ? "Re-burn with new settings" : "Burn & Schedule"}
            </button>
            <p className="text-[10px] text-white/60 text-center">
              {converting
                ? "Your video is being converted to 9:16. You can add these overlays when it's done."
                : !hasContent
                ? "Enable captions or add a title, text, or image above"
                : isRunning ? "Takes 1–3 min. You can still fill out the rest of the form."
                : "Takes 1–3 min. You can fill out title, description, and schedule while it runs."
              }
            </p>
          </div>

        </div>
      )}
    </div>
  );
}

// ── Add button ────────────────────────────────────────────────────────────────

function AddButton({ icon, label, onClick, disabled }: {
  icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/60 hover:bg-white/10 hover:text-white/80 transition-colors disabled:opacity-40"
    >
      {icon}+ {label}
    </button>
  );
}

const inputCls = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder-white/50 outline-none focus:border-white/20";
const labelCls = "text-[10px] text-white/60 uppercase tracking-wider";

// ── Captions section ──────────────────────────────────────────────────────────

function CaptionsSection({ enabled, style, onToggle, onStyleChange }: {
  enabled: boolean;
  style: import("@/app/ai-clips/types").SubtitleStyle;
  onToggle: (v: boolean) => void;
  onStyleChange: (s: import("@/app/ai-clips/types").SubtitleStyle) => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-white/70">Captions</span>
          <span className="text-[10px] text-white/60">auto-transcribed</span>
        </div>
        <Toggle checked={enabled} onChange={onToggle} label="Captions" />
      </div>
      {enabled && (
        <div className="border-t border-white/10 px-3 pb-3 pt-2">
          <SubtitleStylePicker style={style} onChange={onStyleChange} hideTitleTab />
        </div>
      )}
    </div>
  );
}

// ── Layer card ────────────────────────────────────────────────────────────────

function LayerCard({ layer, brandAssets, onUpdate, onRemove, onImageUpload }: {
  layer: OverlayLayer; brandAssets: BrandAsset[];
  onUpdate: (p: Partial<OverlayLayer>) => void;
  onRemove: () => void;
  onImageUpload: (file: File, save: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [showMore, setShowMore] = useState(false);

  const typeLabel = layer.type === "title" ? "Title" : layer.type === "text" ? "Text" : "Image";
  const previewText = layer.type === "image"
    ? layer.filePath ? "image added" : "no image yet"
    : (layer as TitleLayer | TextLayer).text.trim() || "empty";

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={() => setExpanded((v) => !v)} className="flex-1 flex items-center gap-2 text-left min-w-0">
          <CaretRight className={`w-3 h-3 text-white/30 flex-shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} weight="bold" />
          <span className="text-xs font-semibold text-white/70 flex-shrink-0">{typeLabel}</span>
          <span className="text-xs text-white/60 truncate">{previewText}</span>
          {layer.type === "image" && layer.publicUrl && (
            <img src={layer.publicUrl} alt="" className="w-5 h-5 object-contain rounded flex-shrink-0" />
          )}
        </button>
        <button type="button" onClick={onRemove} className="flex-shrink-0 text-white/60 hover:text-red-400 transition-colors" aria-label="Remove">
          <XIcon className="w-3.5 h-3.5" weight="bold" />
        </button>
      </div>
      {expanded && (
        <div className="border-t border-white/[0.06] px-3 pb-3 pt-3 space-y-3">
          {layer.type === "title" && <TitleEditor layer={layer} onUpdate={onUpdate} showMore={showMore} onToggleMore={() => setShowMore(v => !v)} />}
          {layer.type === "text" && <TextEditor layer={layer} onUpdate={onUpdate} showMore={showMore} onToggleMore={() => setShowMore(v => !v)} />}
          {layer.type === "image" && <ImageEditor layer={layer} brandAssets={brandAssets} onUpdate={onUpdate} onImageUpload={onImageUpload} />}
        </div>
      )}
    </div>
  );
}

// ── Title editor ──────────────────────────────────────────────────────────────

function TitleEditor({ layer, onUpdate, showMore, onToggleMore }: {
  layer: TitleLayer; onUpdate: (p: Partial<OverlayLayer>) => void;
  showMore: boolean; onToggleMore: () => void;
}) {
  return (
    <div className="space-y-3">
      <input aria-label="Title text" className={inputCls} placeholder="Title text…" value={layer.text}
        onChange={(e) => onUpdate({ text: e.target.value } as Partial<TitleLayer>)} />
      <div className="flex gap-3 items-end">
        <div className="flex-1">
          <p className={labelCls}>Size — {layer.fontSize}pt</p>
          <input aria-label="Font size" type="range" min={24} max={120} step={2} value={layer.fontSize}
            onChange={(e) => onUpdate({ fontSize: Number(e.target.value) } as Partial<TitleLayer>)}
            className="mt-1.5 w-full accent-blue-500" />
        </div>
        <div className="flex-shrink-0">
          <p className={labelCls}>Position</p>
          <div className="flex gap-1 mt-1.5">
            {(["top", "bottom"] as const).map((p) => (
              <button aria-pressed={layer.position === p && layer.customY == null} key={p} type="button"
                onClick={() => onUpdate({ position: p, customY: null } as Partial<TitleLayer>)}
                className={`rounded-lg border px-3 py-1 text-xs capitalize transition-colors ${
                  layer.position === p && layer.customY == null
                    ? "border-white/30 bg-white/10 text-white"
                    : "border-transparent bg-white/[0.03] text-white/60 hover:bg-white/[0.06] hover:text-white/90"
                }`}
              >{p}</button>
            ))}
          </div>
        </div>
      </div>
      {layer.customY != null && (
        <div>
          <p className={labelCls}>Vertical — {Math.round(layer.customY * 100)}% from top</p>
          <input aria-label="Vertical position, percent from top" type="range" min={0} max={100} step={1} value={Math.round((layer.customY ?? 0) * 100)}
            onChange={(e) => onUpdate({ customY: Number(e.target.value) / 100 } as Partial<TitleLayer>)}
            className="mt-1.5 w-full accent-blue-500" />
        </div>
      )}
      <p className="text-[10px] text-white/60 italic">Drag in the preview to set a custom position</p>
      <button type="button" onClick={onToggleMore} className="text-[11px] text-white/60 hover:text-white/90 transition-colors flex items-center gap-1">
        <CaretDown className={`w-3 h-3 transition-transform ${showMore ? "rotate-180" : ""}`} weight="bold" />
        {showMore ? "Fewer options" : "More options"}
      </button>
      {showMore && (
        <div className="space-y-3 pt-1">
          <div>
            <p className={labelCls}>Font</p>
            <select aria-label="Font" value={layer.font} onChange={(e) => onUpdate({ font: e.target.value } as Partial<TitleLayer>)} className={"mt-1 " + inputCls}>
              {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <div className="flex gap-4 items-center">
            <div className="flex items-center gap-2">
              <p className={labelCls}>Color</p>
              <input aria-label="Text color" type="color" value={layer.color} onChange={(e) => onUpdate({ color: e.target.value } as Partial<TitleLayer>)} className="h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" />
            </div>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={layer.bold} onChange={(e) => onUpdate({ bold: e.target.checked } as Partial<TitleLayer>)} />
              <span className="text-xs text-white/60">Bold</span>
            </label>
          </div>
          <div className="flex gap-3 items-end">
            <div>
              <p className={labelCls}>Stroke color</p>
              <input aria-label="Stroke color" type="color" value={layer.stroke.color} onChange={(e) => onUpdate({ stroke: { ...layer.stroke, color: e.target.value } } as Partial<TitleLayer>)} className="mt-1 h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" />
            </div>
            <div className="flex-1">
              <p className={labelCls}>Stroke width — {layer.stroke.width}px</p>
              <input aria-label="Stroke width" type="range" min={0} max={8} step={0.5} value={layer.stroke.width}
                onChange={(e) => onUpdate({ stroke: { ...layer.stroke, width: Number(e.target.value) } } as Partial<TitleLayer>)}
                className="mt-1.5 w-full accent-blue-500" />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={layer.background.enabled} onChange={(e) => onUpdate({ background: { ...layer.background, enabled: e.target.checked } } as Partial<TitleLayer>)} />
            <span className="text-xs text-white/60">Background box</span>
          </label>
          {layer.background.enabled && (
            <div className="flex gap-3 items-end">
              <div>
                <p className={labelCls}>BG color</p>
                <input aria-label="Background color" type="color" value={layer.background.color} onChange={(e) => onUpdate({ background: { ...layer.background, color: e.target.value } } as Partial<TitleLayer>)} className="mt-1 h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" />
              </div>
              <div className="flex-1">
                <p className={labelCls}>Opacity — {layer.background.opacity}%</p>
                <input aria-label="Background opacity" type="range" min={0} max={100} value={layer.background.opacity}
                  onChange={(e) => onUpdate({ background: { ...layer.background, opacity: Number(e.target.value) } } as Partial<TitleLayer>)}
                  className="mt-1.5 w-full accent-blue-500" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Text editor ───────────────────────────────────────────────────────────────

function TextEditor({ layer, onUpdate, showMore, onToggleMore }: {
  layer: TextLayer; onUpdate: (p: Partial<OverlayLayer>) => void;
  showMore: boolean; onToggleMore: () => void;
}) {
  return (
    <div className="space-y-3">
      <input aria-label="Text" className={inputCls} placeholder="Text…" value={layer.text}
        onChange={(e) => onUpdate({ text: e.target.value } as Partial<TextLayer>)} />
      <div>
        <p className={labelCls}>Size — {layer.fontSize}pt</p>
        <input aria-label="Font size" type="range" min={16} max={100} step={2} value={layer.fontSize}
          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) } as Partial<TextLayer>)}
          className="mt-1.5 w-full accent-blue-500" />
      </div>
      <p className="text-[10px] text-white/60 italic">Drag in the preview to reposition</p>
      <button type="button" onClick={onToggleMore} className="text-[11px] text-white/60 hover:text-white/90 transition-colors flex items-center gap-1">
        <CaretDown className={`w-3 h-3 transition-transform ${showMore ? "rotate-180" : ""}`} weight="bold" />
        {showMore ? "Fewer options" : "More options"}
      </button>
      {showMore && (
        <div className="space-y-3 pt-1">
          <div>
            <p className={labelCls}>Font</p>
            <select aria-label="Font" value={layer.font} onChange={(e) => onUpdate({ font: e.target.value } as Partial<TextLayer>)} className={"mt-1 " + inputCls}>
              {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <div className="flex gap-4 items-center">
            <div className="flex items-center gap-2">
              <p className={labelCls}>Color</p>
              <input aria-label="Text color" type="color" value={layer.color} onChange={(e) => onUpdate({ color: e.target.value } as Partial<TextLayer>)} className="h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" />
            </div>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={layer.bold} onChange={(e) => onUpdate({ bold: e.target.checked } as Partial<TextLayer>)} />
              <span className="text-xs text-white/60">Bold</span>
            </label>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={layer.background.enabled} onChange={(e) => onUpdate({ background: { ...layer.background, enabled: e.target.checked } } as Partial<TextLayer>)} />
            <span className="text-xs text-white/60">Background box</span>
          </label>
          {layer.background.enabled && (
            <div className="flex gap-3 items-end">
              <div>
                <p className={labelCls}>BG color</p>
                <input aria-label="Background color" type="color" value={layer.background.color} onChange={(e) => onUpdate({ background: { ...layer.background, color: e.target.value } } as Partial<TextLayer>)} className="mt-1 h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" />
              </div>
              <div className="flex-1">
                <p className={labelCls}>Opacity — {layer.background.opacity}%</p>
                <input aria-label="Background opacity" type="range" min={0} max={100} value={layer.background.opacity}
                  onChange={(e) => onUpdate({ background: { ...layer.background, opacity: Number(e.target.value) } } as Partial<TextLayer>)}
                  className="mt-1.5 w-full accent-blue-500" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Image editor ──────────────────────────────────────────────────────────────

function ImageEditor({ layer, brandAssets, onUpdate, onImageUpload }: {
  layer: ImageLayer; brandAssets: BrandAsset[];
  onUpdate: (p: Partial<OverlayLayer>) => void;
  onImageUpload: (file: File, save: boolean) => void;
}) {
  const [saveToAccount, setSaveToAccount] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        {layer.publicUrl && <img src={layer.publicUrl} alt="" className="h-12 w-12 object-contain rounded border border-white/10 flex-shrink-0" />}
        <div className="flex flex-col gap-1.5">
          <button type="button" onClick={() => fileRef.current?.click()} className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/60 hover:bg-white/10 transition-colors w-fit">
            {layer.filePath ? "Replace image" : "Choose image"}
          </button>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={saveToAccount} onChange={(e) => setSaveToAccount(e.target.checked)} />
            <span className="text-[11px] text-white/60">Save to my images</span>
          </label>
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onImageUpload(f, saveToAccount); e.target.value = ""; }} />
      <p className="text-[10px] text-white/60 italic">Drag to reposition · drag corner to resize</p>
      {brandAssets.length > 0 && (
        <div>
          <p className={labelCls + " mb-1.5"}>Use saved image</p>
          <div className="flex flex-wrap gap-1.5">
            {brandAssets.map((asset) => (
              <button key={asset.id} type="button"
                onClick={() => onUpdate({ assetId: asset.id, filePath: asset.file_path, publicUrl: asset.signedUrl ?? undefined } as Partial<ImageLayer>)}
                title={asset.name} className="rounded-lg border border-white/10 bg-white/5 p-1 hover:bg-white/10 transition-colors">
                {asset.signedUrl
                  ? <img src={asset.signedUrl} alt={asset.name} className="w-7 h-7 object-contain rounded" />
                  : <span className="text-[10px] text-white/60 px-1">{asset.name}</span>
                }
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
