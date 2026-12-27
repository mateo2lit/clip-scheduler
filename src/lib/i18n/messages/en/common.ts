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
  startTrial: "Post 3 times free",
  cardNote: "Get 3 free posts per workspace without a card. The optional 7-day trial needs a card. No charge until it ends.",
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
