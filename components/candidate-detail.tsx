"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { initialsOf } from "@/lib/store";
import type { Confidence, Decision, EvaluationPayload } from "@/lib/types";

/**
 * Evidence-first candidate evaluation page.
 *
 * Reads the whole payload from `/api/applications/:applicationId/evaluation`
 * so every number, requirement note and evidence line is backed by what the
 * engine actually recorded. Writes decisions via the same endpoint used by
 * bulk actions on the job page, so the two surfaces stay consistent.
 */

const DECISION_LABEL: Record<Exclude<Decision, null>, string> = {
  shortlist: "Shortlist",
  next_interview: "Next interview",
  keep_under_review: "Keep under review",
  reject: "Reject",
};

const CONFIDENCE_LABEL: Record<Confidence, string> = {
  demonstrated: "Demonstrated",
  inferred: "Inferred",
  unverified: "Unverified",
};

const AUTHENTICITY_FLAG_LABEL: Record<string, string> = {
  pasted: "Pasted",
  fast_typing: "Typed very fast",
  instant: "Appeared instantly",
};

function strengthLabel(score: number | null) {
  if (score == null) return "Interview not completed";
  if (score >= 75) return "Strong evidence";
  if (score >= 50) return "Some gaps";
  return "Limited evidence";
}

function formatDate(iso: string) {
  try { return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); } catch { return iso; }
}

