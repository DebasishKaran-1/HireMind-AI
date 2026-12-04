"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { initialsOf, useUserJobs } from "@/lib/store";
import { useSession } from "next-auth/react";
import { useJobApplications } from "@/lib/use-applications";
import { api } from "@/lib/api";
import type { ApplicationSummary, Decision, EvidenceStrength } from "@/lib/types";

type SortKey = "recent" | "score" | "name";
type StrengthFilter = "all" | EvidenceStrength;

const STRENGTH_LABEL: Record<EvidenceStrength, string> = {
  strong: "Strong evidence",
  some_gaps: "Some gaps",
  limited: "Limited evidence",
};

const DECISION_LABEL: Record<Exclude<Decision, null>, string> = {
  shortlist: "Shortlist",
  next_interview: "Next interview",
  keep_under_review: "Keep under review",
  reject: "Reject",
};

function relativeDate(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

function interviewLabel(status: ApplicationSummary["interviewStatus"]) {
  if (status === "completed") return "Interview done";
  if (status === "in_progress") return "Interview in progress";
  return "Not interviewed yet";
}

export function JobDetail({ jobId }: { jobId: string }) {
  const { data: session } = useSession();
  const jobs = useUserJobs(session?.user?.email);
  const job = jobs?.find((item) => item.id === jobId || item.slug === jobId) ?? null;

  const { rows, error, refresh } = useJobApplications(job?.slug);

  const [query, setQuery] = useState("");
  const [strength, setStrength] = useState<StrengthFilter>("all");
  const [sort, setSort] = useState<SortKey>("score");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const list = rows ?? [];
    const match = (item: ApplicationSummary) =>
      (strength === "all" || item.evidenceStrength === strength)
      && item.candidateName.toLowerCase().includes(query.trim().toLowerCase());
    const next = list.filter(match);
    if (sort === "score") next.sort((a, b) => (b.overallScore ?? -1) - (a.overallScore ?? -1));
    else if (sort === "name") next.sort((a, b) => a.candidateName.localeCompare(b.candidateName));
    else next.sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime());
    return next;
  }, [rows, strength, query, sort]);

  const stats = useMemo(() => {
    const list = rows ?? [];
    return {
      total: list.length,
      // "Next interview" means another round is pending, so it's still part of
      // the interview pipeline even though this AI interview session is done.
      inProgress: list.filter((item) => item.interviewStatus === "in_progress" || item.decision === "next_interview").length,
      // "Keep under review" is explicitly unresolved — still awaiting a final
      // call. Only shortlist/reject are settled enough to drop from the count.
      ready: list.filter((item) => item.interviewStatus === "completed" && (!item.decision || item.decision === "keep_under_review")).length,
    };
  }, [rows]);

  function toggle(applicationId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(applicationId)) next.delete(applicationId); else next.add(applicationId);
      return next;
    });
  }

  function toggleAll() {
    setSelected((current) => current.size === filtered.length && filtered.length > 0 ? new Set() : new Set(filtered.map((item) => item.applicationId)));
  }

  async function bulk(decision: Exclude<Decision, null>) {
    if (selected.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    const ids = Array.from(selected);
    try {
      await Promise.all(ids.map((id) => api.setDecision(id, decision)));
      setToast(`${ids.length} candidate${ids.length === 1 ? "" : "s"} marked ${DECISION_LABEL[decision].toLowerCase()}.`);
      setSelected(new Set());
      await refresh();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not update decisions.");
    } finally {
      setBulkBusy(false);
      window.setTimeout(() => setToast(null), 3200);
    }
  }

  if (jobs === null) return <p className="muted">Loading role…</p>;
  if (!job) return <section className="empty-state">
    <h2>This role no longer exists</h2>
    <p>It may have been removed from this browser&rsquo;s workspace.</p>
    <Link className="button" href="/workspace">Back to workspace <span>→</span></Link>
  </section>;

  const link = `/jobs/${job.slug}`;
  const allSelected = filtered.length > 0 && selected.size === filtered.length;

  return <>
    <Link href="/workspace" className="back-link">← All jobs</Link>

    <section className="job-header">
      <div className="job-header-text">
        <div className="job-header-top">
          <span className={`status ${job.status === "Live" ? "status-live" : ""}`}>{job.status}</span>
          <span className="muted small">Posted {relativeDate(job.createdAt)}</span>
        </div>
        <h1>{job.title}</h1>
        <p className="muted">{[job.team, job.location, job.employmentType].filter(Boolean).join(" · ")}</p>
      </div>
      {job.status === "Live" && <Link className="button ghost" href={link}>View application page <span>↗</span></Link>}
    </section>

    <section className="stat-row" aria-label="Role summary">
      <div><small>Applicants</small><strong>{rows ? stats.total : "—"}</strong><span>{rows ? (stats.total ? "Total who applied" : "None yet") : " "}</span></div>
      <div><small>In interview</small><strong>{rows ? stats.inProgress : "—"}</strong><span>{rows ? (stats.inProgress ? "Live sessions" : "Nothing in progress") : " "}</span></div>
      <div><small>Ready for review</small><strong>{rows ? stats.ready : "—"}</strong><span>{rows ? (stats.ready ? "Interview done, awaiting you" : "Nothing waiting") : " "}</span></div>
    </section>

    <section className="panel">
      <p className="eyebrow">Role brief</p>
      <p className="role-summary">{job.description}</p>
      {job.requiredSkills.length > 0 && <>
        <h3>Required evidence areas</h3>
        <div className="tag-row">{job.requiredSkills.map((skill) => <span className="tag" key={skill}>{skill}</span>)}</div>
      </>}
    </section>

    <section className="panel candidates-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Candidates</p>
          <h2>Applicants for this role</h2>
          {sort === "score" && <p className="muted small">Ranked by interview score, highest first &mdash; updates automatically as interviews finish.</p>}
        </div>
      </div>

      <div className="toolbar" role="toolbar" aria-label="Candidate list controls">
        <input className="toolbar-search" aria-label="Search candidates by name" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name" />
        <div className="toolbar-group">
          <label className="toolbar-field">
            <span>Evidence</span>
            <select value={strength} onChange={(event) => setStrength(event.target.value as StrengthFilter)}>
              <option value="all">All</option>
              <option value="strong">Strong</option>
              <option value="some_gaps">Some gaps</option>
              <option value="limited">Limited</option>
            </select>
          </label>
          <label className="toolbar-field">
            <span>Sort</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
              <option value="recent">Most recent</option>
              <option value="score">Score (high → low)</option>
              <option value="name">Name (A → Z)</option>
            </select>
          </label>
        </div>
        <div className="bulk-actions">
          <button type="button" className="ghost-button" disabled={selected.size === 0 || bulkBusy} onClick={() => void bulk("shortlist")}>Shortlist ({selected.size})</button>
          <button type="button" className="ghost-button danger" disabled={selected.size === 0 || bulkBusy} onClick={() => void bulk("reject")}>Reject ({selected.size})</button>
        </div>
      </div>

      <p className="toolbar-footnote">Bulk actions write a decision to the backend for each selected candidate. Open a candidate to see the evidence before deciding at scale.</p>

      {toast && <p className="toolbar-toast" role="status">{toast}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      {rows === null
        ? <p className="panel-loading">Loading candidates…</p>
        : rows.length === 0
          ? <div className="empty-state">
              <h3>No applicants yet</h3>
              <p>{job.status === "Live" ? "Share the application link above and candidates will appear here." : "Publish this role to start receiving applications."}</p>
              <code>{link}</code>
            </div>
          : <div className="candidate-grid">
              <div className="candidate-grid-header">
                <label className="checkbox-cell" aria-label="Select all"><input type="checkbox" checked={allSelected} onChange={toggleAll} /></label>
                <span>Candidate</span>
                <span>Evidence</span>
                <span>Score</span>
                <span>Status</span>
                <span />
              </div>
              {filtered.map((item, index) => {
                const checked = selected.has(item.applicationId);
                return <div key={item.applicationId} className={`candidate-grid-row${checked ? " selected" : ""}`}>
                  <label className="checkbox-cell" aria-label={`Select ${item.candidateName}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(item.applicationId)} />
                  </label>
                  <Link href={`/workspace/candidates/${item.applicationId}`} className="person-link">
                    {sort === "score" && <span className="candidate-rank" aria-label={`Rank ${index + 1}`}>{index + 1}</span>}
                    <span className="avatar">{initialsOf(item.candidateName)}</span>
                    <span>
                      <strong>{item.candidateName}</strong>
                      <small>Applied {relativeDate(item.appliedAt)}</small>
                    </span>
                  </Link>
                  <span className={`evidence-pill evidence-${item.evidenceStrength}`}>{STRENGTH_LABEL[item.evidenceStrength]}</span>
                  <span className="score-cell">{item.overallScore == null ? <i className="muted small">—</i> : <b>{item.overallScore}</b>}</span>
                  <span className="status-cell">
                    <i className="status-dot-inline" />{interviewLabel(item.interviewStatus)}
                    {item.decision && <em className={`decision-tag decision-${item.decision}`}>{DECISION_LABEL[item.decision]}</em>}
                  </span>
                  <Link href={`/workspace/candidates/${item.applicationId}`} className="row-chevron" aria-label={`Open ${item.candidateName}`}>→</Link>
                </div>;
              })}
              {filtered.length === 0 && <p className="table-empty">No candidates match these filters.</p>}
            </div>}
    </section>
  </>;
}
