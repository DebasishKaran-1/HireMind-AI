"""
Interview engine — fixed 6-question contract, LLM-phrased with a template fallback.

Every interview follows exactly this sequence:

  Q1  What interests the candidate about this role (LLM; may weave in a matched skill).
  Q2  Core question on the most-bulleted project (LLM, grounded in that project's own bullets).
  Q3  Follow-up on Q2, grounded in the candidate's own Q2 answer (LLM).
  Q4  Core question on the most-effective role/experience (not same subject as Q2) (LLM).
  Q5  Follow-up on Q4, grounded in the candidate's own Q4 answer (LLM).
  Q6  Static closing "anything else?" question (not LLM-generated, not scored).

After Q6 the closing message fires and done=True.

Each LLM-phrased question (Q1-Q5) is generated via Groq
(see llm_question_gen.generate_question); if that fails or no API key is
configured, it falls back to the original deterministic template functions
below (_q1_question/_q2_question/_q4_question/_pick_followup_rung), and an
engine_notes entry records that the fallback was used.

Target *selection* (which skill/project/role to ask about) is unchanged from
the original template-only engine and is never LLM-driven — only the
question *phrasing* is.

Graceful degradation:
  • No matched skill for Q1  → aspirational question on top required skill.
  • No project for Q2        → best role asked in project style; engine_notes records it.
  • No separate role for Q4  → second-best project; engine_notes records it.
  • LLM unavailable/invalid  → falls back to the template question; engine_notes records it.

Q1 and Q6 are rapport/wrap-up questions, not competency evidence — their
targets carry skip_scoring=True so they never feed skill_evidence or the
recruiter-facing competency scorecard (see _score_candidate_answer below,
and the mirrored guard in app.py's send_message route).

Subjects in question text are always ≤60 chars.
basedOn captions are always ≤80 chars. Question text itself has no hard
length cap for LLM output (rejected and replaced by the template fallback
if absurdly long, rather than truncated mid-sentence).
"""
from __future__ import annotations

import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

from . import llm_question_gen
from .answer_analyzer import analyze_answer, build_skill_evidence, score_answer
from .job_intelligence import compose_description, normalize_skill, plan_interview

logger = logging.getLogger("hiremind.interview")
logger.setLevel(logging.INFO)
_DEBUG = os.environ.get("HIREMIND_DEBUG", "1") != "0"


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

QUESTION_TAG_MAP = {
    "impact": "execution",
    "technical_depth": "analytical",
    "practical_usage": "execution",
    "problem_solving": "product_thinking",
    "missing_skill_verification": "role_fit",
    "role_fit": "role_fit",
}

_FOLLOWUP_LADDER: List[Tuple[str, str, str]] = [
    # (rung_id, template with {label}, question_type)
    (
        "contribution",
        "On {label}, what did you personally own, and what did you hand off to others?",
        "practical_usage",
    ),
    (
        "tradeoff",
        "What was the hardest call you had to make on {label}, and what were you weighing?",
        "problem_solving",
    ),
    (
        "outcome",
        "What changed because of {label}? A number is fine if you have one.",
        "impact",
    ),
    (
        "retrospective",
        "Looking back at {label}, what would you do differently now?",
        "problem_solving",
    ),
]


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _shorten(s: str, limit: int) -> str:
    s = re.sub(r"\s+", " ", (s or "").strip())
    if len(s) <= limit:
        return s
    return s[: limit - 1].rstrip() + "…"


def _question_tag(question_type: str, is_followup: bool = False) -> str:
    if is_followup:
        return "clarification"
    return QUESTION_TAG_MAP.get(question_type, "role_fit")


def _stem_tokens(text: str, n: int = 6) -> str:
    tokens = re.findall(r"[A-Za-z0-9']+", (text or "").lower())
    return " ".join(tokens[:n])


