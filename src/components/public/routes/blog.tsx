// Builds the route files of /blog, so every language's file is a few lines and a change to how it is
// served is made once. One file per page keeps the code of one page out of the others. Server code only.
import type { Metadata } from "next";
import { BlogPage } from "@/components/public/BlogPage";
import { getAllPosts } from "@/lib/blog";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

export function blogRoute(locale: Locale) {
  const { blog, common, site } = getMessages(locale);
  const page = pageMetadata(locale, "/blog", site, blog.list.meta);
  const metadata: Metadata = {
    ...page,
    openGraph: { type: "website", ...page.openGraph, title: `${blog.list.meta.title} — Clip Dash`, description: blog.list.shareDescription },
  };
  return {
    metadata,
    Page: () => <BlogPage locale={locale} common={common} t={blog.list} posts={getAllPosts(locale)} />,
  };
}
