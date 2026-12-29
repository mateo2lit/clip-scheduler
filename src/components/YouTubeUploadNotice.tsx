"use client";

import { useEffect, useState } from "react";
import { isMobileDevice, youtubeNoticeButton, youtubeUploadNotice } from "@/lib/youtubeNotice";

/** YouTube's required upload notice. Show it beside any button that sends a video to YouTube. */
export function YouTubeUploadNotice({ buttonLabel, className = "" }: { buttonLabel: string; className?: string }) {
  const [mobile, setMobile] = useState(false);
  useEffect(() => setMobile(isMobileDevice(navigator.userAgent)), []);
  const { before, url, after } = youtubeUploadNotice(mobile);
  return (
    <p className={`text-xs leading-relaxed text-white/60 ${className}`}>
      {before}
      <a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-blue-300 underline underline-offset-2 hover:text-blue-200">{url}</a>
      {after} {youtubeNoticeButton(buttonLabel)}
    </p>
  );
}
