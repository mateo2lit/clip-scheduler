// File size and length limits shown on the upload page. Client-safe.

export const PLATFORM_SIZE_LIMITS: Record<string, { maxBytes: number; label: string }> = {
  // Bluesky's video limit (app.bsky.embed.video maxSize) is 300,000,000 bytes, 10 minutes.
  bluesky:   { maxBytes: 300 * 1000 * 1000,        label: "300 MB" },
  // Reels. Stories are smaller, see INSTAGRAM_LIMITS.
  instagram: { maxBytes: 300 * 1000 * 1000,        label: "300 MB" },
  x:         { maxBytes: 512 * 1024 * 1024,        label: "512 MB" },
  pinterest: { maxBytes: 2   * 1024 * 1024 * 1024, label: "2 GB"   },
  tiktok:    { maxBytes: 4   * 1024 * 1024 * 1024, label: "4 GB"   },
  linkedin:  { maxBytes: 5   * 1024 * 1024 * 1024, label: "5 GB"   },
  facebook:  { maxBytes: 10  * 1024 * 1024 * 1024, label: "10 GB"  },
  youtube:   { maxBytes: 256 * 1024 * 1024 * 1024, label: "256 GB" },
};

/** Meta's documented limits: developers.facebook.com, instagram-graph-api/reference/ig-user/media. */
export const INSTAGRAM_LIMITS = {
  reel:  { maxBytes: 300 * 1000 * 1000, label: "300 MB", minSec: 3, maxSec: 15 * 60, length: "3 seconds to 15 minutes" },
  story: { maxBytes: 100 * 1000 * 1000, label: "100 MB", minSec: 3, maxSec: 60,      length: "3 to 60 seconds" },
} as const;

/** Per selected platform, why this video is likely to be refused. */
export function mediaWarnings(v: {
  platforms: string[];
  sizeBytes: number | null;
  durationSec: number | null;
  igType: string;
}): Array<{ platform: string; message: string }> {
  const warnings: Array<{ platform: string; message: string }> = [];
  for (const platform of v.platforms) {
    if (platform === "instagram") {
      const story = v.igType === "story";
      const limit = story ? INSTAGRAM_LIMITS.story : INSTAGRAM_LIMITS.reel;
      const kind = story ? "Stories" : "Reels";
      if (v.sizeBytes !== null && v.sizeBytes > limit.maxBytes) {
        warnings.push({ platform, message: `file is over the ${limit.label} limit for ${kind} and will likely fail to post.` });
      }
      // Allow for lengths that round to the limit, such as 60.04 seconds.
      if (v.durationSec !== null && (v.durationSec < limit.minSec - 0.5 || v.durationSec > limit.maxSec + 0.5)) {
        warnings.push({ platform, message: `${kind} must be ${limit.length} long. This video is ${Math.round(v.durationSec)} seconds and will likely fail to post.` });
      }
      continue;
    }
    const limit = PLATFORM_SIZE_LIMITS[platform];
    if (limit && v.sizeBytes !== null && v.sizeBytes > limit.maxBytes) {
      warnings.push({ platform, message: `file exceeds the ${limit.label} limit and will fail to post.` });
    }
  }
  return warnings;
}