export function CandidateDetail({ candidateId }: { candidateId: string }) {
  const [payload, setPayload] = useState<EvaluationPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<Decision>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const noteSynced = useRef(false);

  const load = useMemo(() => async () => {
    try {
      const data = await api.getEvaluation(candidateId);
      setPayload(data);
      setError(null);
      if (!noteSynced.current) { setNote(data.privateNote ?? ""); noteSynced.current = true; }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("Failed to fetch") || msg.includes("NetworkError")
        ? "The backend server is not running. Start it to view candidate details."
        : msg || "Could not reach the backend.");
    }
  }, [candidateId]);

  useEffect(() => { void load(); }, [load]);

  async function decide(decision: Exclude<Decision, null>) {
    if (saving) return;
    setSaving(decision);
    try {
      await api.setDecision(candidateId, decision, note.trim() ? note.trim() : null);
      setToast(`Saved: ${DECISION_LABEL[decision]}`);
      await load();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not save the decision.");
    } finally {
      setSaving(null);
      window.setTimeout(() => setToast(null), 2600);
    }
  }

  if (error) return <>
    <Link href="/workspace" className="back-link">← Back to workspace</Link>
    <section className="empty-state">
      <h2>Candidate unavailable</h2>
      <p>{error}</p>
    </section>
  </>;

  if (!payload) return <p className="muted">Loading candidate…</p>;

  const { candidate, job, appliedAt, overall, competencies, resumeExtract, requirementMatches, transcript, strengths, gaps, interviewDurationMinutes, decision } = payload;
  const answered = transcript.filter((item) => item.role === "candidate").length;
  const maxScore = 100;

  return <>
    <Link href={`/workspace/jobs/${job.slug}`} className="back-link">← Back to {job.title}</Link>

    {/* A — Candidate overview with facts strip */}
    <section className="eval-overview">
      <div className="eval-overview-head">
        <div className="avatar large">{initialsOf(candidate.name)}</div>
        <div>
          <p className="eyebrow">Candidate</p>
          <h1>{candidate.name}</h1>
          <p className="muted">{candidate.email}</p>
        </div>
        {decision && <span className={`decision-tag decision-${decision}`}>{DECISION_LABEL[decision]}</span>}
      </div>
      <dl className="facts-strip">
        <div><dt>Role</dt><dd>{job.title}</dd></div>
        <div><dt>Team</dt><dd>{[job.team, job.location].filter(Boolean).join(" · ") || "—"}</dd></div>
        <div><dt>Applied</dt><dd>{formatDate(appliedAt)}</dd></div>
        <div><dt>Résumé</dt><dd>{candidate.resumeName || "—"}</dd></div>
        <div><dt>Interview</dt><dd>{answered === 0 ? "Not started" : interviewDurationMinutes ? `${answered} answers · ${interviewDurationMinutes} min` : `${answered} answers recorded`}</dd></div>
        <div><dt>Notice period</dt><dd>{candidate.noticePeriod || "—"}</dd></div>
        <div><dt>LinkedIn / portfolio</dt><dd>{candidate.linkedinUrl ? <a className="text-link" href={/^https?:\/\//i.test(candidate.linkedinUrl) ? candidate.linkedinUrl : `https://${candidate.linkedinUrl}`} target="_blank" rel="noopener noreferrer">{candidate.linkedinUrl}</a> : "—"}</dd></div>
      </dl>
      {candidate.motivation && <p className="candidate-motivation">&ldquo;{candidate.motivation}&rdquo;</p>}
    </section>

    {/* B — HireMind AI assessment */}
    <section className="panel eval-panel">
      <p className="eyebrow">HireMind AI assessment</p>
      <div className="assessment-row">
        <div className="composite">
          <div className="composite-score">{overall.score == null ? "—" : overall.score}</div>
          <div className="composite-meta">
            <strong>{strengthLabel(overall.score)}</strong>
            <span className="muted small">{overall.label}</span>
            <p className="muted small assessment-note">Composite is the mean of competency scores that have at least one answer. Competencies without a signal are left blank, not zeroed.</p>
          </div>
        </div>
        <ul className="competencies">
          {competencies.map((comp) => {
            const width = comp.score == null ? 0 : Math.max(0, Math.min(100, comp.score));
            return <li key={comp.tag}>
              <div className="comp-head">
                <span>{comp.label}</span>
                <b>{comp.score == null ? "—" : `${comp.score} / ${maxScore}`}</b>
              </div>
              <div className="comp-bar" aria-hidden="true"><i style={{ width: `${width}%` }} /></div>
              <small className="muted">{comp.answersConsidered === 0 ? "No answers tagged this area" : comp.answersConsidered === 1 ? "1 answer considered" : `${comp.answersConsidered} answers considered`}</small>
            </li>;
          })}
        </ul>
      </div>
    </section>

    {/* C — Résumé intelligence */}
    <section className="panel eval-panel">
      <p className="eyebrow">Résumé intelligence</p>
      <h2>What the parser found</h2>
      <div className="resume-extract">
        <div><dt>Experience</dt><dd>{resumeExtract.experience || <span className="muted">Not detected in the file.</span>}</dd></div>
        <div><dt>Education</dt><dd>{resumeExtract.education || <span className="muted">Not detected in the file.</span>}</dd></div>
        <div><dt>Skills</dt><dd>{resumeExtract.skills.length ? <div className="tag-row">{resumeExtract.skills.map((skill) => <span className="tag" key={skill}>{skill}</span>)}</div> : <span className="muted">No skills matched the engine&rsquo;s vocabulary.</span>}</dd></div>
        {resumeExtract.projects.length > 0 && <div><dt>Projects</dt><dd><ul className="bullet-list">{resumeExtract.projects.map((entry, index) => <li key={index}>{entry}</li>)}</ul></dd></div>}
        {resumeExtract.achievements.length > 0 && <div><dt>Achievements</dt><dd><ul className="bullet-list">{resumeExtract.achievements.map((entry, index) => <li key={index}>{entry}</li>)}</ul></dd></div>}
      </div>

      <h3 className="req-map-heading">Requirement mapping</h3>
      <div className="req-map">
        <div className="req-map-head"><span>Requirement</span><span>In the résumé</span><span>Assessment</span><span>To verify</span></div>
        {requirementMatches.map((row) => <div className="req-map-row" key={row.requirement}>
          <span className="req-cell"><b>{row.requirement}</b></span>
          <span className="muted">{row.resumeEvidence || <i>Not seen</i>}</span>
          <span>{row.assessment}</span>
          <span className="muted">{row.toVerify || "—"}</span>
        </div>)}
        {requirementMatches.length === 0 && <p className="muted small">No required skills defined for this role.</p>}
      </div>
    </section>

    {/* D — AI interview transcript */}
    <section className="panel eval-panel">
      <p className="eyebrow">AI interview</p>
      <h2>{answered === 0 ? "Interview not started" : `Transcript · ${answered} answer${answered === 1 ? "" : "s"}`}</h2>
      {transcript.length === 0
        ? <p className="muted">Nothing recorded yet.</p>
        : <div className="eval-transcript">{transcript.map((turn) => <article key={turn.id} className={`eval-turn eval-turn-${turn.role}`}>
            <div className="eval-turn-head">
              <span>{turn.role === "hiro" ? "Kira" : candidate.name}</span>
              {turn.role === "hiro" && turn.questionTag && <em className={`q-tag q-${turn.questionTag}`}>{turn.questionTag.replace("_", " ")}</em>}
              {turn.role === "candidate" && turn.authenticity?.flags?.map((flag) => <em key={flag} className="q-tag authenticity-flag" title={`Pasted ratio ${Math.round(turn.authenticity!.pastedRatio * 100)}%${turn.authenticity!.wpm != null ? `, ~${turn.authenticity!.wpm} wpm` : ""}`}>{AUTHENTICITY_FLAG_LABEL[flag] ?? flag}</em>)}
            </div>
            <p>{turn.text}</p>
            {turn.role === "hiro" && turn.basedOn && <p className={`kira-based-on${turn.basedOn === "Resume could not be parsed" ? " kira-based-on-alert" : ""}`}>Based on: {turn.basedOn}</p>}
          </article>)}</div>}
    </section>

    {/* E — Strengths and gaps */}
    <section className="panel eval-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Evidence</p><h2>Strengths and gaps</h2></div>
      </div>
      <div className="evidence-two-col">
        <div>
          <h3 className="evidence-col-title">Strengths</h3>
          {strengths.length === 0
            ? <p className="muted small">No positive signal above the threshold yet.</p>
            : <ul className="evidence-list">{strengths.map((item) => <li key={item.id}>
                <div className="evidence-top"><span>{item.text}</span><em className={`confidence confidence-${item.confidence}`}>{CONFIDENCE_LABEL[item.confidence]}</em></div>
                {item.transcriptTurnId && <small className="muted">From answer #{(transcript.find((t) => t.id === item.transcriptTurnId)?.index ?? 0) + 1}</small>}
              </li>)}</ul>}
        </div>
        <div>
          <h3 className="evidence-col-title">Gaps</h3>
          {gaps.length === 0
            ? <p className="muted small">No gaps surfaced by the engine. A strong signal means the engine did not mark this answer as under-evidenced, not that the recruiter should skip verifying.</p>
            : <ul className="evidence-list">{gaps.map((item) => <li key={item.id}>
                <div className="evidence-top"><span>{item.text}</span><em className={`confidence confidence-${item.confidence}`}>{CONFIDENCE_LABEL[item.confidence]}</em></div>
                {item.transcriptTurnId && <small className="muted">From answer #{(transcript.find((t) => t.id === item.transcriptTurnId)?.index ?? 0) + 1}</small>}
              </li>)}</ul>}
        </div>
      </div>
    </section>

    {/* F — Recruiter decision panel */}
    <section className="panel eval-panel decision-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Decision</p><h2>Record your call</h2></div>
        {toast && <span className="toolbar-toast decision-toast">{toast}</span>}
      </div>
      <label className="note-field">
        <span>Private note (only recruiters on this role see this)</span>
        <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="What changed your mind, who you talked to, what you want to ask next round" />
      </label>
      <div className="decision-row">
        {(["shortlist", "next_interview", "keep_under_review", "reject"] as const).map((item) => <button
          key={item}
          type="button"
          className={`decision-button decision-${item}${decision === item ? " active" : ""}`}
          disabled={saving !== null}
          onClick={() => void decide(item)}
        >
          {saving === item ? "Saving…" : DECISION_LABEL[item]}
        </button>)}
      </div>
      <p className="muted small decision-footnote">Decisions and notes write to the backend immediately. Bulk actions on the job page use the same endpoint, so they stay in sync.</p>
    </section>
  </>;
}
