"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { KiraChat } from "@/components/kira-chat";
import type { ChatMessage, Job } from "@/lib/types";

type Stage = "apply" | "analysing" | "interview" | "complete";

const MIN_ANALYSIS_MS = 1800;
const RESUME_FLAG = "hiremind.interviewInFlight";

/** Fetches the public, unauthenticated job record behind /jobs/[slug] — anyone with the
 *  link can load this, including a recruiter's own incognito tab or a candidate who has
 *  never signed in. undefined = still loading, null = no such live role. */
function usePublicJob(jobSlug: string) {
  const [job, setJob] = useState<Job | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setJob(undefined);
    fetch(`/api/public/jobs/${encodeURIComponent(jobSlug)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled) setJob(data); })
      .catch(() => { if (!cancelled) setJob(null); });
    return () => { cancelled = true; };
  }, [jobSlug]);

  return job;
}

export function CandidateFlow({ jobSlug }: { jobSlug: string }) {
  const job = usePublicJob(jobSlug);
  const [stage, setStage] = useState<Stage>("apply");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [noticePeriod, setNoticePeriod] = useState("");
  const [motivation, setMotivation] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [resumed, setResumed] = useState(false);
  const [applicationId, setApplicationId] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(RESUME_FLAG)) {
        setResumed(true);
        window.sessionStorage.removeItem(RESUME_FLAG);
      }
    } catch { /* storage unavailable */ }
  }, []);

  // Transcript is persisted server-side with each /interviews/message call; the
  // frontend only forwards it to this noop so <KiraChat> stays easy to lift later.
  const saveTranscript = useCallback((_messages: ChatMessage[]) => { /* server-tracked */ }, []);

  const finishInterview = useCallback(() => {
    try { window.sessionStorage.removeItem(RESUME_FLAG); } catch { /* ignore */ }
    setStage("complete");
  }, []);

  // Restart from Stage 1 (used when the backend reports the upload wasn't a résumé).
  const restartApplication = useCallback(() => {
    try { window.sessionStorage.removeItem(RESUME_FLAG); } catch { /* ignore */ }
    setApplicationId(null);
    setFile(null);
    setError("The file you uploaded does not look like a résumé. Please try a different file.");
    setStage("apply");
  }, []);

  async function submitApplication(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !email.trim()) { setError("Add your name and email to continue."); return; }
    if (!file) { setError("Please attach your résumé to continue."); return; }
    if (!job) return;
    setError("");

    setStage("analysing");
    try { window.sessionStorage.setItem(RESUME_FLAG, "1"); } catch { /* ignore */ }

    const started = Date.now();
    try {
      const response = await api.createApplication(file, {
        jobSlug,
        fullName: name.trim(),
        email: email.trim(),
        linkedinUrl: linkedinUrl.trim(),
        noticePeriod,
        motivation: motivation.trim(),
        jobTitle: job.title,
        jobDescription: job.description,
        team: job.team,
        location: job.location,
        employmentType: job.employmentType,
        requiredSkills: job.requiredSkills,
      });
      setApplicationId(response.applicationId);

      const wait = Math.max(0, MIN_ANALYSIS_MS - (Date.now() - started));
      window.setTimeout(() => setStage("interview"), wait);
    } catch (err) {
      setStage("apply");
      try { window.sessionStorage.removeItem(RESUME_FLAG); } catch { /* ignore */ }
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("Failed to fetch") || msg.includes("NetworkError")
        ? "Could not connect to the server. Please make sure the backend is running and try again."
        : msg || "Something went wrong. Please try again.");
    }
  }

  if (job === undefined) return <section className="candidate-card"><p className="muted">Loading role…</p></section>;
  if (!job) return <section className="candidate-card">
    <p className="eyebrow">Role unavailable</p>
    <h1>This role isn&rsquo;t open.</h1>
    <p>The link may be out of date, or the role has not been published yet.</p>
  </section>;

  if (stage === "analysing") return <section className="stage-transition">
    <p className="eyebrow">Step 2 of 3</p>
    <h1>Reviewing your résumé</h1>
    <p>We are preparing a short conversation tailored to this role and your experience.</p>
    <div className="stage-dots" role="status" aria-label="Preparing your interview"><i /><i /><i /></div>
  </section>;

  if (stage === "interview" && applicationId) {
    return <KiraChat applicationId={applicationId} jobTitle={job.title} onFinished={finishInterview} onTranscript={saveTranscript} onRestart={restartApplication} />;
  }

  if (stage === "complete") return <section className="stage-transition stage-done">
    <p className="eyebrow">Step 3 of 3</p>
    <h1>Thanks, your interview is in</h1>
    <p>A recruiter will review your résumé and your conversation with Kira together. You will hear back by email at {email}.</p>
  </section>;

  return <section className="application-page">
    <div className="application-title">
      <p className="eyebrow">{job.employmentType || "Open role"}</p>
      <h1>{job.title}</h1>
      {(job.team || job.location) && (
        <div className="role-meta-pills">
          {job.team && <span className="role-meta-pill">{job.team}</span>}
          {job.location && <span className="role-meta-pill">{job.location}</span>}
        </div>
      )}
      <p className="eyebrow role-description-label">Description</p>
      <p className="role-description">{job.description || "The recruiting team hasn't added a description for this role yet."}</p>
      {job.requiredSkills.length > 0 && (
        <div className="role-skills">
          <span className="role-skills-label">What we&rsquo;re looking for</span>
          <div className="role-skills-list">
            {job.requiredSkills.map((skill) => <span className="role-skill-chip" key={skill}>{skill}</span>)}
          </div>
        </div>
      )}
    </div>
    <form className="application-form" onSubmit={submitApplication} noValidate>
      {resumed && <p className="resume-banner" role="status">Your previous session did not save. Please start again.</p>}
      <p className="application-form-section">About you</p>
      <label>Full name<input required value={name} onChange={e => setName(e.target.value)} placeholder="Your name" /></label>
      <label>Email address<input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>
      <div className="field-row">
        <label>LinkedIn or portfolio <em>optional</em>
          <input type="url" value={linkedinUrl} onChange={e => setLinkedinUrl(e.target.value)} placeholder="linkedin.com/in/you" />
        </label>
        <label>Notice period <em>optional</em>
          <select value={noticePeriod} onChange={e => setNoticePeriod(e.target.value)}>
            <option value="">Select…</option>
            <option>Immediately available</option>
            <option>2 weeks</option>
            <option>1 month</option>
            <option>2+ months</option>
          </select>
        </label>
      </div>
      <label>Why this role? <em>optional</em>
        <textarea rows={3} value={motivation} onChange={e => setMotivation(e.target.value)} placeholder="What interests you about this position?" />
      </label>
      <p className="application-form-section">Résumé</p>
      <label>Upload your résumé<input className="file-input" type="file" accept=".pdf,.doc,.docx" onChange={event => {
        const next = event.target.files?.[0] ?? null;
        if (!next) return;
        if (!/\.(pdf|doc|docx)$/i.test(next.name) || next.size > 5_000_000) { setError("Use a PDF, DOC, or DOCX under 5 MB."); setFile(null); return; }
        setError(""); setFile(next);
      }} /></label>
      {file && <p className="file-ready">✓ {file.name} attached</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="consent">By applying, you confirm the information you share is accurate. A recruiter will make any hiring decision.</p>
      <button className="button" type="submit">Submit application <span>→</span></button>
    </form>
  </section>;
}
