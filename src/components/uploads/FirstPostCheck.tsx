"use client";

import { useEffect, useRef } from "react";
import { CheckCircle } from "@phosphor-icons/react/dist/ssr";

const colors = ["#60a5fa", "#c084fc", "#34d399"];

export function firstView(storage: Pick<Storage, "getItem" | "setItem">, id: string) {
  const key = `clipdash:first-post:${id}`;
  if (storage.getItem(key)) return false;
  storage.setItem(key, "seen");
  return true;
}

export function FirstPostCheck({ id }: { id: string }) {
  const mark = useRef<HTMLDivElement>(null);
  const burst = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = burst.current;
    const check = mark.current;
    if (!canvas || !check) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let entrance: Animation | undefined;
    // Wait for the first visible frame, including when the tab opened in the background.
    let frame = requestAnimationFrame(() => {
      try {
        if (!firstView(window.localStorage, id) || motion.matches) return;
      } catch { return; }
      entrance = check.animate?.([{ transform: "scale(.85)" }, { transform: "scale(1)" }],
        { duration: 350, easing: "cubic-bezier(.2,.8,.2,1)" });

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.scale(ratio, ratio);
      const pieces = Array.from({ length: 36 }, (_, i) => ({
        dx: (i % 2 ? 1 : -1) * (0.16 + Math.random() * 0.42) * width,
        dy: 30 + Math.random() * 190,
        spin: Math.random() * 12 - 6,
        size: 4 + Math.random() * 5,
        color: colors[i % colors.length],
      }));
      const start = performance.now();
      const draw = (time: number) => {
        const t = Math.min(1, (time - start) / 1100);
        ctx.clearRect(0, 0, width, height);
        if (t >= 1) return;
        ctx.globalAlpha = Math.min(1, (1 - t) * 2);
        for (const p of pieces) {
          ctx.save();
          ctx.translate(width / 2 + p.dx * (1 - (1 - t) ** 3), 56 - p.dy * t + 260 * t * t);
          ctx.rotate(p.spin * t);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -1.5, p.size, 3);
          ctx.restore();
        }
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    });
    function stop() {
      cancelAnimationFrame(frame);
      entrance?.cancel();
      if (canvas) canvas.width = 0;
    }
    motion.addEventListener("change", stop);
    return () => {
      motion.removeEventListener("change", stop);
      stop();
    };
  }, [id]);

  return (
    <div aria-hidden className="mb-4">
      <canvas ref={burst} className="pointer-events-none absolute inset-x-0 top-0 h-52 w-full motion-reduce:hidden" />
      <div ref={mark} className="relative mx-auto h-12 w-12">
        <CheckCircle weight="fill" size={48} className="text-emerald-300" />
        <div className="absolute left-full top-1/2 ml-1 grid -translate-y-1/2 gap-1.5">
          <span className="h-[3px] w-4 rounded-sm bg-gradient-to-r from-[#6366f1] to-[#ec4899]" />
          <span className="ml-0.5 h-[3px] w-5 rounded-sm bg-gradient-to-r from-[#ec4899] to-[#f59e0b]" />
          <span className="h-[3px] w-4 rounded-sm bg-gradient-to-r from-[#f59e0b] to-[#6366f1]" />
        </div>
      </div>
    </div>
  );
}
