"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { initialsOf, useUserJobs } from "@/lib/store";

type CompanyData = {
  companyName: string;
  slug: string;
  website?: string;
  category: string;
  tagline: string;
  description: string;
  accentColor: string;
  recruiterName: string;
  recruiterRole: string;
};

function displayWebsite(website: string) {
  return website.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

function readCompanyProfile(email: string | null | undefined): CompanyData | null {
  if (!email) return null;
  try {
    const raw = localStorage.getItem(`hiremind_profile_${email}`);
    return raw ? (JSON.parse(raw) as CompanyData) : null;
  } catch {
    return null;
  }
}

type Tab = "overview" | "jobs" | "team";

export function CompanyProfile() {
  const { data: session } = useSession();
  const email = session?.user?.email;
  const [profile, setProfile] = useState<CompanyData | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const jobs = useUserJobs(email);

  useEffect(() => {
    if (email) setProfile(readCompanyProfile(email));
  }, [email]);

  if (!profile) return <section className="panel" style={{ textAlign: "center", padding: "80px 20px" }}>
    <h2>No company profile yet</h2>
    <p className="muted">Complete onboarding to set up your company profile.</p>
    <Link href="/workspace?settings=open" className="home-cta" style={{ marginTop: 20, display: "inline-flex" }}>Go to settings <span>→</span></Link>
  </section>;

  const liveJobs = jobs?.filter(j => j.status === "Live") ?? [];
  const initials = profile.companyName.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase() || "CO";

  return <div className="cp-page">
    {/* Header banner */}
    <section className="cp-banner">
      <div className="cp-banner-inner">
        <div className="cp-logo" style={{ background: profile.accentColor || "#3b5fa0" }}>{initials}</div>
        <div className="cp-banner-info">
          <div className="cp-banner-top">
            <h1>{profile.companyName}</h1>
            <span className="cp-hiring-badge">● Actively Hiring</span>
          </div>
          <p className="cp-tagline">{profile.tagline || profile.description || "Building something great."}</p>
          <div className="cp-meta-tags">
            {profile.category && <span className="cp-tag">{profile.category}</span>}
            <span className="cp-tag">{liveJobs.length} open role{liveJobs.length !== 1 ? "s" : ""}</span>
          </div>
        </div>
      </div>
    </section>

    {/* Tabs */}
    <nav className="cp-tabs">
      <button type="button" className={tab === "overview" ? "cp-tab active" : "cp-tab"} onClick={() => setTab("overview")}>Overview</button>
      <button type="button" className={tab === "jobs" ? "cp-tab active" : "cp-tab"} onClick={() => setTab("jobs")}>Jobs <span className="cp-tab-count">{liveJobs.length}</span></button>
      <button type="button" className={tab === "team" ? "cp-tab active" : "cp-tab"} onClick={() => setTab("team")}>Team</button>
    </nav>

    {/* Content */}
    <div className="cp-body">
      {tab === "overview" && <>
        <div className="cp-main">
          <section className="cp-section">
            <h2>{profile.companyName} careers</h2>
            {profile.description && <p className="cp-desc">{profile.description}</p>}
            {!profile.description && <p className="cp-desc muted">No company description added yet. Update your profile in Settings to add one.</p>}
          </section>

          {liveJobs.length > 0 && <section className="cp-section">
            <div className="cp-section-head">
              <h3>Jobs</h3>
              <Link href="/workspace" className="text-link">View all jobs →</Link>
            </div>
            <div className="cp-job-list">
              {liveJobs.map(job => <Link key={job.id} href={`/workspace/jobs/${job.id}`} className="cp-job-row">
                <div>
                  <strong>{job.title}</strong>
                  <span className="cp-job-meta">{[job.employmentType, job.team, job.location].filter(Boolean).join(" · ") || "Remote"}</span>
                </div>
                <span className="cp-job-arrow">→</span>
              </Link>)}
            </div>
          </section>}

          <section className="cp-section">
            <h3>Founders</h3>
            <div className="cp-founder-card">
              <div className="cp-founder-avatar" style={{ background: profile.accentColor || "#3b5fa0" }}>
                {profile.recruiterName ? initialsOf(profile.recruiterName) : "?"}
              </div>
              <div>
                <strong>{profile.recruiterName || "—"}</strong>
                <span>{profile.recruiterRole || "Team member"}</span>
              </div>
            </div>
          </section>
        </div>

        <aside className="cp-sidebar">
          <p className="cp-sidebar-title">About {profile.companyName.toUpperCase()}</p>

          <div className="cp-sidebar-row">
            <dt>Website</dt>
            <dd>
              {profile.website
                ? <a href={profile.website} target="_blank" rel="noopener noreferrer">{displayWebsite(profile.website)}</a>
                : <Link href="/workspace?settings=open" className="cp-sidebar-add">Add website →</Link>}
            </dd>
          </div>

          {profile.category && <div className="cp-sidebar-row">
            <dt>Industry</dt>
            <dd>{profile.category}</dd>
          </div>}

          <div className="cp-sidebar-row">
            <dt>Company type</dt>
            <dd>Startup</dd>
          </div>

          <div className="cp-sidebar-row">
            <dt>Open roles</dt>
            <dd>{liveJobs.length}</dd>
          </div>

          <Link href="/workspace?settings=open" className="cp-edit-link">Edit profile →</Link>
        </aside>
      </>}

      {tab === "jobs" && <div className="cp-main cp-main-full">
        {liveJobs.length === 0
          ? <div className="empty-state">
              <h3>No open roles</h3>
              <p>Create a job and set it to Live to see it here.</p>
              <Link className="home-cta" href="/workspace/jobs/new">Create a job <span>→</span></Link>
            </div>
          : <div className="cp-job-list">
              {liveJobs.map(job => <Link key={job.id} href={`/workspace/jobs/${job.id}`} className="cp-job-row">
                <div>
                  <strong>{job.title}</strong>
                  <span className="cp-job-meta">{[job.employmentType, job.team, job.location].filter(Boolean).join(" · ") || "Remote"}</span>
                </div>
                <span className="cp-job-arrow">→</span>
              </Link>)}
            </div>}
      </div>}

      {tab === "team" && <div className="cp-main cp-main-full">
        <section className="cp-section">
          <h3>Team members</h3>
          <div className="cp-founder-card">
            <div className="cp-founder-avatar" style={{ background: profile.accentColor || "#3b5fa0" }}>
              {profile.recruiterName ? initialsOf(profile.recruiterName) : "?"}
            </div>
            <div>
              <strong>{profile.recruiterName || "—"}</strong>
              <span>{profile.recruiterRole || "Team member"}</span>
            </div>
          </div>
        </section>
      </div>}
    </div>
  </div>;
}
