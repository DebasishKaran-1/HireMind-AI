import { CandidateDetail } from "@/components/candidate-detail";
import { RecruiterNav } from "@/components/recruiter-nav";

export default async function CandidatePage({ params }: { params: Promise<{ candidateId: string }> }) {
  const { candidateId } = await params;
  return <main className="app-shell">
    <RecruiterNav />
    <div className="app-content"><CandidateDetail candidateId={candidateId} /></div>
  </main>;
}
