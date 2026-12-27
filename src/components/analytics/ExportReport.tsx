"use client";

import { useState } from "react";
import { FileText, DownloadSimple } from "@phosphor-icons/react/dist/ssr";
import { UNKNOWN, compareKnown, engagementRate, formatRate, knownTotal, knownViews } from "@/lib/engagement";
import { analyticsCsv, pdfText, reportFilename } from "@/lib/analyticsReport";

type Metric = {
  videoId: string;
  platform: string;
  title: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares?: number;
  impressions?: number;
  clicks?: number;
  postedAt: string;
};

function formatNum(n: number | null): string {
  if (n === null) return UNKNOWN;
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

const PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  bluesky: "Bluesky",
  x: "X",
  pinterest: "Pinterest",
};

export default function ExportReport({
  metrics,
  range,
  platform,
  warnings,
  notes,
}: {
  metrics: Metric[];
  range: string;
  /** The platform filter the numbers were made with, or "all". */
  platform: string;
  /** Platforms that failed to load. */
  warnings: string[];
  /** Accounts whose posts are only partly covered. */
  notes: string[];
}) {
  const [exporting, setExporting] = useState(false);

  async function exportPDF() {
    setExporting(true);
    try {
      const { default: jsPDF } = await import("jspdf");

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();

      // Header
      doc.setFillColor(5, 5, 5);
      doc.rect(0, 0, pageWidth, 45, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(24);
      doc.setFont("helvetica", "bold");
      doc.text("ClipDash Analytics Report", 20, 25);
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      const rangeLabel = range === "24h" ? "Last 24 Hours" : range === "1w" ? "Last 7 Days" : range === "1m" ? "Last 30 Days" : "Last Year";
      const platformLabel = platform === "all" ? "All platforms" : PLATFORM_LABELS[platform] || platform;
      doc.text(`${platformLabel} | ${rangeLabel} | Generated ${new Date().toLocaleDateString()}`, 20, 35);

      // KPI Summary
      let y = 55;

      // What the numbers leave out
      const caveats = [
        ...(warnings.length > 0 ? ["Some platforms could not be loaded, so these numbers are incomplete."] : []),
        ...notes,
        ...(platform === "all" ? ["LinkedIn posts are not included in ClipDash analytics."] : []),
        ...(metrics.some((m) => m.views === null || m.likes === null || m.comments === null)
          ? [`"${UNKNOWN}" means the platform does not report that number. The engagement rate leaves those posts out.`]
          : []),
      ];
      doc.setFontSize(8);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(120, 120, 120);
      for (const line of caveats) {
        for (const part of doc.splitTextToSize(pdfText(line), pageWidth - 40) as string[]) {
          doc.text(part, 20, y);
          y += 4;
        }
      }
      if (caveats.length > 0) y += 5;

      doc.setTextColor(30, 30, 30);
      doc.setFontSize(14);
      doc.setFont("helvetica", "bold");
      doc.text("Performance Summary", 20, y);
      y += 10;

      const rate = engagementRate(metrics);
      const kpis = [
        { label: "Total Views", value: formatNum(knownViews(metrics)) },
        { label: "Total Likes", value: formatNum(knownTotal(metrics.map((m) => m.likes))) },
        { label: "Total Comments", value: formatNum(knownTotal(metrics.map((m) => m.comments))) },
        { label: "Engagement Rate", value: formatRate(rate, 2) },
      ];

      doc.setFontSize(10);
      const kpiWidth = (pageWidth - 40) / kpis.length;
      kpis.forEach((kpi, i) => {
        const x = 20 + i * kpiWidth;
        doc.setFillColor(245, 245, 245);
        doc.roundedRect(x, y, kpiWidth - 5, 25, 3, 3, "F");
        doc.setFont("helvetica", "normal");
        doc.setTextColor(120, 120, 120);
        doc.text(kpi.label, x + 5, y + 9);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(30, 30, 30);
        doc.setFontSize(16);
        doc.text(kpi.value, x + 5, y + 20);
        doc.setFontSize(10);
      });

      y += 35;

      // Platform breakdown
      const byPlatform = new Map<string, { posts: number; views: number | null; likes: number | null; comments: number | null }>();
      for (const m of metrics) {
        const existing = byPlatform.get(m.platform) || { posts: 0, views: null, likes: null, comments: null };
        existing.posts++;
        existing.views = knownTotal([existing.views, m.views]);
        existing.likes = knownTotal([existing.likes, m.likes]);
        existing.comments = knownTotal([existing.comments, m.comments]);
        byPlatform.set(m.platform, existing);
      }

      doc.setFontSize(14);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(30, 30, 30);
      doc.text("Platform Breakdown", 20, y);
      y += 8;

      // Table header
      doc.setFillColor(240, 240, 240);
      doc.rect(20, y, pageWidth - 40, 8, "F");
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(100, 100, 100);
      doc.text("Platform", 25, y + 5.5);
      doc.text("Posts", 80, y + 5.5);
      doc.text("Views", 105, y + 5.5);
      doc.text("Likes", 135, y + 5.5);
      doc.text("Comments", 160, y + 5.5);
      y += 10;

      doc.setFont("helvetica", "normal");
      doc.setTextColor(50, 50, 50);
      for (const [platform, data] of byPlatform) {
        doc.text(PLATFORM_LABELS[platform] || platform, 25, y + 4);
        doc.text(String(data.posts), 80, y + 4);
        doc.text(formatNum(data.views), 105, y + 4);
        doc.text(formatNum(data.likes), 135, y + 4);
        doc.text(formatNum(data.comments), 160, y + 4);
        y += 7;
      }

      y += 8;

      // Top posts
      doc.setFontSize(14);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(30, 30, 30);
      doc.text("Top Performing Posts", 20, y);
      y += 8;

      const topPosts = [...metrics]
        .sort((a, b) => compareKnown(knownTotal([a.views, a.likes, a.comments]), knownTotal([b.views, b.likes, b.comments])))
        .slice(0, 15);

      // Table header
      doc.setFillColor(240, 240, 240);
      doc.rect(20, y, pageWidth - 40, 8, "F");
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(100, 100, 100);
      doc.text("#", 23, y + 5.5);
      doc.text("Title", 30, y + 5.5);
      doc.text("Platform", 110, y + 5.5);
      doc.text("Views", 140, y + 5.5);
      doc.text("Likes", 160, y + 5.5);
      doc.text("Date", 175, y + 5.5);
      y += 10;

      doc.setFont("helvetica", "normal");
      doc.setTextColor(50, 50, 50);
      topPosts.forEach((post, idx) => {
        if (y > 270) {
          doc.addPage();
          y = 20;
        }
        doc.text(String(idx + 1), 23, y + 4);
        const title = pdfText(post.title);
        const truncTitle = title.length > 45 ? title.slice(0, 42) + "..." : title;
        doc.text(truncTitle, 30, y + 4);
        doc.text(PLATFORM_LABELS[post.platform] || post.platform, 110, y + 4);
        doc.text(formatNum(post.views), 140, y + 4);
        doc.text(formatNum(post.likes), 160, y + 4);
        doc.text(new Date(post.postedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }), 175, y + 4);
        y += 7;
      });

      // Footer
      y = 285;
      doc.setFontSize(7);
      doc.setTextColor(160, 160, 160);
      doc.text("Generated by ClipDash | clipdash.org", 20, y);
      doc.text(new Date().toISOString(), pageWidth - 60, y);

      doc.save(reportFilename(platform, range, "pdf", new Date()));
    } catch (e: any) {
      console.error("PDF export failed:", e);
      alert("Failed to export PDF. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  async function exportCSV() {
    const blob = new Blob([analyticsCsv(metrics)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = reportFilename(platform, range, "csv", new Date());
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={exportPDF}
        disabled={exporting || metrics.length === 0}
        className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white/90 disabled:opacity-40"
      >
        <FileText className="w-3.5 h-3.5" weight="duotone" />
        {exporting ? "Exporting..." : "PDF Report"}
      </button>
      <button
        onClick={exportCSV}
        disabled={metrics.length === 0}
        className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white/90 disabled:opacity-40"
      >
        <DownloadSimple className="w-3.5 h-3.5" weight="bold" />
        CSV
      </button>
    </div>
  );
}
