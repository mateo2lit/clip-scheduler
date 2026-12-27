// The notice YouTube requires on the screen where a person clicks the button that uploads to
// YouTube (YouTube API Services Terms of Service, section 9.1, page dated 2026-11-06). The sentence is
// YouTube's own, word for word: never shorten or reword it. Only the address differs, by device.
//
// Import-free: "use client" pages import it. scripts/test-youtube-notice.mjs pins the text.

export const YOUTUBE_TERMS_URL = "https://www.youtube.com/t/terms";
/** The address section 9.1 gives for a mobile device. */
export const YOUTUBE_TERMS_URL_MOBILE = "http://m.youtube.com/terms";

const BEFORE_URL =
  "By clicking 'upload,' you certify that the content you are uploading complies with the YouTube Terms of Service (including the YouTube Community Guidelines) at ";
const AFTER_URL = ". Please be sure not to violate others' copyright or privacy rights.";

/** The notice in three parts, so a page can make the address a link. Joined, they are the exact text. */
export function youtubeUploadNotice(mobile: boolean): { before: string; url: string; after: string } {
  return { before: BEFORE_URL, url: mobile ? YOUTUBE_TERMS_URL_MOBILE : YOUTUBE_TERMS_URL, after: AFTER_URL };
}

/** Our buttons don't say "upload": which button the notice is about. */
export const youtubeNoticeButton = (buttonLabel: string): string => `Here, 'upload' means "${buttonLabel}".`;

export const isMobileDevice = (userAgent: string): boolean => /Android|iPhone|iPad|iPod|Mobi/i.test(userAgent);
