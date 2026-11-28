"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createUserJob } from "@/lib/store";
import type { JobStatus } from "@/lib/types";

export function JobForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [team, setTeam] = useState("");
  const [location, setLocation] = useState("");
  const [employmentType, setEmploymentType] = useState("Full-time");
  const [skills, setSkills] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(status: JobStatus) {
    if (!title.trim() || !description.trim()) { setError("Add a role title and description to continue."); return; }
    setError("");
    setSaving(true);
    try {
      const job = await createUserJob({
        title: title.trim(),
        description: description.trim(),
        team: team.trim(),
        location: location.trim(),
        employmentType,
        requiredSkills: skills.split(",").map((item) => item.trim()).filter(Boolean),
        status
      });
      router.push(`/workspace/jobs/${job.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the job. Please try again.");
      setSaving(false);
    }
  }

  return <form className="form-card" onSubmit={(event) => { event.preventDefault(); void save("Live"); }} noValidate>
    <div className="form-body">
      <label className="field"><span>Role title</span><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Product Designer" aria-invalid={Boolean(error) && !title.trim()} /></label>
      <div className="field-row">
        <label className="field"><span>Team <em>optional</em></span><input value={team} onChange={e => setTeam(e.target.value)} placeholder="e.g. Product" /></label>
        <label className="field"><span>Location <em>optional</em></span><input value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Bengaluru · Hybrid" /></label>
      </div>
      <label className="field"><span>Employment type</span><select value={employmentType} onChange={e => setEmploymentType(e.target.value)}><option>Full-time</option><option>Part-time</option><option>Contract</option><option>Internship</option></select></label>
      <label className="field"><span>Required skills <em>comma separated</em></span><input value={skills} onChange={e => setSkills(e.target.value)} placeholder="e.g. Product design, User research, Figma" /><small className="field-help">These shape the interview questions candidates are asked.</small></label>
      <label className="field"><span>Job description</span><textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Describe the role, the outcomes, and the experience that matters." rows={7} aria-invalid={Boolean(error) && !description.trim()} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    <div className="form-actions">
      <button type="button" className="text-button" onClick={() => router.back()}>Cancel</button>
      <button type="button" className="ghost-button" disabled={saving} onClick={() => void save("Draft")}>Save as draft</button>
      <button className="button" type="submit" disabled={saving}>{saving ? "Publishing…" : "Publish role"} <span>→</span></button>
    </div>
  </form>;
}
