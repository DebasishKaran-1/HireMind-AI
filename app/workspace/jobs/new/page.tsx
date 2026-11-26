import { JobForm } from "@/components/job-form";
import { RecruiterNav } from "@/components/recruiter-nav";

export default function NewJobPage() {
  return <main className="app-shell">
    <RecruiterNav />
    <div className="narrow-content">
      <p className="eyebrow">New role</p>
      <h1>Create a job</h1>
      <p className="page-intro">Start with the essentials. Requirements can be reviewed before publishing when an API is connected.</p>
      <JobForm />
    </div>
  </main>;
}
