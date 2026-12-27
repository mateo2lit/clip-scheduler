import { notFound } from "next/navigation";

export { metadata } from "../not-found";

/** Any other address under /es: shows es/not-found.tsx instead of the English one. */
export default function Page() {
  notFound();
}
