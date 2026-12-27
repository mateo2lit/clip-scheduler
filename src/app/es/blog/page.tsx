import { blogRoute } from "@/components/public/routes/blog";

const route = blogRoute("es");

export const metadata = route.metadata;
export default route.Page;
