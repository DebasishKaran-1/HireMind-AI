"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { initialsOf, useUserJobs } from "@/lib/store";
import { useAllApplications } from "@/lib/use-applications";
import { OnboardingFlow } from "@/components/onboarding-flow";
import type { EvidenceStrength, InterviewStatus } from "@/lib/types";

type StageFilter = "All" | InterviewStatus;

const STAGE_LABEL: Record<InterviewStatus, string> = {
  not_started: "New",
  in_progress: "Interviewing",
  completed: "Ready for review",
};

const STRENGTH_LABEL: Record<EvidenceStrength, string> = {
  strong: "Strong evidence",
  some_gaps: "Some gaps",
  limited: "Limited evidence",
};

function relativeDate(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function useOnboardingState(email: string | null | undefined) {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  useEffect(() => {
    if (!email) return;
    setOnboarded(localStorage.getItem(`hiremind_onboarding_${email}`) === "done");
  }, [email]);
  return { onboarded, markDone: () => setOnboarded(true) };
}

function readProfileFields(email: string | null | undefined) {
  if (!email) return { recruiterName: "", companyName: "" };
  try {
    const raw = localStorage.getItem(`hiremind_profile_${email}`);
    if (!raw) return { recruiterName: "", companyName: "" };
    const profile = JSON.parse(raw) as { recruiterName?: string; companyName?: string };
    return { recruiterName: profile.recruiterName ?? "", companyName: profile.companyName ?? "" };
  } catch {
    return { recruiterName: "", companyName: "" };
  }
}

export function Dashboard() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StageFilter>("All");
  const { data: session, status: authStatus } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const settingsOpen = searchParams.get("settings") === "open";
  const email = session?.user?.email;
  const { onboarded, markDone } = useOnboardingState(email);
  const jobs = useUserJobs(email);
  const { rows: applicants, error } = useAllApplications(jobs);
  const loading = jobs === null || applicants === null;

  useEffect(() => {
    if (authStatus === "unauthenticated") router.replace("/");
  }, [authStatus, router]);

  const metrics = useMemo(() => {
    if (!jobs || !applicants) return null;
    return {
      live: jobs.filter((job) => job.status === "Live").length,
      drafts: jobs.filter((job) => job.status === "Draft").length,
      applicants: applicants.length,
      // "Next interview" means another round is pending, so it's still part of
      // the interview pipeline even though this AI interview session is done.
      interviewing: applicants.filter((item) => item.interviewStatus === "in_progress" || item.decision === "next_interview").length,
      // "Keep under review" is explicitly unresolved — still awaiting a final
      // call. Only shortlist/reject are settled enough to drop from the count.
      ready: applicants.filter((item) => item.interviewStatus === "completed" && (!item.decision || item.decision === "keep_under_review")).length,
    };
  }, [jobs, applicants]);

  const shown = useMemo(() => (applicants ?? []).filter((item) =>
    (filter === "All" || item.interviewStatus === filter)
    && item.candidateName.toLowerCase().includes(query.toLowerCase())
  ), [applicants, filter, query]);

  if (authStatus === "loading" || onboarded === null) return null;

  if (onboarded === false || settingsOpen) {
    return (
      <OnboardingFlow
        onComplete={() => {
          markDone();
          if (settingsOpen) router.replace("/workspace");
        }}
        userEmail={email ?? ""}
        userName={session?.user?.name ?? ""}
      />
    );
  }

  const { recruiterName, companyName } = readProfileFields(email);
  const recruiterFirstName = (recruiterName || session?.user?.name || "").split(" ")[0];
  const jobTitle = (id: string) => jobs?.find((job) => job.id === id)?.title ?? "Role removed";

  return <>
    <section className="home-hero">
      <div>
        <p className="eyebrow">{companyName ? `${companyName} · Recruiter workspace` : "Recruiter workspace"}</p>
        <h1>Good morning{recruiterFirstName ? `, ${recruiterFirstName}` : ""}.</h1>
        <p>Keep the process moving without losing the detail that matters.</p>
      </div>
      <Link className="home-cta" href="/workspace/jobs/new">Create a job <span>→</span></Link>
    </section>

    {error && <p className="form-error" role="alert">{error}</p>}

    <section className="metrics" aria-label="Hiring overview">
      <div><small>Open roles</small><strong>{metrics ? metrics.live : "—"}</strong><span>{metrics ? (metrics.drafts ? `${metrics.drafts} draft${metrics.drafts > 1 ? "s" : ""} waiting` : "No drafts") : " "}</span></div>
      <div><small>Applicants</small><strong>{metrics ? metrics.applicants : "—"}</strong><span>{metrics ? (metrics.applicants ? "Across all roles" : "None yet") : " "}</span></div>
      <div><small>In interview</small><strong>{metrics ? metrics.interviewing : "—"}</strong><span>{metrics ? (metrics.interviewing ? "In progress" : "None in progress") : " "}</span></div>
      <div><small>Ready for review</small><strong>{metrics ? metrics.ready : "—"}</strong><span>{metrics ? (metrics.ready ? "Waiting on you" : "Nothing waiting") : " "}</span></div>
    </section>

    <section className="panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Jobs</p><h2>Current openings</h2></div>
        {!loading && jobs.length > 0 && <Link href="/workspace/jobs/new" className="text-link">New job →</Link>}
      </div>
      {loading ? <p className="panel-loading">Loading your workspace…</p>
        : jobs.length === 0
          ? <div className="empty-state">
              <h3>No roles yet</h3>
              <p>Create your first job to start collecting applications. Nothing is pre-filled — this workspace only shows roles you define.</p>
              <Link className="home-cta" href="/workspace/jobs/new">Create a job <span>→</span></Link>
            </div>
          : <div className="job-list">{jobs.map((job) => <Link key={job.id} href={`/workspace/jobs/${job.id}`} className="job-row">
              <div><strong>{job.title}</strong><span>{[job.team, job.location].filter(Boolean).join(" · ") || "No team or location set"}</span></div>
              <div className="tag-row">
                <span className={`status ${job.status === "Live" ? "status-live" : ""}`}>{job.status}</span>
                <span>{(() => { const n = (applicants ?? []).filter((item) => item.jobId === job.id).length; return `${n} applicant${n === 1 ? "" : "s"}`; })()}</span>
                <b>→</b>
              </div>
            </Link>)}</div>}
    </section>

    <section className="panel">
      <div className="panel-heading candidate-heading">
        <div><p className="eyebrow">Candidates</p><h2>Needs your attention</h2></div>
        {!loading && (applicants?.length ?? 0) > 0 && <input aria-label="Search candidates" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search candidates" />}
      </div>
      {loading ? <p className="panel-loading">Loading…</p>
        : (applicants?.length ?? 0) === 0
          ? <div className="empty-state">
              <h3>No applicants yet</h3>
              <p>{jobs.length === 0
                ? "Once a role is live, share its application link and candidates will appear here."
                : "Share a role's application link from its detail page. Candidates who apply will appear here."}</p>
            </div>
          : <>
              <div className="filter-row">
                {(["All", "not_started", "in_progress", "completed"] as const).map((item) => <button key={item} type="button" className={filter === item ? "filter active" : "filter"} onClick={() => setFilter(item)}>
                  {item === "All" ? "All" : STAGE_LABEL[item]}
                </button>)}
              </div>
              <div className="candidate-table">
                <div className="table-header"><span>Candidate</span><span>Stage</span><span>Evidence</span><span /></div>
                {shown.map((item) => <Link href={`/workspace/candidates/${item.applicationId}`} className="candidate-row" key={item.applicationId}>
                  <div className="person"><span className="avatar">{initialsOf(item.candidateName)}</span><span><strong>{item.candidateName}</strong><small>{jobTitle(item.jobId)} · Applied {relativeDate(item.appliedAt).toLowerCase()}</small></span></div>
                  <span><i className="status-dot-inline" />{STAGE_LABEL[item.interviewStatus]}</span>
                  <span className={`evidence-pill evidence-${item.evidenceStrength}`}>{STRENGTH_LABEL[item.evidenceStrength]}</span>
                  <b>→</b>
                </Link>)}
                {shown.length === 0 && <p className="table-empty">No candidates match this view.</p>}
              </div>
            </>}
    </section>
  </>;
}
