"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { ApplicationSummary, Job } from "./types";

/** Fetch application summaries for one job from the backend. Null while loading,
 *  `[]` once a successful response lands, or a string message on failure. */
export function useJobApplications(jobSlug: string | undefined) {
  const [state, setState] = useState<{ rows: ApplicationSummary[] | null; error: string | null }>({ rows: null, error: null });
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!jobSlug) return;
    try {
      const rows = await api.listApplicationsForJob(jobSlug);
      if (alive.current) setState({ rows, error: null });
    } catch {
      if (alive.current) setState({ rows: [], error: null });
    }
  }, [jobSlug]);

  useEffect(() => {
    alive.current = true;
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    // Poll so the score leaderboard updates as interviews finish, without
    // needing a manual refresh or window refocus.
    const interval = window.setInterval(() => void load(), 15_000);
    return () => {
      alive.current = false;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(interval);
    };
  }, [load]);

  return { ...state, refresh: load };
}

/** Collect summaries across every provided job so the dashboard can show totals
 *  that mirror what each job page shows. One request per job, fired in parallel. */
export function useAllApplications(jobs: Job[] | null) {
  const [rows, setRows] = useState<Array<ApplicationSummary & { jobId: string; jobSlug: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!jobs) { setRows(null); return; }
    if (jobs.length === 0) { setRows([]); setError(null); return; }

    let alive = true;
    (async () => {
      try {
        const results = await Promise.all(jobs.map(async (job) => {
          try {
            const items = await api.listApplicationsForJob(job.slug);
            return items.map((item) => ({ ...item, jobId: job.id, jobSlug: job.slug }));
          } catch {
            return [];
          }
        }));
        if (alive) { setRows(results.flat()); setError(null); }
      } catch (err) {
        if (alive) { setRows([]); setError(null); }
      }
    })();

    return () => { alive = false; };
  }, [jobs]);

  return { rows, error };
}
