import { getAllPosts, postPath } from '@/lib/blog'
import type { MetadataRoute } from 'next'
import { DEFAULT_LOCALE, languageAlternates, LOCALES, localePath, TRANSLATED_PATHS } from '@/lib/i18n/locales'
import { PLATFORM_KEYS } from '@/lib/platformPages'

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://clipdash.org'

const absolute = (path: string) => (path === '/' ? BASE_URL : `${BASE_URL}${path}`)

/** The addresses of a translated page in every language, for its sitemap entry. */
const inEveryLanguage = (path: string) => ({
  languages: Object.fromEntries(Object.entries(languageAlternates(path)).map(([lang, href]) => [lang, absolute(href)])),
})

export default function sitemap(): MetadataRoute.Sitemap {
  // Each language has its own articles, so they have no language links.
  const blogEntries: MetadataRoute.Sitemap = LOCALES.flatMap((locale) =>
    getAllPosts(locale).map((post) => ({
      url: absolute(postPath(post.slug, locale)),
      lastModified: post.updated ?? post.date,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
  )

  const translatedEntries: MetadataRoute.Sitemap = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE).flatMap((locale) =>
    TRANSLATED_PATHS.map((path) => ({
      url: absolute(localePath(locale, path)),
      lastModified: new Date().toISOString(),
      changeFrequency: 'monthly' as const,
      priority: 0.8,
      alternates: inEveryLanguage(path),
    })),
  )

  return [
    {
      url: BASE_URL,
      lastModified: new Date().toISOString(),
      changeFrequency: 'weekly',
      priority: 1.0,
      alternates: inEveryLanguage('/'),
    },
    {
      url: `${BASE_URL}/blog`,
      lastModified: new Date().toISOString(),
      changeFrequency: 'weekly',
      priority: 0.9,
      alternates: inEveryLanguage('/blog'),
    },
    // Public platform landing pages ("schedule TikTok videos" etc.) rank for high-intent searches.
    {
      url: `${BASE_URL}/platforms`,
      lastModified: new Date().toISOString(),
      changeFrequency: 'monthly',
      priority: 0.9,
      alternates: inEveryLanguage('/platforms'),
    },
    ...PLATFORM_KEYS.map((platform) => ({
      url: `${BASE_URL}/platforms/${platform}`,
      lastModified: new Date().toISOString(),
      changeFrequency: 'monthly' as const,
      priority: 0.8,
      alternates: inEveryLanguage(`/platforms/${platform}`),
    })),
    ...translatedEntries,
    {
      url: `${BASE_URL}/privacy`,
      lastModified: new Date().toISOString(),
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${BASE_URL}/terms`,
      lastModified: new Date().toISOString(),
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    ...blogEntries,
  ]
}