def _answer_covers_rung(rung_id: str, answer: str) -> bool:
    text = (answer or "").lower()
    if not text:
        return False
    if rung_id == "contribution":
        return any(p in text for p in [
            "i built", "i designed", "i led", "i owned", "i wrote", "i implemented",
            "my role was", "personally", "i was responsible", "i handled", "i created",
        ])
    if rung_id == "tradeoff":
        return any(p in text for p in [
            "decided", "chose", "trade-off", "tradeoff", "picked", "went with",
            "weighed", "versus", " vs ", "instead of", "the reason we",
        ])
    if rung_id == "outcome":
        if re.search(r"\b\d+(?:\.\d+)?\s*%", text):
            return True
        if re.search(r"\b\d{2,}\b", text):
            return True
        return any(w in text for w in [
            "users", "customers", "revenue", "latency", "p95", " ms ",
            "requests", "downtime", "growth", "roi", "retention", "saved",
        ])
    if rung_id == "retrospective":
        return any(p in text for p in [
            "looking back", "in hindsight", "would do differently",
            "if i had to", "with hindsight",
        ])
    return False


def _pick_followup_rung(
    target: Dict[str, Any],
    candidate_answer: str,
    exclude_stems: Optional[set] = None,
) -> Dict[str, Any]:
    """Pick the first ladder rung not covered by the answer and not stem-colliding.

    Always returns something so Q3/Q5 never go missing.
    `exclude_stems` is the set of 6-token stems already used (e.g. from Q3)
    so Q5 picks a different-opening rung when possible.
    """
    label = _shorten(target.get("label") or target.get("title") or "that", 60)
    exclude_stems = exclude_stems or set()
    fallback: Optional[Dict[str, Any]] = None
    for rung_id, template, qtype in _FOLLOWUP_LADDER:
        if _answer_covers_rung(rung_id, candidate_answer):
            continue
        text = template.format(label=label)
        stem = _stem_tokens(text)
        if stem in exclude_stems:
            if fallback is None:
                fallback = {"text": text, "question_type": qtype, "rung": rung_id}
            continue
        return {"text": text, "question_type": qtype, "rung": rung_id}
    # All non-colliding rungs exhausted — use the first fallback or first rung.
    if fallback:
        return fallback
    rung_id, template, qtype = _FOLLOWUP_LADDER[0]
    return {"text": template.format(label=label), "question_type": qtype, "rung": rung_id}


# ---------------------------------------------------------------------------
# Target selection helpers
# ---------------------------------------------------------------------------

