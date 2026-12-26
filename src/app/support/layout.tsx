import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Support",
  description: "Answers about connecting accounts, scheduling, billing and storage in Clip Dash, and how to reach us.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
