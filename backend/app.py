"""
HireMind AI FastAPI service.

Wires the existing engine modules into the five endpoints the frontend needs,
plus /decision for the recruiter evaluation page. Session state is in-memory;
application records live in Postgres (store.py).
"""
from __future__ import annotations

import logging
import os
import sys
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

# Local dev only: picks up DATABASE_URL from the frontend's own .env.local so
# both halves of the app share one database without duplicating the secret.
# On Render, DATABASE_URL is already set as a real env var and this is a no-op.
load_dotenv(Path(__file__).resolve().parent.parent / ".env.local")

# Set up logging before any engine import so the engines' loggers inherit this.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    stream=sys.stdout,
    force=True,
)

from engine import answer_analyzer, interview_engine, job_intelligence, resume_intelligence
from engine.evaluation import compute as compute_scores, evidence_strength
from engine.interview_engine import QUESTION_TAG_MAP
from models import (
    ApplicationSummary, Competency, CreateApplicationResponse, DecisionRequest,
    EvaluationPayload, EvidenceNote, KiraMessage, JobProfile, RequirementMatch,
    ResumeAnalysisSummary, ResumeExtract, SendMessageRequest, SendMessageResponse,
    StartInterviewRequest, StartInterviewResponse, TranscriptTurn,
)
import store

app = FastAPI(title="HireMind AI", version="0.1.0")

