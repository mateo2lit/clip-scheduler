import { blogPostRoute } from "@/components/public/routes/blogPost";

const route = blogPostRoute("pt");

export const generateStaticParams = route.generateStaticParams;
export const generateMetadata = route.generateMetadata;
export default route.Page;
