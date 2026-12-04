export type JobStatus = "Draft" | "Live";
export type ApplicationStatus = "New" | "Interviewing" | "Ready for review";

export interface Job {
  id: string;
  slug: string;
  title: string;
  description: string;
  team: string;
  location: string;
  employmentType: string;
  requiredSkills: string[];
  status: JobStatus;
  createdAt: string;
}

export type QuestionTag =
  | "product_thinking"
  | "analytical"
  | "communication"
  | "execution"
  | "role_fit"
  | "clarification";

/** Shape returned by the backend's résumé parser. `evidenceItems` stays empty
 *  until the engine does résumé-line extraction (notebook scope). */
export interface ResumeAnalysis {
  email?: string | null;
  phone?: string | null;
  skills: Array<{ skill: string; category?: string; evidence_score?: number }>;
  metrics: Array<{ type: string; value: string; context?: string }>;
  sectionsSeen?: string[];
}

export interface KiraMessage {
  id: string;
  role: "hiro";
  text: string;
  /** The résumé line or job requirement the backend used to generate this question. */
  basedOn?: string | null;
  questionTag?: QuestionTag;
  /** 1–5 for the five interview questions; null/undefined for the closing message. */
  questionIndex?: number | null;
}

export interface CandidateMessage {
  id: string;
  role: "candidate";
  text: string;
}

export type ChatMessage = KiraMessage | CandidateMessage;

export interface InterviewSession {
  sessionId: string;
  jobId: string;
  jobTitle: string;
  turnIndex: number;
  followUpsUsed: number;
}

export interface Applicant {
  id: string;
  jobId: string;
  name: string;
  email: string;
  resumeName: string;
  status: ApplicationStatus;
  appliedAt: string;
  interviewProgress: number;
  transcript: ChatMessage[];
}

export type InterviewStatus = "not_started" | "in_progress" | "completed";
export type EvidenceStrength = "strong" | "some_gaps" | "limited";
/** Mirrors the backend's DecisionRequest literal set. */
export type Decision = "shortlist" | "next_interview" | "keep_under_review" | "reject" | null;

/** Summary row returned by GET /api/applications/{jobSlug}. One per applicant. */
export interface ApplicationSummary {
  applicationId: string;
  candidateName: string;
  appliedAt: string;
  interviewStatus: InterviewStatus;
  overallScore: number | null;
  evidenceStrength: EvidenceStrength;
  decision: Decision;
}

export type Confidence = "demonstrated" | "inferred" | "unverified";

export interface Competency {
  tag: string;
  label: string;
  score: number | null;
  answersConsidered: number;
}

export interface ResumeExtract {
  experience: string | null;
  education: string | null;
  skills: string[];
  projects: string[];
  achievements: string[];
}

export interface RequirementMatch {
  requirement: string;
  resumeEvidence: string | null;
  assessment: string;
  toVerify: string | null;
}

/** Paste/typing-speed signal, computed server-side from composer telemetry.
 *  A heuristic for the recruiter to weigh, not a verdict. */
export interface AuthenticitySignal {
  pastedRatio: number;
  wpm: number | null;
  flags: string[];
}

/** Captured by the composer and sent alongside each candidate reply. */
export interface AnswerTelemetry {
  pastedChars: number;
  typedChars: number;
  elapsedMs: number | null;
}

export interface TranscriptTurn {
  id: string;
  role: "hiro" | "candidate";
  text: string;
  basedOn?: string | null;
  questionTag?: QuestionTag | null;
  index: number;
  authenticity?: AuthenticitySignal | null;
}

export interface EvidenceNote {
  id: string;
  text: string;
  confidence: Confidence;
  transcriptTurnId?: string | null;
}

export interface EvaluationPayload {
  candidate: {
    name: string; email: string; resumeName?: string | null;
    linkedinUrl?: string | null; noticePeriod?: string | null; motivation?: string | null;
  };
  job: {
    slug: string; title: string; team?: string | null; location?: string | null;
    employmentType?: string | null; requiredSkills: string[]; preferredSkills: string[]; description?: string | null;
  };
  appliedAt: string;
  interviewDurationMinutes: number | null;
  overall: { score: number | null; label: string };
  competencies: Competency[];
  resumeExtract: ResumeExtract;
  requirementMatches: RequirementMatch[];
  transcript: TranscriptTurn[];
  strengths: EvidenceNote[];
  gaps: EvidenceNote[];
  decision: Decision;
  privateNote: string | null;
  authenticitySummary: { flaggedCount: number; withSignal: number };
}
