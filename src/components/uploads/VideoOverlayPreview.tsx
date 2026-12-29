// src/components/uploads/VideoOverlayPreview.tsx
"use client";

import { useMemo, useRef } from "react";
import { OverlayConfig, OverlayLayer, TitleLayer, TextLayer, ImageLayer } from "@/types/overlayBurn";
import { SubtitlePreview, TitlePreview } from "@/components/ai-clips/SubtitlePreview";
import { cssWeight, frameScale, googleFontsUrl, titleLayout, type Title } from "@/lib/captionStyle";

interface VideoOverlayPreviewProps {
  config: OverlayConfig;
  thumbnailUrl?: string | null;
  /** Actual video width in pixels. Defaults to 1920 if unknown. */
  videoWidth?: number | null;
  /** Actual video height in pixels. Defaults to 1080 if unknown. */
  videoHeight?: number | null;
  /** Height of the preview container in px. Width is derived from aspect ratio. */
  previewHeight?: number;
  /** When provided, text/image layers become draggable and images get a resize handle. */
  onLayerUpdate?: (index: number, updates: Partial<OverlayLayer>) => void;
}

const FONT_STACK: Record<string, string> = {
  "Montserrat": "'Montserrat', sans-serif",
  "Oswald":     "'Oswald', sans-serif",
  "Anton":      "'Anton', sans-serif",
  "Bebas Neue": "'Bebas Neue', sans-serif",
  "Poppins":    "'Poppins', sans-serif",
  "Rubik":      "'Rubik', sans-serif",
  "Arial":      "Arial, sans-serif",
};

function hexAlpha(hex: string, opacity: number): string {
  const alpha = Math.round((opacity / 100) * 255).toString(16).padStart(2, "0");
  return hex + alpha;
}

export function VideoOverlayPreview({
  config,
  thumbnailUrl,
  videoWidth,
  videoHeight,
  previewHeight = 400,
  onLayerUpdate,
}: VideoOverlayPreviewProps) {
  const mode = config.mode;
  const containerRef = useRef<HTMLDivElement>(null);

  const playResX = mode === "landscape" ? (videoWidth ?? 1920) : 1080;
  const playResY = mode === "landscape" ? (videoHeight ?? 1080) : 1920;
  const aspectRatio = playResX / playResY;
  const previewWidth = Math.round(previewHeight * aspectRatio);
  const scale = frameScale(previewWidth, previewHeight);

  const fontsNeeded = useMemo(() => {
    const fonts = new Set<string>();
    if (config.captions.enabled) fonts.add(config.captions.style.fontFamily);
    config.layers.forEach((l) => {
      if (l.type === "title" || l.type === "text") fonts.add(l.font);
    });
    return Array.from(fonts);
  }, [config]);

  const fontsUrl = googleFontsUrl(fontsNeeded);

  return (
    <div style={{ position: "relative" }}>
      {fontsUrl && (
        // eslint-disable-next-line @next/next/no-page-custom-font
        <link rel="stylesheet" href={fontsUrl} />
      )}
      <div
        ref={containerRef}
        style={{
          position: "relative",
          width: previewWidth,
          height: previewHeight,
          background: "#111",
          overflow: "hidden",
          borderRadius: 8,
          flexShrink: 0,
          userSelect: "none",
        }}
      >
        {/* Video thumbnail background */}
        {thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt=""
            draggable={false}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <div style={{
            position: "absolute", inset: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "rgba(255,255,255,0.6)", fontSize: 11,
          }}>
            video preview
          </div>
        )}

        {/* Overlay layers */}
        {config.layers.map((layer, i) => {
          if (layer.type === "title") return (
            <TitleLayerPreview key={i} layer={layer} layerIndex={i} width={previewWidth} height={previewHeight} containerRef={containerRef} onLayerUpdate={onLayerUpdate} />
          );
          if (layer.type === "text") return (
            <TextLayerPreview
              key={i} layer={layer} layerIndex={i} scale={scale}
              containerRef={containerRef} onLayerUpdate={onLayerUpdate}
            />
          );
          if (layer.type === "image") return (
            <ImageLayerPreview
              key={i} layer={layer} layerIndex={i}
              previewWidth={previewWidth} previewHeight={previewHeight}
              containerRef={containerRef} onLayerUpdate={onLayerUpdate}
            />
          );
          return null;
        })}

        {/* Caption sample */}
        {config.captions.enabled && (
          <SubtitlePreview style={config.captions.style} width={previewWidth} height={previewHeight} />
        )}
      </div>
      <p style={{ marginTop: 6, fontSize: 10, color: "rgba(255,255,255,0.6)", textAlign: "center" }}>
        Live preview — captions show sample text
        {onLayerUpdate && " · drag text & images to reposition"}
      </p>
    </div>
  );
}

// ── Drag helper ───────────────────────────────────────────────────────────────

function startDrag(
  e: React.PointerEvent,
  containerRef: React.RefObject<HTMLDivElement | null>,
  onMove: (dx: number, dy: number) => void,
) {
  if (!containerRef.current) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = containerRef.current.getBoundingClientRect();
  const startX = e.clientX;
  const startY = e.clientY;

  function onPointerMove(ev: PointerEvent) {
    onMove((ev.clientX - startX) / rect.width, (ev.clientY - startY) / rect.height);
  }
  function onPointerEnd() {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
  }
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
}

// ── Sub-components ────────────────────────────────────────────────────────────

