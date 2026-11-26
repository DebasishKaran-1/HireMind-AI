import { CandidateFlow } from "@/components/candidate-flow";
import { BrandBack } from "@/components/brand-back";

export default async function ApplyPage({ params }: { params: Promise<{ jobSlug: string }> }) {
  const { jobSlug } = await params;
  return <main className="candidate-shell">
    <header><BrandBack className="brand" fallbackHref="/" /><span>Application</span></header>
    <CandidateFlow jobSlug={jobSlug} />
    <footer>HireMind AI. Your application is reviewed by people after a conversation with Kira.</footer>
  </main>;
}
