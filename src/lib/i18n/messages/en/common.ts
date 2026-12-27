// Text shared by the public pages: menu, footer, buttons and the notes that go with them.
export type CommonMessages = {
  signIn: string;
  getStarted: string;
  openDashboard: string;
  startTrial: string;
  cardNote: string;
  mainNavLabel: string;
  languageLabel: string;
  opensInNewTab: string;
  footer: {
    dashboard: string; blog: string; platforms: string; support: string; terms: string; privacy: string;
    pricing: string; home: string; rights: string; operator: string;
  };
  /** Shown after links to pages that only exist in English, and next to sign-up buttons. Null on English pages. */
  englishOnly: { linkSuffix: string; signupNote: string } | null;
  /** The page for a wrong address under a language. Null in English, which has src/app/not-found.tsx. */
  notFound: { title: string; description: string; heading: string; text: string; home: string; help: string } | null;
};

export const common: CommonMessages = {
  signIn: "Sign In",
  getStarted: "Get Started",
  openDashboard: "Open Dashboard",
  startTrial: "Start your 7-day free trial",
  cardNote: "Card required at checkout. No charge until the trial ends.",
  mainNavLabel: "Main",
  languageLabel: "Language",
  opensInNewTab: "(opens in a new tab)",
  footer: {
    dashboard: "Dashboard",
    blog: "Blog",
    platforms: "Platforms",
    support: "Support",
    terms: "Terms",
    privacy: "Privacy",
    pricing: "Pricing",
    home: "Home",
    rights: "All rights reserved.",
    operator: "Clip Dash is operated by Shaky Ventures LLC.",
  },
  englishOnly: null,
  notFound: null,
};
