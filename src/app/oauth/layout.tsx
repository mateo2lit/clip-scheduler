import type { Metadata } from "next";

// `absolute`: the root layout's title template would otherwise add a second "— Clip Dash".
export const metadata: Metadata = {
  title: { absolute: "Connect an AI app · Clip Dash" },
  robots: { index: false, follow: false },
};

export default function ConnectAppLayout({ children }: { children: React.ReactNode }) {
  return children;
}
