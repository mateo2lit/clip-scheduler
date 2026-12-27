import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import { DEFAULT_LOCALE, LOCALE_INFO, localePath, type Locale } from './i18n/locales'

// The blog's articles. English ones are in src/content/blog, the other languages in a folder each
// (src/content/blog/es). Every language has its own articles; they are not translations of each other.
const BLOG_DIR = path.join(process.cwd(), 'src/content/blog')

export interface PostMeta {
  title: string
  description: string
  date: string
  /** Set when a post is materially revised; drives dateModified and the sitemap. */
  updated?: string
  slug: string
  readTime: string
  tags: string[]
}

function postsDir(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? BLOG_DIR : path.join(BLOG_DIR, locale)
}

/** The articles of one language, newest first. */
export function getAllPosts(locale: Locale = DEFAULT_LOCALE): PostMeta[] {
  const dir = postsDir(locale)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mdx'))
    .map((f) => {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8')
      return matter(raw).data as PostMeta
    })
    .sort((a, b) => +new Date(b.date) - +new Date(a.date))
}

export function getPost(slug: string, locale: Locale = DEFAULT_LOCALE): PostMeta | undefined {
  return getAllPosts(locale).find((p) => p.slug === slug)
}

/** The text of an article without its frontmatter, or null when there is no such file. */
export function getPostContent(slug: string, locale: Locale = DEFAULT_LOCALE): string | null {
  const filePath = path.join(postsDir(locale), `${slug}.mdx`)
  if (!fs.existsSync(filePath)) return null
  return matter(fs.readFileSync(filePath, 'utf8')).content
}

/** The address of an article: `/blog/<slug>`, or `/es/blog/<slug>` for a Spanish one. */
export function postPath(slug: string, locale: Locale = DEFAULT_LOCALE): string {
  return `${localePath(locale, '/blog')}/${slug}`
}

/** "2026-12-25" the way each language writes it: "December 25, 2026", "25 de diciembre de 2026". */
export function formatPostDate(date: string, locale: Locale): string {
  return new Date(date).toLocaleDateString(LOCALE_INFO[locale].htmlLang, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
}
