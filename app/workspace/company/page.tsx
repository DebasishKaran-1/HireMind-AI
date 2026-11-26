import { CompanyProfile } from "@/components/company-profile";
import { RecruiterNav } from "@/components/recruiter-nav";

export default function CompanyPage() {
  return <main className="app-shell">
    <RecruiterNav />
    <div className="app-content"><CompanyProfile /></div>
  </main>;
}