# Local dev + the deployed frontend are always allowed; ALLOWED_ORIGINS (comma-separated)
# lets Render add more without another code change if the frontend URL ever changes.
_allowed_origins = ["http://localhost:3000", "https://hiremind-ai-pzfc.onrender.com"]
_allowed_origins += [origin.strip() for origin in os.environ.get("ALLOWED_ORIGINS", "").split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Interview sessions live only in memory. A refresh drops them, by design.
SESSIONS: Dict[str, Dict[str, Any]] = {}


@app.on_event("startup")
def _startup() -> None:
    store.init_db()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _new_msg_id() -> str:
    return f"m_{uuid.uuid4().hex[:12]}"


def _job_from_payload(payload: Dict[str, Any]) -> JobProfile:
    return JobProfile(**payload)


@app.get("/health")
def health():
    return {"ok": True, "service": "HireMind AI backend"}


# -----------------------------------------------------------------------------
# POST /api/applications
# -----------------------------------------------------------------------------
@app.post("/api/applications", response_model=CreateApplicationResponse)
async def create_application(
    jobSlug: str = Form(...),
    fullName: str = Form(...),
    email: str = Form(...),
    linkedinUrl: str = Form(""),
    noticePeriod: str = Form(""),
    motivation: str = Form(""),
    jobTitle: str = Form(...),
    jobDescription: str = Form(""),
    team: str = Form(""),
    location: str = Form(""),
    employmentType: str = Form("Full-time"),
    requiredSkills: str = Form(""),  # comma-separated
    resume: UploadFile = File(...),
):
    """
    The frontend sends the job's own fields alongside the PDF so the backend
    doesn't have to maintain a jobs table. When a jobs service lands, these
    fields become a lookup by jobSlug.
    """
    pdf_bytes = await resume.read()
    try:
        resume_analysis = resume_intelligence.extract(pdf_bytes)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not read résumé PDF: {exc}")

    required = [s.strip() for s in requiredSkills.split(",") if s.strip()]
    job_payload = {
        "slug": jobSlug, "title": jobTitle, "team": team or None,
        "location": location or None, "employmentType": employmentType,
        "requiredSkills": required, "description": jobDescription or None,
    }
    jd_text = job_intelligence.compose_description(jobTitle, jobDescription, required)
    jd_profile = job_intelligence.analyze(jd_text)

    application_id = store.new_id()
    record = {
        "applicationId": application_id,
        "candidateName": fullName,
        "email": email,
        "linkedinUrl": linkedinUrl or None,
        "noticePeriod": noticePeriod or None,
        "motivation": motivation or None,
        "resumeName": resume.filename,
        "appliedAt": _now_iso(),
        "job": job_payload,
        "jobProfile": jd_profile,
        "resumeAnalysis": resume_analysis,
        "transcript": [],              # ChatMessage[] built from engine turns
        "turnMetadata": [],            # per-candidate-turn: analysis, score, question_type
        "interviewStatus": "not_started",
        "decision": None,
        "privateNote": None,
    }
    store.save(application_id, record)

    summary = ResumeAnalysisSummary(
        email=resume_analysis.get("email"),
        phone=resume_analysis.get("phone"),
        skills=resume_analysis.get("skills", []),
        metrics=resume_analysis.get("metrics", []),
        sectionsSeen=list(resume_analysis.get("sections", {}).keys()),
    )
    # Surface the honest parseable flag so the frontend can decide to short-circuit.
    if resume_analysis.get("parseable") is False:
        summary.sectionsSeen = []  # honest: nothing structured came out

    return CreateApplicationResponse(
        applicationId=application_id,
        jobProfile=_job_from_payload(job_payload),
        resumeAnalysis=summary,
    )


# -----------------------------------------------------------------------------
# POST /api/interviews/start
# -----------------------------------------------------------------------------
@app.post("/api/interviews/start", response_model=StartInterviewResponse)
def start_interview(req: StartInterviewRequest):
    record = store.load(req.applicationId)
    if record is None:
        raise HTTPException(status_code=404, detail="application not found")

    result = interview_engine.first_question(record["resumeAnalysis"], record["job"])
    session_id = f"s_{uuid.uuid4().hex[:12]}"
    message_id = _new_msg_id()
    SESSIONS[session_id] = {
        "applicationId": req.applicationId,
        "state": result["state"],
        "last_message_id": message_id,
        "started_at": _now_iso(),
    }

    record["interviewStatus"] = "in_progress"
    record["transcript"] = [{
        "id": message_id, "role": "hiro", "index": 0,
        "text": result["message"]["text"],
        "basedOn": result["message"]["basedOn"],
        "questionTag": result["message"]["questionTag"],
        "questionIndex": result["message"].get("questionIndex"),
    }]
    record["turnMetadata"] = []
    store.save(req.applicationId, record)

    return StartInterviewResponse(
        sessionId=session_id,
        firstMessage=KiraMessage(id=message_id, **result["message"]),
    )


# -----------------------------------------------------------------------------
# POST /api/interviews/message
# -----------------------------------------------------------------------------
@app.post("/api/interviews/message", response_model=SendMessageResponse)
def send_message(req: SendMessageRequest):
    session = SESSIONS.get(req.sessionId)
    if session is None:
        raise HTTPException(status_code=404, detail="session expired or unknown")

    application_id = session["applicationId"]
    record = store.load(application_id)
    if record is None:
        raise HTTPException(status_code=404, detail="application not found")

    state = session["state"]

    # If the session was opened on an unparseable upload, refuse to interview.
    # The engine returns the same honest message again and done=True; we still
    # need to tell the frontend, but we don't want to pollute the transcript.
    if state.get("status") == "cannot_interview":
        outcome = interview_engine.next_question(state, req.text)
        reply_id = _new_msg_id()
        return SendMessageResponse(
            replies=[KiraMessage(id=reply_id, **outcome["message"])],
            done=True,
            evidenceNotes=[],
        )

    prior_question_type = state.get("last_question_type")
    prior_target = state.get("last_target") or {}

    # Advance the engine and get the next question (or completion).
    outcome = interview_engine.next_question(state, req.text)

    # Append candidate turn to transcript, with analysis metadata we score later.
    candidate_turn_id = _new_msg_id()
    if prior_target.get("skip_scoring"):
        # Rapport/wrap-up questions (Q1, Q6) are not competency evidence —
        # scoring them would silently drag down the recruiter-facing
        # competency scorecard with a meaningless 0. evaluation.compute()
        # already skips turns with score=None.
        analysis, scored = None, None
    else:
        analysis = answer_analyzer.analyze_answer(req.text)
        scored = answer_analyzer.score_answer(analysis, prior_question_type or "practical_usage")
    # Paste/typing-speed signal is independent of scoring — surfaced to the
    # recruiter even on rapport questions, since a pasted Q1 answer is still
    # worth knowing about.
    authenticity = answer_analyzer.assess_authenticity(
        req.telemetry.model_dump() if req.telemetry else None, req.text,
    )
    index = len(record["transcript"])
    record["transcript"].append({
        "id": candidate_turn_id, "role": "candidate", "text": req.text, "index": index,
    })
    record["turnMetadata"].append({
        "candidateTurnId": candidate_turn_id,
        # Entity-queue targets carry a "label" (project title, role, skill). Older
        # records may still carry "skill" — fall back to that for backwards compat.
        "skill": prior_target.get("label") or prior_target.get("skill"),
        "question_type": prior_question_type,
        "question_tag": QUESTION_TAG_MAP.get(prior_question_type or "", "role_fit"),
        "analysis": analysis,
        "score": scored,
        "authenticity": authenticity,
    })

    replies_payload = []
    if outcome["message"]:
        reply_id = _new_msg_id()
        record["transcript"].append({
            "id": reply_id, "role": "hiro", "index": len(record["transcript"]),
            "text": outcome["message"]["text"],
            "basedOn": outcome["message"]["basedOn"],
            "questionTag": outcome["message"]["questionTag"],
            "questionIndex": outcome["message"].get("questionIndex"),
        })
        session["last_message_id"] = reply_id
        replies_payload.append(KiraMessage(id=reply_id, **outcome["message"]))
    else:
        # Interview complete — closing message grounded in the role title.
        closing_id = _new_msg_id()
        closing_text = "Thanks, that gives me enough for now. I will pass this and your résumé on to the recruiter. You will hear back by email."
        record["transcript"].append({
            "id": closing_id, "role": "hiro", "index": len(record["transcript"]),
            "text": closing_text, "basedOn": None, "questionTag": "role_fit",
        })
        replies_payload.append(KiraMessage(id=closing_id, text=closing_text, basedOn=None, questionTag="role_fit"))

    engine_note_strings: list[str] = list(outcome.get("engine_notes", []) or [])
    if outcome["done"]:
        record["interviewStatus"] = "completed"
        if engine_note_strings:
            record["engineNotes"] = engine_note_strings

    store.save(application_id, record)

    evidence_notes = []
    for note in outcome.get("evidence_notes", []):
        confidence = (
            "demonstrated" if note.get("demonstrated") is True
            else "inferred" if note.get("demonstrated") == "partial"
            else "unverified"
        )
        evidence_notes.append(EvidenceNote(
            id=_new_msg_id(),
            text=f"{note['skill']}: {', '.join(note['signals']) or 'signal recorded'} (score {note['score']}/{note['max_score']})",
            confidence=confidence,
            transcriptTurnId=candidate_turn_id,
        ))

    return SendMessageResponse(
        replies=replies_payload,
        done=outcome["done"],
        evidenceNotes=evidence_notes,
        engineNotes=engine_note_strings,
    )


# -----------------------------------------------------------------------------
# GET /api/applications/{jobSlug}
# -----------------------------------------------------------------------------
@app.get("/api/applications/{jobSlug}", response_model=list[ApplicationSummary])
def applications_for_job(jobSlug: str):
    records = store.list_by_job(jobSlug)
    out: list[ApplicationSummary] = []
    for record in records:
        scores = compute_scores(record.get("transcript", []), record.get("turnMetadata", []))
        overall = scores["overall"]["score"]
        out.append(ApplicationSummary(
            applicationId=record["applicationId"],
            candidateName=record["candidateName"],
            appliedAt=record["appliedAt"],
            interviewStatus=record.get("interviewStatus", "not_started"),
            overallScore=overall,
            evidenceStrength=evidence_strength(overall),
            decision=record.get("decision"),
        ))
    return out


# -----------------------------------------------------------------------------
# GET /api/applications/{applicationId}/evaluation
# -----------------------------------------------------------------------------
@app.get("/api/applications/{applicationId}/evaluation", response_model=EvaluationPayload)
def evaluation(applicationId: str):
    record = store.load(applicationId)
    if record is None:
        raise HTTPException(status_code=404, detail="application not found")

    scores = compute_scores(record.get("transcript", []), record.get("turnMetadata", []))
    overall = {"score": scores["overall"]["score"], "label": scores["overall"]["label"]}

    resume = record["resumeAnalysis"]
    sections = resume.get("sections", {})
    extract = ResumeExtract(
        experience="; ".join(sections.get("experience", []))[:220] or None,
        education="; ".join(sections.get("education", []))[:220] or None,
        skills=[s["skill"] for s in resume.get("skills", [])],
        projects=sections.get("projects", [])[:4],
        achievements=sections.get("achievements", [])[:4],
    )

    requirement_matches: list[RequirementMatch] = []
    candidate_normalized = {job_intelligence.normalize_skill(s["skill"]) for s in resume.get("skills", [])}
    skill_evidence = resume.get("skill_evidence", {})
    for requirement in record["job"].get("requiredSkills", []):
        norm = job_intelligence.normalize_skill(requirement)
        matched = any(norm == job_intelligence.normalize_skill(s["skill"]) for s in resume.get("skills", []))
        if matched:
            original = next(s["skill"] for s in resume.get("skills", []) if job_intelligence.normalize_skill(s["skill"]) == norm)
            evidence_list = skill_evidence.get(original, {}).get("evidence", [])
            best = max(evidence_list, key=lambda x: x["weight"]) if evidence_list else None
            requirement_matches.append(RequirementMatch(
                requirement=requirement,
                resumeEvidence=(best["context"] if best else None),
                assessment="Relevant experience identified." if best else "Skill listed without supporting context.",
                toVerify="Metrics used and the decisions made." if best else "Depth of hands-on experience.",
            ))
        else:
            requirement_matches.append(RequirementMatch(
                requirement=requirement,
                resumeEvidence=None,
                assessment="Not seen in the résumé.",
                toVerify="Any practical, academic, or project exposure.",
            ))

    authenticity_by_turn = {
        meta["candidateTurnId"]: meta["authenticity"]
        for meta in record.get("turnMetadata", [])
        if meta.get("authenticity")
    }
    transcript = [
        TranscriptTurn(**turn, authenticity=authenticity_by_turn.get(turn["id"]))
        for turn in record.get("transcript", [])
    ]
    flagged_turns = sum(1 for signal in authenticity_by_turn.values() if signal.get("flags"))

    strengths, gaps = [], []
    for meta in record.get("turnMetadata", []):
        skill = meta.get("skill") or "answer"
        score = (meta.get("score") or {}).get("score", 0)
        reasons = (meta.get("score") or {}).get("reasons", [])
        if score >= 4:
            strengths.append(EvidenceNote(id=_new_msg_id(), text=f"{skill}: {', '.join(reasons) or 'strong signal'}", confidence="demonstrated", transcriptTurnId=meta["candidateTurnId"]))
        elif score >= 2:
            strengths.append(EvidenceNote(id=_new_msg_id(), text=f"{skill}: {', '.join(reasons) or 'partial signal'}", confidence="inferred", transcriptTurnId=meta["candidateTurnId"]))
        else:
            gaps.append(EvidenceNote(id=_new_msg_id(), text=f"{skill}: little evidence in this answer", confidence="unverified", transcriptTurnId=meta["candidateTurnId"]))

    started_at = next((t["id"] for t in record.get("transcript", []) if t["role"] == "hiro"), None)
    interview_minutes: Optional[int] = None  # Actual timing needs session start/end; not tracked yet.

    return EvaluationPayload(
        candidate={
            "name": record["candidateName"],
            "email": record["email"],
            "resumeName": record.get("resumeName"),
            "linkedinUrl": record.get("linkedinUrl"),
            "noticePeriod": record.get("noticePeriod"),
            "motivation": record.get("motivation"),
        },
        job=_job_from_payload(record["job"]),
        appliedAt=record["appliedAt"],
        interviewDurationMinutes=interview_minutes,
        overall=overall,
        competencies=[Competency(**c) for c in scores["competencies"]],
        resumeExtract=extract,
        requirementMatches=requirement_matches,
        transcript=transcript,
        strengths=strengths,
        gaps=gaps,
        decision=record.get("decision"),
        privateNote=record.get("privateNote"),
        authenticitySummary={"flaggedCount": flagged_turns, "withSignal": len(authenticity_by_turn)},
    )


# -----------------------------------------------------------------------------
# POST /api/applications/{applicationId}/decision  (Part 3 helper)
# -----------------------------------------------------------------------------
@app.post("/api/applications/{applicationId}/decision")
def record_decision(applicationId: str, req: DecisionRequest):
    record = store.load(applicationId)
    if record is None:
        raise HTTPException(status_code=404, detail="application not found")
    record["decision"] = req.decision
    record["privateNote"] = req.privateNote
    store.save(applicationId, record)
    return {"ok": True, "decision": req.decision}
