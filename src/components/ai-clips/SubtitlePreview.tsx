// src/components/ai-clips/SubtitlePreview.tsx
"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import type { SubtitleStyle } from "@/app/ai-clips/types";
import {
  POP, captionAt, captionGroups, captionLayout, cssWeight, prepareWords, titleLayout, wordsPerCaption, type Measure, type Title,
} from "@/lib/captionStyle";

const SAMPLE_WORDS = ["Your", "text", "here", "looks", "like", "this"];

let canvas: CanvasRenderingContext2D | null | undefined;

/** Text width in em for this font, or undefined where there is no canvas (server render). */
function measureWith(family: string, weight: SubtitleStyle["fontWeight"]): Measure | undefined {
  if (typeof document === "undefined") return undefined;
  if (canvas === undefined) canvas = document.createElement("canvas").getContext("2d");
  const ctx = canvas;
  if (!ctx) return undefined;
  return (text) => {
    ctx.font = `${cssWeight(family, weight)} 100px "${family}", sans-serif`;
    if ("fontKerning" in ctx) ctx.fontKerning = "none";
    return ctx.measureText(text).width / 100;
  };
}

/** Renders again when a web font arrives: text measured before that had the wrong width. */
function useFontLoads() {
  const [, setLoads] = useState(0);
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts?.addEventListener) return;
    const onLoad = () => setLoads((n) => n + 1);
    fonts.addEventListener("loadingdone", onLoad);
    return () => fonts.removeEventListener("loadingdone", onLoad);
  }, []);
}

/** The look of caption text at a given CSS size. `outline` is how far it reaches around the letters. */
export function captionTextStyle(style: SubtitleStyle, size: { fontSize: number; outline: number; shadow?: number; blur?: number }): CSSProperties {
  const { fontSize, outline, shadow = 0, blur = 0 } = size;
  return {
    fontFamily: `'${style.fontFamily}', sans-serif`,
    fontSize: `${fontSize}px`,
    fontWeight: cssWeight(style.fontFamily, style.fontWeight),
    fontStyle: style.italic ? "italic" : "normal",
    textDecoration: style.underline ? "underline" : "none",
    // Half of a text stroke is hidden behind the letter, so it is twice the visible outline
    WebkitTextStroke: outline > 0 ? `${outline * 2}px ${style.strokeColor}` : undefined,
    paintOrder: "stroke fill",
    textShadow: shadow > 0 ? `${shadow}px ${shadow}px ${blur}px rgba(0,0,0,0.5)` : undefined,
  };
}

/**
 * One caption, drawn like the burned video, inside a positioned box of `width` x `height` pixels that
 * stands for the whole frame. `centered` puts it in the middle instead, for a strip that isn't a frame.
 */
function CaptionText({ style, words, active, width, height, centered = false, popKey, children }: {
  style: SubtitleStyle;
  words: string[];
  active: number;
  width: number;
  height: number;
  centered?: boolean;
  /** Changes when a new caption appears, which makes it pop in as the burned one does. */
  popKey?: number;
  /** Placed over the caption, in a box of exactly its size. */
  children?: ReactNode;
}) {
  useFontLoads();
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (popKey === undefined) return;
    const duration = POP[POP.length - 1][0];
    popRef.current?.animate?.(POP.map(([ms, percent]) => ({ offset: ms / duration, transform: `scale(${percent / 100})` })), { duration });
  }, [popKey]);

  const layout = captionLayout(style, words, width, height, measureWith(style.fontFamily, style.fontWeight));
  const textStyle = captionTextStyle(style, {
    fontSize: layout.fontSize, outline: layout.outline, shadow: layout.shadow,
    blur: style.shadowBlur * (layout.shadow / (style.shadowY || 1)),
  });
  let index = 0;
  return (
    <div
      data-caption=""
      style={{
        position: "absolute", left: 0, right: 0, zIndex: 11, textAlign: "center", pointerEvents: "none",
        top: centered ? "50%" : `${(layout.y / height) * 100}%`, transform: "translateY(-50%)",
      }}
    >
      <div ref={popRef} style={{ position: "relative", width: "fit-content", margin: "0 auto" }}>
        {layout.lines.map((line, i) => (
          <p key={i} style={{ ...textStyle, margin: 0, height: layout.lineHeight, lineHeight: `${layout.lineHeight}px`, whiteSpace: "nowrap", display: "flex", justifyContent: "center" }}>
            <span style={{ position: "relative", top: layout.nudge }}>
              {line.map((word, j) => {
                const color = index++ === active ? style.highlightColor : style.primaryColor;
                return <span key={j} style={{ color }}>{j ? " " : ""}{word}</span>;
              })}
            </span>
          </p>
        ))}
        {children}
      </div>
    </div>
  );
}

