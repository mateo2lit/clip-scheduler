"use client";

import { useEffect, useState } from "react";
import { Sparkle } from "@phosphor-icons/react/dist/ssr";
import { compareKnown, knownTotal } from "@/lib/engagement";

type Metric = {
  videoId: string;
  platform: string;
  title: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares?: number;
  postedAt: string;
};

type Totals = { views: number; likes: number; comments: number; shares: number };

const CACHE_MS = 60 * 60 * 1000;
// Outside the component, because switching range or tab removes it and every new run costs a model call.
const cache = new Map<string, { insights: string[]; ts: number }>();

const interactions = (m: Metric) => knownTotal([m.views, m.likes, m.comments, m.shares]);

export default function AiInsights({
  metrics,
  totals,
  prevTotals,
  range,
  authToken,
}: {
  metrics: Metric[];
  totals: Totals;
  prevTotals: Totals;
  range: string;
  authToken: string;
}) {
  const [insights, setInsights] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Platforms, range and post count, not totals: those move with every view.
  const platforms = [...new Set(metrics.map((m) => m.platform))].sort();
  const cacheKey = `${platforms.join(",")}-${range}-${metrics.length}`;
  const hasToken = Boolean(authToken);

  useEffect(() => {
    if (metrics.length === 0 || !hasToken) return;

    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_MS) {
      setInsights(cached.insights);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch("/api/ai/insights", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        // Best posts first: the first ones are described to the model as the top posts.
        metrics: [...metrics]
          .sort((a, b) => compareKnown(interactions(a), interactions(b)))
          .slice(0, 500)
          .map(({ platform, title, views, likes, comments, postedAt }) => ({
            platform, title: title.slice(0, 120), views, likes, comments, postedAt,
          })),
        totals,
        prevTotals,
        range,
        platforms,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    })
      .then((res) => res.json())
      .then((json) => {
        if (json.ok && json.insights) cache.set(cacheKey, { insights: json.insights, ts: Date.now() });
        if (cancelled) return;
        if (json.ok && json.insights) {
          setInsights(json.insights);
        } else {
          setError(json.error || "Failed to generate insights");
        }
      })
      .catch(() => {
        if (!cancelled) setError("Failed to generate insights");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [cacheKey, hasToken]); // one run per platforms, range and post count, not per render

  if (metrics.length === 0) return null;

  return (
    <div className="rounded-2xl border border-purple-500/20 bg-purple-500/[0.04] shadow-[0_20px_70px_rgba(2,6,23,0.45)] px-6 py-5">
      <div className="flex items-center gap-2.5 mb-3">
        <div className="w-7 h-7 rounded-lg bg-purple-500/20 flex items-center justify-center">
          <Sparkle className="w-4 h-4 text-purple-400" weight="duotone" />
        </div>
        <h3 className="text-sm font-semibold text-purple-300">AI Insights</h3>
        {loading && (
          <span className="text-[10px] text-purple-400 animate-pulse ml-auto">Analyzing...</span>
        )}
      </div>

      {loading && insights.length === 0 ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-5 rounded-lg bg-purple-500/[0.06] animate-pulse" style={{ width: `${70 + i * 8}%` }} />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="text-xs text-white/60">{error}</p>
      ) : (
        <ul className="space-y-2">
          {insights.map((insight, i) => (
            <li key={i} className="flex items-start gap-2.5 text-sm text-white/70 leading-relaxed">
              <span className="shrink-0 mt-1 w-1.5 h-1.5 rounded-full bg-purple-400/60" />
              {insight}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
