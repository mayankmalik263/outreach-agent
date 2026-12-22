// Public sample page: a free result Mayank made for one business, from public or made-up data.
// No sign-in. Each visit counts one view, so the dashboard shows who opened the sample.
// Visits by the signed-in owner do not count.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Markdown } from "@/components/markdown";
import { viewSample } from "@/lib/samples";
import { readSession, SESSION_COOKIE } from "@/lib/session";

export const metadata: Metadata = { title: "Sample", robots: { index: false, follow: false } };

async function SampleBody({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // The session check reads the clock, so this part runs at request time only.
  await connection();
  const owner = readSession((await cookies()).get(SESSION_COOKIE)?.value) !== null;
  const sample = await viewSample(slug, !owner);
  if (!sample) notFound();
  return (
    <article className="rounded-[30px] bg-card px-6 py-9 shadow-dune sm:px-12">
      <h1 className="text-[38px] leading-tight font-normal tracking-[-0.03em] text-balance">{sample.title}</h1>
      <p className="mt-2 text-sm text-muted">A free sample, made from your public pages or made-up data.</p>
      <div className="mt-6 border-t border-line-soft pt-2 text-[16px] leading-relaxed">
        <Markdown source={sample.content} />
      </div>
      <footer className="mt-12 border-t border-line pt-4 text-sm text-muted">
        Made by {process.env.SENDER_NAME || "Mayank Malik"} from public information. Reply to the email to get the full version.
      </footer>
    </article>
  );
}

export default function SamplePage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:py-16">
      <Suspense fallback={<p className="text-sm text-muted">Loading the sample…</p>}>
        <SampleBody params={params} />
      </Suspense>
    </main>
  );
}
