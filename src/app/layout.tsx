import type { Metadata } from "next";
import Script from "next/script";
import { HtmlRoot, OnEnglishPages } from "@/components/public/RouteLanguage";
import { SoftwareSchema } from "@/components/public/SoftwareSchema";
import { site } from "@/lib/i18n/messages/en/site";
import { SignupSourceCapture } from "@/components/SignupSourceCapture";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: site.title,
    template: "%s — Clip Dash",
  },
  description: site.description,
  keywords: Object.values(site.keywords),
  metadataBase: new URL("https://clipdash.org"),
  openGraph: {
    type: "website",
    siteName: "Clip Dash",
    title: site.title,
    description: site.openGraphDescription,
    url: "https://clipdash.org",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: site.shareImageAlt }],
  },
  twitter: {
    card: "summary_large_image",
    title: site.title,
    description: site.twitterDescription,
    images: ["/opengraph-image"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <HtmlRoot>
      <head>
        <meta name="facebook-domain-verification" content="s7cwnjpvlgwthi8fplmx2f85ycm8dt" />
        <meta name="theme-color" content="#0a0e17" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400;0,700;0,900;1,400;1,700;1,900&family=Oswald:wght@400;700&family=Anton&family=Bebas+Neue&family=Poppins:wght@400;700;900&family=Rubik:wght@400;700;900&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-JMCPTQSXGB" strategy="afterInteractive" />
        <Script id="gtag-init" strategy="afterInteractive">{`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', 'G-JMCPTQSXGB', {
            campaign_source: new URLSearchParams(window.location.search).get('utm_source') || undefined,
            campaign_medium: new URLSearchParams(window.location.search).get('utm_medium') || undefined,
            campaign_name: new URLSearchParams(window.location.search).get('utm_campaign') || undefined,
            campaign_term: new URLSearchParams(window.location.search).get('utm_term') || undefined,
            campaign_content: new URLSearchParams(window.location.search).get('utm_content') || undefined
          });
        `}</Script>
        <OnEnglishPages><SoftwareSchema locale="en" site={site} /></OnEnglishPages>
        <SignupSourceCapture />
        {children}
      </body>
    </HtmlRoot>
  );
}
