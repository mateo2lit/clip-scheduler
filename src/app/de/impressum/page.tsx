import { notFound } from "next/navigation";

export const metadata = { title: "Impressum" };

export default function Impressum() {
  const details = process.env.IMPRESSUM_PUBLIC_TEXT?.trim();
  if (!details) notFound();
  return (
    <main lang="de" className="mx-auto max-w-2xl px-6 py-16 text-white">
      <a href="/de" className="text-sm text-violet-300 underline">Clip Dash</a>
      <h1 className="my-8 text-3xl font-semibold">Impressum</h1>
      <div className="whitespace-pre-line break-words leading-7 text-white/85">{details}</div>
    </main>
  );
}
