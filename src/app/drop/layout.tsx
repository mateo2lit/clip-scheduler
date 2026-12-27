import type { Metadata } from "next";
import { DROP_TOKEN_CAPTURE_SCRIPT } from "@/lib/dropFile";

// The link's token rides in the URL fragment. A fixed title and no-referrer keep the page's URL out
// of tab titles and Referer headers; the inline script takes the fragment out of the address bar
// before hydration, so neither Next's router nor the site-wide analytics tag ever sees it.
export const metadata: Metadata = {
  title: { absolute: "Upload a video · Clip Dash" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function DropLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: DROP_TOKEN_CAPTURE_SCRIPT }} />
      {children}
    </>
  );
}
