// Text around the blog: the list of articles, and what surrounds an article. The articles themselves are
// in src/content/blog, written separately for each language. {date} is written for the language.
export const blog = {
  list: {
    meta: {
      title: "Blog",
      description: "Guides, tips, and workflows for video creators who want to cross-post faster across YouTube, TikTok, Instagram, Facebook, LinkedIn, and Bluesky.",
    },
    shareDescription: "Guides and tips for video creators scheduling content across 8 platforms.",
    title: "Blog",
    subtitle: "Guides and workflows for video creators who want to stop posting manually and start growing.",
    // The link to the English blog under the articles of the other languages. "(in English)" follows it.
    moreInEnglish: null as string | null,
  },
  post: {
    allArticles: "All articles",
    updated: "Updated {date}",
    shareImageAlt: "Clip Dash Blog",
    cta: {
      title: "Ready to stop posting manually?",
      text: "Clip Dash auto-publishes to YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, and Pinterest from one upload. Start free for 7 days.",
      button: "Start free — 7 days free",
    },
  },
};

export type BlogMessages = typeof blog;
