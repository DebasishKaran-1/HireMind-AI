"use client";

import { useEffect, useState } from "react";
import type { Job, JobStatus } from "./types";

export function initialsOf(value: string) {
  return value.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

/** Creates a job for the signed-in recruiter (resolved server-side from the session). */
export async function createUserJob(input: {
  title: string; description: string; team: string; location: string; employmentType: string; requiredSkills: string[]; status: JobStatus;
}): Promise<Job> {
  const response = await fetch("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error || "Could not create the job.");
  }
  return response.json();
}

/** Jobs owned by `email`, fetched from the backend. null while loading. */
export function useUserJobs(email: string | null | undefined) {
  const [jobs, setJobs] = useState<Job[] | null>(null);

  useEffect(() => {
    if (!email) { setJobs([]); return; }
    let cancelled = false;
    setJobs(null);
    fetch("/api/jobs")
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => { if (!cancelled) setJobs(data); })
      .catch(() => { if (!cancelled) setJobs([]); });
    return () => { cancelled = true; };
  }, [email]);

  return jobs;
}
