"use client";

import { useEffect, useState } from "react";
import type { Job, JobStatus } from "./types";

/**
 * Local recruiter-defined roles. Applicants used to live here too, but moved
 * to the backend in Part 2b — the browser store now only holds the jobs a
 * recruiter has drafted so the application link `/jobs/<slug>` keeps working
 * against the live engine.
 */
const JOBS_KEY = "hiremind.jobs";
const STORE_EVENT = "hiremind:store";

function read<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function write<T>(key: string, value: T[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event(STORE_EVENT));
  } catch {
    /* storage unavailable — the session still works, it just won't persist. */
  }
}

function newId() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export function initialsOf(value: string) {
  return value.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

export function readJobs(): Job[] {
  return read<Job>(JOBS_KEY);
}

export function createJob(input: {
  title: string; description: string; team: string; location: string; employmentType: string; requiredSkills: string[]; status: JobStatus;
}): Job {
  const jobs = readJobs();
  const base = slugify(input.title) || "role";
  const slug = jobs.some((job) => job.slug === base) ? `${base}-${jobs.length + 1}` : base;
  const job: Job = { id: newId(), slug, createdAt: new Date().toISOString(), ...input };
  write(JOBS_KEY, [job, ...jobs]);
  return job;
}

/** null while the browser store is still being read, so empty states never flash during hydration. */
function useRecords<T>(reader: () => T[]) {
  const [records, setRecords] = useState<T[] | null>(null);
  useEffect(() => {
    const sync = () => setRecords(reader());
    sync();
    window.addEventListener(STORE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STORE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return records;
}

export function useJobs() {
  return useRecords<Job>(readJobs);
}

export function userJobsKey(email: string) {
  return `hiremind.jobs.${email}`;
}

export function readUserJobs(email: string | null | undefined): Job[] {
  if (!email) return [];
  return read<Job>(userJobsKey(email));
}

export function createUserJob(email: string | null | undefined, input: {
  title: string; description: string; team: string; location: string; employmentType: string; requiredSkills: string[]; status: JobStatus;
}): Job {
  const key = email ? userJobsKey(email) : JOBS_KEY;
  const jobs = read<Job>(key);
  const base = slugify(input.title) || "role";
  const slug = jobs.some((job) => job.slug === base) ? `${base}-${jobs.length + 1}` : base;
  const job: Job = { id: newId(), slug, createdAt: new Date().toISOString(), ...input };
  write(key, [job, ...jobs]);
  // Also write to global key so candidate-facing pages can find the job
  if (email) write(JOBS_KEY, [job, ...read<Job>(JOBS_KEY)]);
  return job;
}

export function useUserJobs(email: string | null | undefined) {
  const [records, setRecords] = useState<Job[] | null>(null);
  useEffect(() => {
    const sync = () => setRecords(email ? read<Job>(userJobsKey(email)) : []);
    sync();
    window.addEventListener(STORE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STORE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);
  return records;
}