/** A still caption: the first one of `words`, or sample text. */
export function SubtitlePreview({ style, words, width, height, centered, children }: {
  style: SubtitleStyle;
  words?: unknown[];
  width: number;
  height: number;
  centered?: boolean;
  children?: ReactNode;
}) {
  if (style.animation === "none") return null;
  const perCaption = wordsPerCaption(style);
  const first = captionGroups(prepareWords(words), perCaption)[0];
  return (
    <CaptionText
      style={style}
      words={first ? first.words.map((w) => w.word) : SAMPLE_WORDS.slice(0, perCaption)}
      active={style.animation === "word_highlight" ? 0 : -1}
      width={width}
      height={height}
      centered={centered}
    >
      {children}
    </CaptionText>
  );
}

/** The caption being said at `currentTime`, as it will be burned. */
export function LiveCaption({ style, words, currentTime, width, height, paused, children }: {
  paused?: boolean;
  children?: ReactNode;
  style: SubtitleStyle;
  words: unknown[];
  currentTime: number;
  width: number;
  height: number;
}) {
  const perCaption = wordsPerCaption(style);
  const groups = useMemo(() => captionGroups(prepareWords(words), perCaption), [words, perCaption]);
  const now = style.animation === "none" ? null : captionAt(groups, currentTime);
  if (!now) return null;
  const highlight = style.animation === "word_highlight";
  return (
    <CaptionText
      style={style}
      words={now.group.words.map((w) => w.word)}
      active={highlight ? now.active : -1}
      width={width}
      height={height}
      popKey={highlight && !paused ? now.group.start : undefined}
    >{children}</CaptionText>
  );
}

/**
 * A title, drawn like the burned one, in a positioned box of `width` x `height` pixels that stands for
 * the whole frame. `centered` puts it in the middle instead, for a strip that isn't a frame. Other
 * props go to the title's own box, for dragging.
 */
export function TitlePreview({ title, width, height, centered = false, style, children, ...box }: {
  title: Title;
  width: number;
  height: number;
  centered?: boolean;
} & Omit<HTMLAttributes<HTMLDivElement>, "title">) {
  useFontLoads();
  const layout = titleLayout(title, width, height, measureWith(title.family, title.bold ? "Bold" : "Regular"));
  if (!layout) return null;
  const alpha = Math.round((title.boxOpacity / 100) * 255).toString(16).padStart(2, "0");
  return (
    <div
      data-title=""
      {...box}
      style={{
        position: "absolute", left: "50%", top: centered ? "50%" : `${(layout.y / height) * 100}%`, transform: "translate(-50%, -50%)",
        boxSizing: "border-box", width: layout.width, height: layout.height, paddingTop: (layout.height - layout.lines.length * layout.lineHeight) / 2,
        background: title.box ? title.box + alpha : "transparent", textAlign: "center", userSelect: "none",
        fontFamily: `'${title.family}', sans-serif`, fontSize: layout.fontSize, fontWeight: cssWeight(title.family, title.bold ? "Bold" : "Regular"), color: title.color,
        // Half of a text stroke is hidden behind the letter, so it is twice the visible outline
        WebkitTextStroke: layout.outline > 0 ? `${layout.outline * 2}px ${title.strokeColor}` : undefined, paintOrder: "stroke fill",
        ...style,
      }}
    >
      {layout.lines.map((line, i) => (
        <p key={i} style={{ margin: 0, height: layout.lineHeight, lineHeight: `${layout.lineHeight}px`, whiteSpace: "nowrap", display: "flex", justifyContent: "center" }}>
          <span style={{ position: "relative", top: layout.nudge }}>{line}</span>
        </p>
      ))}
      {children}
    </div>
  );
}
