import { platformRoute } from "@/components/public/routes/platform";

const route = platformRoute("en");

export const generateStaticParams = route.generateStaticParams;
export const generateMetadata = route.generateMetadata;
export default route.Page;
