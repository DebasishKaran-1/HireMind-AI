import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard";
import { RecruiterNav } from "@/components/recruiter-nav";

export default function WorkspacePage() {
  return <main className="app-shell">
    <RecruiterNav />
    <div className="app-content">
      <Suspense fallback={null}>
        <Dashboard />
      </Suspense>
    </div>
  </main>;
}
