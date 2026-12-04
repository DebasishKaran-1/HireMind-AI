"""Pydantic contracts for the HireMind API. These are the request/response shapes
the Next.js client codes against."""
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


# -----------------------------------------------------------------------------
# Common
# -----------------------------------------------------------------------------

QuestionTag = Literal[
    "product_thinking", "analytical", "communication", "execution", "role_fit", "clarification",
]

Confidence = Literal["demonstrated", "inferred", "unverified"]


class KiraMessage(BaseModel):
    id: str
    text: str
    basedOn: Optional[str] = None
    questionTag: QuestionTag = "role_fit"
    questionIndex: Optional[int] = None


class EvidenceNote(BaseModel):
    id: str
    text: str
    confidence: Confidence
    transcriptTurnId: Optional[str] = None


# -----------------------------------------------------------------------------
# Applications
# -----------------------------------------------------------------------------

class JobProfile(BaseModel):
    slug: str
    title: str
    team: Optional[str] = None
    location: Optional[str] = None
    employmentType: Optional[str] = None
    requiredSkills: List[str] = Field(default_factory=list)
    preferredSkills: List[str] = Field(default_factory=list)
    description: Optional[str] = None


class ResumeAnalysisSummary(BaseModel):
    """Trimmed view we return to the client; the full dict lives on disk."""
    email: Optional[str] = None
    phone: Optional[str] = None
    skills: List[Dict[str, Any]] = Field(default_factory=list)
    metrics: List[Dict[str, Any]] = Field(default_factory=list)
    sectionsSeen: List[str] = Field(default_factory=list)


class CreateApplicationResponse(BaseModel):
    applicationId: str
    jobProfile: JobProfile
    resumeAnalysis: ResumeAnalysisSummary


# -----------------------------------------------------------------------------
# Interview
# -----------------------------------------------------------------------------

class StartInterviewRequest(BaseModel):
    applicationId: str


class StartInterviewResponse(BaseModel):
    sessionId: str
    firstMessage: KiraMessage


class AnswerTelemetry(BaseModel):
    """Typing signal captured by the composer, used only to flag possible
    pasted/AI-assisted answers for the recruiter — never to block a reply."""
    pastedChars: int = 0
    typedChars: int = 0
    elapsedMs: Optional[int] = None


class SendMessageRequest(BaseModel):
    sessionId: str
    text: str
    telemetry: Optional[AnswerTelemetry] = None


class SendMessageResponse(BaseModel):
    replies: List[KiraMessage]
    done: bool
    evidenceNotes: List[EvidenceNote] = Field(default_factory=list)
    engineNotes: List[str] = Field(default_factory=list)


# -----------------------------------------------------------------------------
# Dashboard
# -----------------------------------------------------------------------------

class ApplicationSummary(BaseModel):
    applicationId: str
    candidateName: str
    appliedAt: str
    interviewStatus: Literal["not_started", "in_progress", "completed"]
    overallScore: Optional[int] = None
    evidenceStrength: Literal["strong", "some_gaps", "limited"] = "limited"
    decision: Optional[str] = None


# -----------------------------------------------------------------------------
# Evaluation (Part 3)
# -----------------------------------------------------------------------------

class Competency(BaseModel):
    tag: str
    label: str
    score: Optional[int] = None
    answersConsidered: int = 0


class ResumeExtract(BaseModel):
    experience: Optional[str] = None
    education: Optional[str] = None
    skills: List[str] = Field(default_factory=list)
    projects: List[str] = Field(default_factory=list)
    achievements: List[str] = Field(default_factory=list)


class RequirementMatch(BaseModel):
    requirement: str
    resumeEvidence: Optional[str] = None
    assessment: str
    toVerify: Optional[str] = None


class TranscriptTurn(BaseModel):
    id: str
    role: Literal["hiro", "candidate"]
    text: str
    basedOn: Optional[str] = None
    questionTag: Optional[QuestionTag] = None
    index: int
    authenticity: Optional[Dict[str, Any]] = None


class EvaluationPayload(BaseModel):
    candidate: Dict[str, Any]
    job: JobProfile
    appliedAt: str
    interviewDurationMinutes: Optional[int] = None
    overall: Dict[str, Any]
    competencies: List[Competency]
    resumeExtract: ResumeExtract
    requirementMatches: List[RequirementMatch]
    transcript: List[TranscriptTurn]
    strengths: List[EvidenceNote]
    gaps: List[EvidenceNote]
    decision: Optional[str] = None
    privateNote: Optional[str] = None
    authenticitySummary: Dict[str, Any] = Field(default_factory=dict)


class DecisionRequest(BaseModel):
    decision: Literal["shortlist", "next_interview", "keep_under_review", "reject"]
    privateNote: Optional[str] = None
