import { blogPostImageRoute } from '@/components/public/routes/blogPostImage'
import { SHARE_IMAGE_SIZE } from '@/components/public/shareImage'

export const runtime = 'nodejs'

const route = blogPostImageRoute('fr')

export const size = SHARE_IMAGE_SIZE
export const alt = route.alt
export const contentType = 'image/png'
export const generateStaticParams = route.generateStaticParams
export default route.Image
