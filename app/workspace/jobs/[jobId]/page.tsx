import { JobDetail } from "@/components/job-detail";
import { RecruiterNav } from "@/components/recruiter-nav";

export default async function JobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  return <main className="app-shell">
    <RecruiterNav />
    <div className="app-content"><JobDetail jobId={jobId} /></div>
  </main>;
}
