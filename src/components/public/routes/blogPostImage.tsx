// Builds the route files of the picture shown when an article is shared, one per article and language.
// Server code only.
import { blogShareImage } from '@/components/public/blogShareImage'
import { getAllPosts, getPost } from '@/lib/blog'
import type { Locale } from '@/lib/i18n/locales'
import { getMessages } from '@/lib/i18n/messages'

export function blogPostImageRoute(locale: Locale) {
  const { blog, site } = getMessages(locale)
  return {
    alt: blog.post.shareImageAlt,
    generateStaticParams: () => getAllPosts(locale).map((post) => ({ slug: post.slug })),
    async Image(props: { params: Promise<{ slug: string }> }) {
      const params = await props.params;
      const post = getPost(params.slug, locale)
      return blogShareImage({
        blogTitle: blog.list.title,
        title: post?.title ?? blog.post.shareImageAlt,
        description: post?.description ?? '',
        tagline: site.shareImageTagline,
      })
    },
  }
}