function TitleLayerPreview({ layer, layerIndex, width, height, containerRef, onLayerUpdate }: {
  layer: TitleLayer;
  layerIndex: number;
  width: number;
  height: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onLayerUpdate?: (index: number, updates: Partial<OverlayLayer>) => void;
}) {
  const draggable = !!onLayerUpdate;
  const title: Title = {
    text: layer.text, family: layer.font, bold: layer.bold, size: layer.fontSize, color: layer.color,
    box: layer.background.enabled && layer.background.opacity > 0 ? layer.background.color : null, boxOpacity: layer.background.opacity,
    strokeColor: layer.stroke.color, stroke: layer.stroke.width, position: layer.position, customY: layer.customY,
  };

  function handlePointerDown(e: React.PointerEvent) {
    if (!onLayerUpdate) return;
    const startY = layer.customY ?? (titleLayout(title, width, height)?.y ?? 0) / height;
    startDrag(e, containerRef, (_dx, dy) => {
      onLayerUpdate(layerIndex, {
        customY: Math.max(0.02, Math.min(0.98, startY + dy)),
      } as Partial<TitleLayer>);
    });
  }

  return (
    <TitlePreview
      title={title}
      width={width}
      height={height}
      onPointerDown={handlePointerDown}
      style={{
        zIndex: 10,
        cursor: draggable ? "grab" : "default",
        // Without this a finger drag scrolls the page instead of moving the layer.
        touchAction: draggable ? "none" : undefined,
        outline: draggable ? "1px dashed rgba(255,255,255,0.25)" : "none",
        outlineOffset: 2,
      }}
    />
  );
}

function TextLayerPreview({ layer, layerIndex, scale, containerRef, onLayerUpdate }: {
  layer: TextLayer; layerIndex: number; scale: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onLayerUpdate?: (index: number, updates: Partial<OverlayLayer>) => void;
}) {
  if (!layer.text.trim()) return null;

  const fontSize = layer.fontSize * scale;
  const font = FONT_STACK[layer.font] ?? "sans-serif";
  const bg = layer.background;
  const draggable = !!onLayerUpdate;

  function handlePointerDown(e: React.PointerEvent) {
    if (!onLayerUpdate) return;
    const startX = layer.x;
    const startY = layer.y;
    startDrag(e, containerRef, (dx, dy) => {
      onLayerUpdate(layerIndex, {
        x: Math.max(0.02, Math.min(0.98, startX + dx)),
        y: Math.max(0.02, Math.min(0.98, startY + dy)),
      } as Partial<TextLayer>);
    });
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      style={{
        position: "absolute",
        left: `${layer.x * 100}%`,
        top: `${layer.y * 100}%`,
        transform: "translate(-50%, -50%)",
        fontFamily: font, fontSize,
        fontWeight: cssWeight(layer.font, layer.bold ? "Bold" : "Regular"),
        color: layer.color, textAlign: "center", textWrap: "balance", boxSizing: "content-box", width: "max-content", maxWidth: `calc(100% - ${20 * scale}px)`,
        padding: bg.enabled ? "0.4em 0.25em" : 0,
        background: bg.enabled ? hexAlpha(bg.color, bg.opacity) : "transparent",
        zIndex: 9,
        cursor: draggable ? "grab" : "default",
        // Without this a finger drag scrolls the page instead of moving the layer.
        touchAction: draggable ? "none" : undefined,
        outline: draggable ? "1px dashed rgba(255,255,255,0.25)" : "none",
        outlineOffset: 2,
      }}
    >
      {layer.text}
    </div>
  );
}

function ImageLayerPreview({ layer, layerIndex, previewWidth, previewHeight, containerRef, onLayerUpdate }: {
  layer: ImageLayer; layerIndex: number;
  previewWidth: number; previewHeight: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onLayerUpdate?: (index: number, updates: Partial<OverlayLayer>) => void;
}) {
  if (!layer.publicUrl) return null;

  const imgWidth = previewWidth * layer.width;
  const left = previewWidth * layer.x;
  const top = previewHeight * layer.y;
  const draggable = !!onLayerUpdate;

  function handlePointerDown(e: React.PointerEvent) {
    if (!onLayerUpdate) return;
    const startX = layer.x;
    const startY = layer.y;
    startDrag(e, containerRef, (dx, dy) => {
      onLayerUpdate(layerIndex, {
        x: Math.max(0, Math.min(0.95, startX + dx)),
        y: Math.max(0, Math.min(0.95, startY + dy)),
      } as Partial<ImageLayer>);
    });
  }

  function handleResizePointerDown(e: React.PointerEvent) {
    if (!onLayerUpdate) return;
    const startWidth = layer.width;
    startDrag(e, containerRef, (dx) => {
      onLayerUpdate(layerIndex, {
        width: Math.max(0.04, Math.min(0.8, startWidth + dx)),
      } as Partial<ImageLayer>);
    });
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      style={{
        position: "absolute", left, top,
        width: imgWidth,
        cursor: draggable ? "grab" : "default",
        // Without this a finger drag scrolls the page instead of moving the layer.
        touchAction: draggable ? "none" : undefined,
        zIndex: 8,
        outline: draggable ? "1px dashed rgba(255,255,255,0.25)" : "none",
        outlineOffset: 2,
      }}
    >
      <img src={layer.publicUrl} alt="" draggable={false} style={{ width: "100%", height: "auto", display: "block" }} />
      {draggable && (
        <div
          onPointerDown={handleResizePointerDown}
          style={{
            position: "absolute", right: -10, bottom: -10,
            width: 20, height: 20, touchAction: "none",
            background: "white", border: "1.5px solid rgba(0,0,0,0.5)",
            borderRadius: 2, cursor: "se-resize", zIndex: 20,
          }}
        />
      )}
    </div>
  );
}
