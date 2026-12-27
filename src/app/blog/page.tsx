import { blogRoute } from "@/components/public/routes/blog";

const route = blogRoute("en");

export const metadata = route.metadata;
export default route.Page;
