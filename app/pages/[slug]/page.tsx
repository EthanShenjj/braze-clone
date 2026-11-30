import { notFound } from "next/navigation";
import { getPublishedPage, landingPageHtml } from "@/lib/workspace-service";
import type { LandingQuestion } from "@/lib/landing-page-model";
import LandingPageForm from "../../ui/landing-page-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function PublishedLandingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = getPublishedPage(slug);
  if (!page) notFound();
  const html = landingPageHtml(String(page.data.html ?? ""));
  const questions = (page.survey?.data.questions ?? []) as LandingQuestion[];
  return <main style={{ maxWidth: 760, margin: "60px auto", padding: "32px 24px", background: "white", borderRadius: 8 }}>
    <div dangerouslySetInnerHTML={{ __html: html }}/>
    <LandingPageForm slug={slug} publicationId={typeof page.data.publicationId === "string" ? page.data.publicationId : undefined} collectEmail={Boolean(page.data.collectEmail)} buttonLabel={String(page.data.buttonLabel || "Submit")} questions={questions}/>
  </main>;
}