def _pick_q1_skill(
    resume_analysis: Dict[str, Any],
    job: Dict[str, Any],
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Return (target, fallback_note).

    Tries to find a skill present in both the résumé and job requirements.
    If none overlap, returns an aspirational target on the top required skill.
    """
    required = {normalize_skill(s): s for s in (job.get("requiredSkills") or [])}
    resume_skills = {
        normalize_skill(s["skill"]): s
        for s in (resume_analysis.get("skills") or [])
    }
    matches: List[Tuple[int, str, str]] = []
    for norm, req_name in required.items():
        if norm in resume_skills:
            matches.append((resume_skills[norm].get("evidence_score", 0), req_name, resume_skills[norm]["skill"]))

    fallback_note: Optional[str] = None
    if matches:
        matches.sort(reverse=True)
        _, req_name, skill_name = matches[0]
        target = {
            "kind": "matched_skill",
            "key": f"q1::matched_skill::{normalize_skill(skill_name)}",
            "label": skill_name,
            "skill": skill_name,
            "required_name": req_name,
            "based_on": f"Skill: {_shorten(skill_name, 60)} matches role requirement",
            "objective": "practical_usage",
            "matched": True,
            "skip_scoring": True,
        }
        return target, None

    # Aspirational fallback
    if required:
        norm, req_name = next(iter(required.items()))
        fallback_note = f"No skill match found in résumé for Q1; asked aspirational question on {req_name!r}."
        target = {
            "kind": "matched_skill",
            "key": f"q1::aspire_skill::{norm}",
            "label": req_name,
            "skill": req_name,
            "required_name": req_name,
            "based_on": f"Skill: {_shorten(req_name, 50)} required by role, no direct résumé match",
            "objective": "practical_usage",
            "matched": False,
            "skip_scoring": True,
        }
        return target, fallback_note

    fallback_note = "No required skills defined for this role; Q1 skipped skill check."
    target = {
        "kind": "matched_skill",
        "key": "q1::role_fit",
        "label": job.get("title", "the role"),
        "skill": job.get("title", "the role"),
        "required_name": job.get("title", "the role"),
        "based_on": "No required skills defined",
        "objective": "role_fit",
        "matched": False,
        "skip_scoring": True,
    }
    return target, fallback_note


def _pick_q2_project(
    resume_analysis: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Pick the project with the most bullets; break ties by recency (index order)."""
    projects = resume_analysis.get("projects") or []
    if not projects:
        return None
    best_idx, best = max(enumerate(projects), key=lambda x: (len(x[1].get("bullets", [])), -x[0]))
    title = (best.get("title") or "").strip()
    label = _shorten(title, 60)
    based_on = f"Project: {_shorten(title, 69)}"
    return {
        "kind": "project",
        "key": f"q2::project::{title.lower()[:60]}",
        "label": label,
        "title": title,
        "bullets": best.get("bullets", []),
        "tech_used": best.get("tech_used", []),
        "based_on": based_on,
        "objective": "impact",
    }


def _pick_q2_role_as_project(
    resume_analysis: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Fallback for Q2 when there are no projects: use the most effective role."""
    roles = resume_analysis.get("roles") or []
    if not roles:
        return None
    best_idx, best = max(
        enumerate(roles),
        key=lambda x: (len(x[1].get("bullets", [])), -x[0]),
    )
    title = (best.get("title") or "").strip()
    company = (best.get("company") or best.get("product_name") or "").strip()
    subject = _make_role_subject(title, company)
    based_on = _make_based_on_role(title, company)
    return {
        "kind": "role_bullet",
        "key": f"q2::role::{subject.lower()[:60]}",
        "label": subject,
        "role_title": title,
        "company": company,
        "based_on": based_on,
        "bullets": best.get("bullets", []),
        "objective": "impact",
    }


def _role_effectiveness_score(role: Dict[str, Any]) -> Tuple[int, int, int]:
    """Score (quant_bullets, product_bullets, total_bullets) for Q4 ranking."""
    bullets = role.get("bullets") or []
    quant = 0
    product = 0
    for b in bullets:
        if re.search(r"\d+(?:\.\d+)?\s*%|\b\d{2,}(?:,\d{3})*\+?\s*(?:users?|customers?|ms|k|m|b|x)\b", b, re.IGNORECASE):
            quant += 1
        elif re.search(r"\b[A-Z][a-zA-Z0-9]+\b", b):
            product += 1
    return (quant, product, len(bullets))


def _pick_q4_role(
    resume_analysis: Dict[str, Any],
    q2_target: Optional[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Pick the most effective role that is not the same subject as Q2."""
    roles = resume_analysis.get("roles") or []
    q2_label = (q2_target.get("label") or "").lower()[:40] if q2_target else ""

    scored: List[Tuple] = []
    for i, role in enumerate(roles):
        title = (role.get("title") or "").strip()
        company = (role.get("company") or role.get("product_name") or "").strip()
        subject = _make_role_subject(title, company)
        # Skip if the subject matches Q2's label
        if q2_label and subject.lower()[:40] == q2_label:
            continue
        # Also skip if Q2 was a project whose title matches this company
        if q2_target and q2_target.get("kind") == "project":
            q2_title = (q2_target.get("title") or "").lower()
            if company.lower() == q2_title or title.lower() == q2_title:
                continue
        quant, prod, total = _role_effectiveness_score(role)
        scored.append((quant, prod, total, i, role, title, company, subject))

    if not scored:
        return None
    scored.sort(key=lambda x: (-x[0], -x[1], -x[2], x[3]))
    _, _, _, _, role, title, company, subject = scored[0]
    based_on = _make_based_on_role(title, company)
    return {
        "kind": "role_bullet",
        "key": f"q4::role::{subject.lower()[:60]}",
        "label": subject,
        "role_title": title,
        "company": company,
        "based_on": based_on,
        "bullets": role.get("bullets", []),
        "objective": "problem_solving",
    }


def _pick_q4_second_project(
    resume_analysis: Dict[str, Any],
    q2_target: Optional[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Fallback for Q4 when no suitable role exists: use the second-best project."""
    projects = resume_analysis.get("projects") or []
    q2_label = (q2_target.get("label") or "").lower()[:40] if q2_target else ""
    candidates = [
        (len(p.get("bullets", [])), -i, p)
        for i, p in enumerate(projects)
        if _shorten((p.get("title") or ""), 60).lower()[:40] != q2_label
    ]
    if not candidates:
        return None
    candidates.sort(reverse=True)
    _, _, best = candidates[0]
    title = (best.get("title") or "").strip()
    label = _shorten(title, 60)
    based_on = f"Project: {_shorten(title, 69)}"
    return {
        "kind": "project",
        "key": f"q4::project2::{title.lower()[:60]}",
        "label": label,
        "title": title,
        "bullets": best.get("bullets", []),
        "tech_used": best.get("tech_used", []),
        "based_on": based_on,
        "objective": "problem_solving",
    }


def _make_role_subject(title: str, company_or_product: str) -> str:
    """Build a ≤60-char subject for a role."""
    if company_or_product:
        return _shorten(f"{title} at {company_or_product}", 60)
    return _shorten(title, 60)


def _make_based_on_role(title: str, company_or_product: str) -> str:
    """Build a ≤80-char basedOn caption for a role."""
    if company_or_product:
        return _shorten(f"Role: {title} at {company_or_product}", 80)
    return _shorten(f"Role: {title}", 80)


# ---------------------------------------------------------------------------
# Question text generators
# ---------------------------------------------------------------------------

def _q1_question(target: Dict[str, Any]) -> Dict[str, Any]:
    skill = target["skill"]
    if target.get("matched"):
        text = (
            f"Your résumé lists {skill} and this role needs it. "
            f"Tell me about the last time you used it on real work and what came out of it."
        )
        qtype = "practical_usage"
    elif target.get("objective") == "role_fit":
        text = f"What interests you about this {target.get('label', 'role')} role?"
        qtype = "role_fit"
    else:
        text = (
            f"This role needs {skill}. "
            f"Tell me about the closest work you have done to it."
        )
        qtype = "practical_usage"
    return {"text": text, "question_type": qtype}


def _q2_question(target: Dict[str, Any]) -> Dict[str, Any]:
    label = target.get("label") or target.get("title") or "this"
    if target["kind"] == "project":
        text = f"Walk me through {label}. What were you building and what was your role on it?"
    else:
        # Role used as project fallback
        text = f"Walk me through your work on {label}. What were you building and what was your role in it?"
    return {"text": text, "question_type": "practical_usage"}


def _q4_question(target: Dict[str, Any]) -> Dict[str, Any]:
    role_title = target.get("role_title") or target.get("label") or "that role"
    company = target.get("company") or ""
    if company:
        text = (
            f"At {company} you worked as {role_title}. "
            f"Pick the one thing from that time you are most proud of and walk me through it."
        )
    elif target["kind"] == "project":
        # Q4 fell back to a second project
        label = target.get("label") or target.get("title") or "this"
        text = f"Walk me through {label}. What was the most valuable thing you delivered and how did you get there?"
    else:
        text = (
            f"As {role_title}, pick the one thing from that role you are most proud of "
            f"and walk me through it."
        )
    return {"text": text, "question_type": "problem_solving"}


# ---------------------------------------------------------------------------
# Session state
# ---------------------------------------------------------------------------

def create_initial_state(
    resume_analysis: Dict[str, Any],
    job: Dict[str, Any],
) -> Dict[str, Any]:
    jd_text = compose_description(
        title=job.get("title", "the role"),
        description=job.get("description", ""),
        required_skills=job.get("requiredSkills", []),
    )
    legacy_plan = plan_interview(
        required_skills=job.get("requiredSkills", []),
        preferred_skills=[],
        candidate_skill_evidence=resume_analysis.get("skill_evidence", {}),
    )

    # Pre-select targets for the fixed 5-Q contract.
    q1_target, q1_note = _pick_q1_skill(resume_analysis, job)
    q2_target = _pick_q2_project(resume_analysis)
    q2_fallback_note: Optional[str] = None
    if q2_target is None:
        q2_target = _pick_q2_role_as_project(resume_analysis)
        if q2_target is not None:
            q2_fallback_note = (
                f"No Projects section found; Q2 uses role {q2_target.get('label', '')!r} in project style."
            )
        else:
            q2_fallback_note = "No Projects or Experience sections found; Q2 omitted."

    q4_target = _pick_q4_role(resume_analysis, q2_target)
    q4_fallback_note: Optional[str] = None
    if q4_target is None:
        q4_target = _pick_q4_second_project(resume_analysis, q2_target)
        if q4_target is not None:
            q4_fallback_note = (
                f"No separate Experience role found; Q4 uses a second project {q4_target.get('label', '')!r}."
            )
        else:
            q4_fallback_note = "No separate role or second project found; Q4 reuses Q2 subject."
            q4_target = q2_target  # last resort: repeat subject

    prefill_notes = [n for n in [q1_note, q2_fallback_note, q4_fallback_note] if n]

    state: Dict[str, Any] = {
        # 5-Q contract
        "question_index": 0,
        "q1_target": q1_target,
        "q2_target": q2_target,
        "q4_target": q4_target,
        "prefill_notes": prefill_notes,

        # Legacy fields app.py reads
        "job_title": job.get("title", "the role"),
        "jd_text": jd_text,
        "interview_plan": legacy_plan,
        "last_target": None,
        "last_question_type": None,
        "last_question_text": None,
        "status": "active",
        "questions_asked": 0,
        "followups_asked": 0,

        # Evidence tracking
        "skill_evidence": {},
        "completed_keys": [],
        "key_attempts": {},

        # engine_notes collected throughout
        "engine_notes": [],

        # Unused but kept to avoid KeyError in any downstream reader
        "entity_queue": [],
        "followup_used_this_turn": False,
        "asked_subjects": [],
        "asked_sections": [],
        "asked_rungs": {},
        "asked_stems": [],
        "skipped_sections": [],
        "max_key_attempts": 1,
        "max_followups_per_question": 1,
        "max_main_questions": 6,
    }

    if _DEBUG:
        logger.info(
            "[INTERVIEW_ENGINE] create_initial_state: job=%r q1=%r q2=%r q4=%r prefill_notes=%s",
            job.get("title"),
            q1_target and q1_target.get("label"),
            q2_target and q2_target.get("label"),
            q4_target and q4_target.get("label"),
            prefill_notes,
        )
    return state


# ---------------------------------------------------------------------------
# Confidence / evidence (unchanged from previous version)
# ---------------------------------------------------------------------------

def assess_skill_confidence(skill_evidence: Dict[str, Any]) -> Dict[str, Any]:
    score = skill_evidence["score"]
    if score >= 4:
        status, confidence, cont = "sufficient", "high", False
    elif score >= 2:
        status, confidence, cont = "partial", "medium", True
    else:
        status, confidence, cont = "insufficient", "low", True
    return {
        "skill": skill_evidence["skill"], "status": status, "confidence": confidence,
        "score": score, "max_score": skill_evidence["max_score"], "continue_testing": cont,
    }


def _fold_evidence(state: Dict[str, Any], new_evidence: Dict[str, Any]) -> None:
    key = new_evidence["skill"]
    existing = state["skill_evidence"].get(key)
    answers_history = list(existing.get("answers", [])) if existing else []
    if existing and not answers_history and existing.get("answer"):
        answers_history.append({
            "score": existing["score"], "confidence": existing["confidence"],
            "evidence": existing["evidence"], "answer": existing["answer"],
        })
    answers_history.append({
        "score": new_evidence["score"], "confidence": new_evidence["confidence"],
        "evidence": new_evidence["evidence"], "answer": new_evidence["answer"],
    })
    merged = (existing or {}).copy()
    merged.update({
        "skill": key,
        "score": max(new_evidence["score"], (existing or {}).get("score", 0)),
        "max_score": new_evidence["max_score"],
        "confidence": new_evidence["confidence"] if new_evidence["score"] >= (existing or {}).get("score", 0) else existing["confidence"],
        "demonstrated": new_evidence["demonstrated"] if new_evidence["score"] >= (existing or {}).get("score", 0) else existing["demonstrated"],
        "evidence": sorted(set((existing or {}).get("evidence", []) + new_evidence["evidence"])),
        "answer": new_evidence["answer"] if new_evidence["score"] >= (existing or {}).get("score", 0) else existing["answer"],
        "answers": answers_history,
        "attempts": len(answers_history),
    })
    state["skill_evidence"][key] = merged
    confidence = assess_skill_confidence(merged)
    if not confidence["continue_testing"] and key not in state["completed_keys"]:
        state["completed_keys"].append(key)


def _score_candidate_answer(state: Dict[str, Any], target: Dict[str, Any], candidate_text: str) -> List[Dict[str, Any]]:
    """Score the candidate's answer and return evidence_notes for app.py."""
    if not target or not candidate_text.strip():
        return []
    if target.get("skip_scoring"):
        # Rapport/wrap-up questions (Q1, Q6) are not competency evidence.
        return []
    key = target["key"]
    qtype = state.get("last_question_type") or "practical_usage"
    analysis = analyze_answer(candidate_text)
    scored = score_answer(analysis, qtype)
    new_evidence = build_skill_evidence(key, candidate_text, analysis, scored)
    _fold_evidence(state, new_evidence)
    confidence = assess_skill_confidence(state["skill_evidence"][key])
    return [{
        "skill": target.get("label") or key,
        "score": new_evidence["score"],
        "max_score": new_evidence["max_score"],
        "confidence": confidence["confidence"],
        "demonstrated": new_evidence["demonstrated"],
        "signals": new_evidence["evidence"],
        "based_on": target.get("based_on", ""),
    }]


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

UNPARSEABLE_MESSAGES: Dict[str, str] = {
    "no_text_extracted": (
        "I could not read any text from the file you uploaded. "
        "If you have a text-based PDF, please re-upload it and we can start the interview."
    ),
    "no_resume_signals": (
        "The file you uploaded does not look like a resume. "
        "Please upload your resume and we can start."
    ),
}


def _unparseable_state(reason: str, job: Dict[str, Any]) -> Dict[str, Any]:
    text = UNPARSEABLE_MESSAGES.get(reason, UNPARSEABLE_MESSAGES["no_resume_signals"])
    return {
        "job_title": job.get("title", "the role"),
        "entity_queue": [],
        "status": "cannot_interview",
        "unparseable_reason": reason,
        "unparseable_text": text,
        "skill_evidence": {},
        "completed_keys": [],
        "key_attempts": {},
        "last_target": None,
        "last_question_type": None,
        "last_question_text": None,
        "followup_used_this_turn": False,
        "questions_asked": 0,
        "followups_asked": 0,
        "max_key_attempts": 0,
        "max_main_questions": 0,
        "max_followups_per_question": 0,
        "interview_plan": [],
        "question_index": 0,
        "q1_target": None,
        "q2_target": None,
        "q4_target": None,
        "prefill_notes": [],
        "engine_notes": [],
    }


def first_question(resume_analysis: Dict[str, Any], job: Dict[str, Any]) -> Dict[str, Any]:
    """Build state and return Q1 (skill opener)."""
    if resume_analysis.get("parseable") is False:
        reason = resume_analysis.get("reason") or "no_resume_signals"
        state = _unparseable_state(reason, job)
        return {
            "state": state,
            "message": {
                "text": state["unparseable_text"],
                "basedOn": "Resume could not be parsed",
                "questionTag": "clarification",
                "questionIndex": None,
            },
        }

    state = create_initial_state(resume_analysis, job)
    target = state["q1_target"]

    fallback = _q1_question(target)
    llm_result = llm_question_gen.generate_question("q1_role_interest", {
        "job_title": job.get("title", "the role"),
        "job_description": job.get("description", ""),
        "skill_label": target.get("skill", ""),
        "matched": target.get("matched", False),
    })
    if llm_result is not None:
        q = {"text": llm_result["text"], "based_on": llm_result["based_on"], "question_type": fallback["question_type"]}
    else:
        state.setdefault("engine_notes", []).append("LLM unavailable for Q1; used template fallback.")
        q = {"text": fallback["text"], "based_on": target["based_on"], "question_type": fallback["question_type"]}
    state["question_index"] = 1
    state["last_target"] = target
    state["last_question_type"] = q["question_type"]
    state["last_question_text"] = q["text"]
    state["questions_asked"] = 1
    state["key_attempts"][target["key"]] = 1

    if _DEBUG:
        logger.info(
            "[INTERVIEW_ENGINE] Q1: label=%r based_on=%r",
            target.get("label"), target.get("based_on"),
        )

    return {
        "state": state,
        "message": {
            "text": q["text"],
            "basedOn": q["based_on"],
            "questionTag": _question_tag(q["question_type"]),
            "questionIndex": 1,
        },
    }


def next_question(state: Dict[str, Any], candidate_text: str) -> Dict[str, Any]:
    """Score the latest answer and return the next question in the 5-Q sequence."""
    if state.get("status") == "cannot_interview":
        return {
            "state": state,
            "done": True,
            "message": {
                "text": state.get("unparseable_text", UNPARSEABLE_MESSAGES["no_resume_signals"]),
                "basedOn": "Resume could not be parsed",
                "questionTag": "clarification",
                "questionIndex": None,
            },
            "evidence_notes": [],
        }

    qi = state.get("question_index", 0)
    last_target = state.get("last_target")
    evidence_notes = _score_candidate_answer(state, last_target, candidate_text)

    # -----------------------------------------------------------------------
    # Advance to the next question based on current index.
    # -----------------------------------------------------------------------

    if qi == 1:
        # Q2 — project core
        target = state["q2_target"]
        if target is None:
            # No content at all — produce a generic role-fit question.
            target = {
                "kind": "role_fit",
                "key": "q2::role_fit",
                "label": state["job_title"],
                "based_on": "No résumé content available",
                "objective": "role_fit",
            }
        fallback = _q2_question(target)
        llm_result = llm_question_gen.generate_question("q2_project", {
            "job_title": state.get("job_title", "the role"),
            "target_label": target.get("label") or target.get("title") or "",
            "bullets": target.get("bullets") or [],
            "tech_used": target.get("tech_used") or [],
        })
        if llm_result is not None:
            q = {"text": llm_result["text"], "based_on": llm_result["based_on"], "question_type": fallback["question_type"]}
        else:
            state.setdefault("engine_notes", []).append("LLM unavailable for Q2; used template fallback.")
            q = {"text": fallback["text"], "based_on": target["based_on"], "question_type": fallback["question_type"]}
        state["question_index"] = 2
        state["last_target"] = target
        state["last_question_type"] = q["question_type"]
        state["last_question_text"] = q["text"]
        state["questions_asked"] += 1
        state["key_attempts"][target["key"]] = state["key_attempts"].get(target["key"], 0) + 1
        if _DEBUG:
            logger.info("[INTERVIEW_ENGINE] Q2: label=%r based_on=%r", target.get("label"), target.get("based_on"))
        return {
            "state": state,
            "done": False,
            "message": {
                "text": q["text"],
                "basedOn": q["based_on"],
                "questionTag": _question_tag(q["question_type"]),
                "questionIndex": 2,
            },
            "evidence_notes": evidence_notes,
        }

    if qi == 2:
        # Q3 — follow-up on Q2, grounded in the candidate's own Q2 answer.
        target = state["q2_target"]
        fallback = _pick_followup_rung(target, candidate_text)
        llm_result = llm_question_gen.generate_question("q3_followup", {
            "job_title": state.get("job_title", "the role"),
            "target_label": target.get("label") or target.get("title") or "",
            "bullets": target.get("bullets") or [],
            "prior_answer": candidate_text,
        })
        if llm_result is not None:
            follow = {"text": llm_result["text"], "based_on": llm_result["based_on"], "question_type": fallback["question_type"]}
        else:
            state.setdefault("engine_notes", []).append("LLM unavailable for Q3; used template fallback.")
            follow = {"text": fallback["text"], "based_on": target["based_on"], "question_type": fallback["question_type"]}
        # Save the Q3 stem/text/answer so Q5 can avoid the same opening/angle
        # and can check the candidate's two follow-up answers for consistency.
        state["_q3_stem"] = _stem_tokens(follow["text"])
        state["_q3_followup_text"] = follow["text"]
        state["_q3_answer"] = candidate_text
        state["question_index"] = 3
        state["last_target"] = target
        state["last_question_type"] = follow["question_type"]
        state["last_question_text"] = follow["text"]
        state["questions_asked"] += 1
        state["followups_asked"] += 1
        if _DEBUG:
            logger.info("[INTERVIEW_ENGINE] Q3 (followup on Q2): label=%r", target.get("label"))
        return {
            "state": state,
            "done": False,
            "message": {
                "text": follow["text"],
                "basedOn": follow["based_on"],
                "questionTag": _question_tag(follow["question_type"], is_followup=True),
                "questionIndex": 3,
            },
            "evidence_notes": evidence_notes,
        }

    if qi == 3:
        # Q4 — most effective role
        target = state["q4_target"]
        if target is None:
            # Absolute last resort: role-fit question
            target = {
                "kind": "role_fit",
                "key": "q4::role_fit",
                "label": state["job_title"],
                "based_on": "No résumé content available",
                "objective": "role_fit",
            }
        fallback = _q4_question(target)
        llm_result = llm_question_gen.generate_question("q4_experience", {
            "job_title": state.get("job_title", "the role"),
            "role_label": target.get("label") or target.get("role_title") or "",
            "bullets": target.get("bullets") or [],
        })
        if llm_result is not None:
            q = {"text": llm_result["text"], "based_on": llm_result["based_on"], "question_type": fallback["question_type"]}
        else:
            state.setdefault("engine_notes", []).append("LLM unavailable for Q4; used template fallback.")
            q = {"text": fallback["text"], "based_on": target["based_on"], "question_type": fallback["question_type"]}
        state["question_index"] = 4
        state["last_target"] = target
        state["last_question_type"] = q["question_type"]
        state["last_question_text"] = q["text"]
        state["questions_asked"] += 1
        state["key_attempts"][target["key"]] = state["key_attempts"].get(target["key"], 0) + 1
        if _DEBUG:
            logger.info("[INTERVIEW_ENGINE] Q4: label=%r based_on=%r", target.get("label"), target.get("based_on"))
        return {
            "state": state,
            "done": False,
            "message": {
                "text": q["text"],
                "basedOn": q["based_on"],
                "questionTag": _question_tag(q["question_type"]),
                "questionIndex": 4,
            },
            "evidence_notes": evidence_notes,
        }

    if qi == 4:
        # Q5 — follow-up on Q4, grounded in the candidate's own Q4 answer;
        # avoid the same 6-token stem/angle Q3 used.
        target = state["q4_target"]
        q3_stem = state.get("_q3_stem")
        exclude = {q3_stem} if q3_stem else set()
        fallback = _pick_followup_rung(target, candidate_text, exclude_stems=exclude)
        llm_result = llm_question_gen.generate_question("q5_followup", {
            "job_title": state.get("job_title", "the role"),
            "role_label": target.get("label") or target.get("role_title") or "",
            "bullets": target.get("bullets") or [],
            "prior_answer": candidate_text,
            "other_followup_text": state.get("_q3_followup_text", ""),
            "other_followup_answer": state.get("_q3_answer", ""),
        })
        if llm_result is not None:
            follow = {"text": llm_result["text"], "based_on": llm_result["based_on"], "question_type": fallback["question_type"]}
        else:
            state.setdefault("engine_notes", []).append("LLM unavailable for Q5; used template fallback.")
            follow = {"text": fallback["text"], "based_on": target["based_on"], "question_type": fallback["question_type"]}
        state["question_index"] = 5
        state["last_target"] = target
        state["last_question_type"] = follow["question_type"]
        state["last_question_text"] = follow["text"]
        state["questions_asked"] += 1
        state["followups_asked"] += 1
        if _DEBUG:
            logger.info("[INTERVIEW_ENGINE] Q5 (followup on Q4): label=%r", target.get("label"))
        return {
            "state": state,
            "done": False,
            "message": {
                "text": follow["text"],
                "basedOn": follow["based_on"],
                "questionTag": _question_tag(follow["question_type"], is_followup=True),
                "questionIndex": 5,
            },
            "evidence_notes": evidence_notes,
        }

    if qi == 5:
        # Q6 — static closing question. Not LLM-generated (no personalization
        # payoff justifies another network round-trip for a wrap-up ask) and
        # not scored (skip_scoring=True; a rapport/wrap-up question, not
        # competency evidence).
        target = {
            "kind": "closer",
            "key": "q6::closer",
            "label": "closing",
            "based_on": "Wrap-up",
            "objective": "communication",
            "skip_scoring": True,
        }
        text = (
            "Is there anything about your background or this role we haven't "
            "covered that you'd like to add before we wrap up?"
        )
        state["question_index"] = 6
        state["last_target"] = target
        state["last_question_type"] = "closer"
        state["last_question_text"] = text
        state["questions_asked"] += 1
        if _DEBUG:
            logger.info("[INTERVIEW_ENGINE] Q6 (closer)")
        return {
            "state": state,
            "done": False,
            "message": {
                "text": text,
                "basedOn": target["based_on"],
                "questionTag": "communication",
                "questionIndex": 6,
            },
            "evidence_notes": evidence_notes,
        }

    # qi == 6 (or beyond): interview complete.
    state["status"] = "complete"
    notes = list(state.get("prefill_notes") or []) + list(state.get("engine_notes") or [])
    state["engine_notes"] = notes
    if _DEBUG:
        logger.info(
            "[INTERVIEW_ENGINE] Interview complete after %s questions. notes=%s",
            state["questions_asked"], notes,
        )
    return {
        "state": state,
        "done": True,
        "message": None,
        "evidence_notes": evidence_notes,
        "engine_notes": notes,
    }
