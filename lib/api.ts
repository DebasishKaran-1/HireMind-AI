"use client";

import type { AnswerTelemetry, ApplicationSummary, Decision, EvaluationPayload, KiraMessage, Job, ResumeAnalysis } from "./types";

/**
 * HireMind backend client.
 *
 * Every call targets NEXT_PUBLIC_API_BASE_URL (default http://localhost:8000).
 * The FastAPI service owns résumé parsing, question grounding and scoring; the
 * frontend is a thin terminal that renders what it returns.
 */

const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** Turn a FastAPI error body into a readable message. Pydantic hands back a list
 *  of {msg, loc} objects on 422s; the stringify is what used to print `[object Object]`. */
function formatDetail(payload: unknown, fallback: string): string {
  if (!payload) return fallback;
  if (typeof payload === "string") return payload;
  if (Array.isArray(payload)) return payload.map((entry) => (entry && typeof entry === "object" && "msg" in entry ? String((entry as { msg: unknown }).msg) : String(entry))).join("; ") || fallback;
  if (typeof payload === "object" && "msg" in (payload as Record<string, unknown>)) return String((payload as { msg: unknown }).msg);
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, init);
  if (!response.ok) {
    let detail = response.statusText;
    try { detail = formatDetail((await response.json())?.detail, detail); } catch { /* ignore parse failure */ }
    throw new ApiError(response.status, `${path} failed: ${detail}`);
  }
  return response.json() as Promise<T>;
}

export interface CreateApplicationResponse {
  applicationId: string;
  jobProfile: Job;
  resumeAnalysis: ResumeAnalysis;
}

export const api = {
  /**
   * Multipart POST: carries the PDF plus the fields the backend needs to compose
   * the job description (titles aren't yet served by a jobs endpoint).
   */
  createApplication: async (file: File, input: {
    jobSlug: string; fullName: string; email: string;
    linkedinUrl?: string; noticePeriod?: string; motivation?: string;
    jobTitle: string; jobDescription: string; team: string; location: string;
    employmentType: string; requiredSkills: string[];
  }): Promise<CreateApplicationResponse> => {
    const form = new FormData();
    form.append("jobSlug", input.jobSlug);
    form.append("fullName", input.fullName);
    form.append("email", input.email);
    form.append("linkedinUrl", input.linkedinUrl ?? "");
    form.append("noticePeriod", input.noticePeriod ?? "");
    form.append("motivation", input.motivation ?? "");
    form.append("jobTitle", input.jobTitle);
    form.append("jobDescription", input.jobDescription);
    form.append("team", input.team);
    form.append("location", input.location);
    form.append("employmentType", input.employmentType);
    form.append("requiredSkills", input.requiredSkills.join(", "));
    form.append("resume", file);
    const response = await fetch(`${BASE_URL}/api/applications`, { method: "POST", body: form });
    if (!response.ok) {
      let detail = response.statusText;
      try { detail = formatDetail((await response.json())?.detail, detail); } catch { /* ignore */ }
      throw new ApiError(response.status, `createApplication failed: ${detail}`);
    }
    return response.json();
  },

  startInterview: (applicationId: string): Promise<{ sessionId: string; firstMessage: KiraMessage }> =>
    request("/api/interviews/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId }),
    }),

  sendCandidateMessage: (sessionId: string, text: string, telemetry?: AnswerTelemetry): Promise<{ replies: KiraMessage[]; done: boolean; evidenceNotes: Array<{ id: string; text: string; confidence: string; transcriptTurnId?: string }> }> =>
    request("/api/interviews/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, text, telemetry: telemetry ?? null }),
    }),

  /** Backend has no explicit end endpoint for the stub shape; clear locally.
   *  When the engine adds server-side cleanup, swap this for a DELETE. */
  endInterview: async (_sessionId: string): Promise<{ done: true }> => ({ done: true }),

  listApplicationsForJob: (jobSlug: string): Promise<ApplicationSummary[]> =>
    request(`/api/applications/${encodeURIComponent(jobSlug)}`),

  getEvaluation: (applicationId: string): Promise<EvaluationPayload> =>
    request(`/api/applications/${encodeURIComponent(applicationId)}/evaluation`),

  setDecision: (applicationId: string, decision: Decision, privateNote?: string | null): Promise<{ ok: true; decision: Decision }> =>
    request(`/api/applications/${encodeURIComponent(applicationId)}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, privateNote: privateNote ?? null }),
    }),
};

export { ApiError };
