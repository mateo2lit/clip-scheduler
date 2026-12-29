import "./studio.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "AI Clips" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
