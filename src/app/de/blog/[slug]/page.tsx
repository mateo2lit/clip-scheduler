import { blogPostRoute } from "@/components/public/routes/blogPost";

const route = blogPostRoute("de");

export const generateStaticParams = route.generateStaticParams;
export const generateMetadata = route.generateMetadata;
export default route.Page;
