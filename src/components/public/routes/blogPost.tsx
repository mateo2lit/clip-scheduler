// Builds the route files of each /blog/<slug> article, so every language's file is a few lines and a change
// to how it is served is made once. One file per page keeps the code of one page out of the others. Server code only.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import * as runtime from "react/jsx-runtime";
import { evaluate } from "@mdx-js/mdx";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import { BlogPostPage } from "@/components/public/BlogPostPage";
import { getAllPosts, getPost, getPostContent, postPath } from "@/lib/blog";
import { DEFAULT_LOCALE, LOCALE_INFO, type Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { notFoundMetadata } from "@/lib/i18n/metadata";
import { useMDXComponents } from "@/mdx-components";

type PostParams = { params: Promise<{ slug: string }> };

export function blogPostRoute(locale: Locale) {
  const { blog, common } = getMessages(locale);
  return {
    generateStaticParams: () => getAllPosts(locale).map((post) => ({ slug: post.slug })),
    async generateMetadata(props: PostParams): Promise<Metadata> {
      const params = await props.params;
      const post = getPost(params.slug, locale);
      if (!post) return notFoundMetadata(common);
      const { title, description } = post;
      const url = postPath(post.slug, locale);
      const english = locale === DEFAULT_LOCALE;
      return {
        title,
        description,
        // No language links: an article is not a translation of another one.
        ...(!english && { keywords: post.tags, alternates: { canonical: url } }),
        // The picture comes from opengraph-image.tsx next to the page.
        openGraph: {
          title,
          description,
          type: "article",
          publishedTime: post.date,
          ...(!english && { siteName: "Clip Dash", locale: LOCALE_INFO[locale].ogLocale, url }),
        },
        twitter: { card: "summary_large_image", title, description },
      };
    },
    async Page(props: PostParams) {
      const params = await props.params;
      const post = getPost(params.slug, locale);
      const content = post && getPostContent(post.slug, locale);
      if (!content) notFound();

      const { default: Content } = await evaluate(content, {
        ...(runtime as Parameters<typeof evaluate>[1]),
        // remark-gfm renders markdown tables, strikethrough and autolinks.
        remarkPlugins: [remarkFrontmatter, remarkGfm],
      });
      return (
        <BlogPostPage locale={locale} common={common} t={blog.post} post={post}>
          <Content components={useMDXComponents({})} />
        </BlogPostPage>
      );
    },
  };
}
