import type { CommonMessages } from "@/lib/i18n/messages/en/common";

// Notes for visitors of a translated page about what is still in English. English pages show neither.

/** Goes right after the words of a link to a page that only exists in English. */
export function EnglishSuffix({ common }: { common: CommonMessages }) {
  if (!common.englishOnly) return null;
  return <span className="text-xs text-white/50"> {common.englishOnly.linkSuffix}</span>;
}

/** Goes near a sign-up button. */
export function SignupNote({ common, className = "mt-2" }: { common: CommonMessages; className?: string }) {
  if (!common.englishOnly) return null;
  return <p className={`${className} text-xs text-white/60`}>{common.englishOnly.signupNote}</p>;
}
