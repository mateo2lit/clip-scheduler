import { SHARE_IMAGE_SIZE, shareImage } from '@/components/public/shareImage'
import { site } from '@/lib/i18n/messages/es/site'

export const runtime = 'edge'

export const size = SHARE_IMAGE_SIZE
export const alt = site.shareImageAlt
export const contentType = 'image/png'

export default function OGImage() {
  return shareImage(site.shareImageTagline)
}
