"""
Job intelligence engine.

Wrapped from 02_job_intelligence.ipynb. Pure functions kept verbatim; the
hardcoded JD string was replaced by `analyze(job_description)` as the entry
point, and `plan_interview(jd_sections, candidate_skill_evidence)` composes the
matched + missing-required plan the interview engine consumes.
"""
from __future__ import annotations

import logging
import os
import re
from typing import Any, Dict, List, Set

logger = logging.getLogger("hiremind.job")
logger.setLevel(logging.INFO)

_DEBUG = os.environ.get("HIREMIND_DEBUG", "1") != "0"

# -----------------------------------------------------------------------------
# Constants (from notebook)
# -----------------------------------------------------------------------------

JD_HEADERS: Dict[str, List[str]] = {
    "about": ["about the role"],
    "responsibilities": ["responsibilities", "key responsibilities"],
    "required_skills": ["required skills", "requirements", "must have"],
    "preferred_skills": ["preferred skills", "nice to have", "good to have"],
    "experience": ["experience level", "experience"],
    "competencies": ["key competencies", "competencies"],
}

SKILL_ALIASES: Dict[str, str] = {
    "genai": "generative ai",
    "generative ai": "generative ai",
    "ml": "machine learning",
    "machine learning": "machine learning",
    "nlp": "nlp",
    "scikit learn": "scikit-learn",
    "sklearn": "scikit-learn",
}

REQUIRED_SKILL_IMPORTANCE: Dict[str, int] = {
    "machine learning": 5, "python": 5, "scikit-learn": 4, "numpy": 4, "rest apis": 3, "git": 2,
}

SKILL_IMPORTANCE: Dict[str, int] = {
    "python": 5, "machine learning": 5, "scikit-learn": 4, "numpy": 4, "pandas": 4,
    "sql": 3, "generative ai": 4, "mongodb": 2, "rest apis": 3, "git": 2,
}

MATCHED_SLOTS = 4
MISSING_SLOTS = 2
MAX_QUESTIONS = 6

QUESTION_OBJECTIVES: List[str] = ["impact", "technical_depth", "practical_usage", "problem_solving", "ownership"]

# -----------------------------------------------------------------------------
# Parsing (from notebook)
# -----------------------------------------------------------------------------

def extract_job_title(text: str):
    match = re.search(r"Job Title:\s*(.+)", text, flags=re.IGNORECASE)
    return match.group(1).strip() if match else None


def detect_jd_sections(text: str) -> Dict[str, List[str]]:
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    sections: Dict[str, List[str]] = {"header": []}
    current = "header"
    for line in lines:
        normalized = line.lower().rstrip(":")
        detected = None
        for section_name, headers in JD_HEADERS.items():
            if normalized in headers:
                detected = section_name; break
        if detected:
            current = detected
            sections.setdefault(current, [])
        else:
            sections[current].append(line)
    return sections


def clean_skill_list(lines: List[str]) -> List[str]:
    skills: List[str] = []
    for line in lines:
        line = line.lstrip("-").strip()
        for part in re.split(r"\s+or\s+", line, flags=re.IGNORECASE):
            if part.strip():
                skills.append(part.strip())
    return skills


def normalize_skill(skill: str) -> str:
    normalized = skill.lower().strip().replace(".", "").replace("_", " ")
    return SKILL_ALIASES.get(normalized, normalized)


# -----------------------------------------------------------------------------
# Matching + planning (adapted from notebook)
# -----------------------------------------------------------------------------

def _best_evidence_context(skill: str, skill_evidence: Dict[str, Any]):
    data = skill_evidence.get(skill)
    if not data: return None
    evidence_list = data.get("evidence", [])
    if not evidence_list: return None
    strongest = max(evidence_list, key=lambda x: x["weight"])
    return strongest["context"]


def plan_interview(
    required_skills: List[str],
    preferred_skills: List[str],
    candidate_skill_evidence: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Combines job requirements with candidate evidence into a prioritised plan."""
    required_normalized: Set[str] = {normalize_skill(s) for s in required_skills}
    preferred_normalized: Set[str] = {normalize_skill(s) for s in preferred_skills}
    candidate_normalized: Set[str] = {normalize_skill(s) for s in candidate_skill_evidence}

    def relevance(skill: str) -> int:
        n = normalize_skill(skill)
        if n in required_normalized: return 3
        if n in preferred_normalized: return 2
        return 0

    job_aware: List[Dict[str, Any]] = []
    for skill, data in candidate_skill_evidence.items():
        rel = relevance(skill)
        evidence_score = data["evidence_score"]
        verification_need = 2 if evidence_score <= 1 else 1 if evidence_score <= 3 else 0
        base_priority = 3 * rel + 2 * evidence_score + verification_need
        importance = SKILL_IMPORTANCE.get(normalize_skill(skill), 1)
        job_aware.append({
            "skill": skill,
            "evidence_score": evidence_score,
            "job_relevance_score": rel,
            "verification_need": verification_need,
            "importance": importance,
            "priority": base_priority + importance,
            "source": "matched",
            "based_on_context": _best_evidence_context(skill, candidate_skill_evidence),
        })

    matched = sorted([t for t in job_aware if t["job_relevance_score"] > 0],
                     key=lambda x: x["priority"], reverse=True)[:MATCHED_SLOTS]

    # Preserve the recruiter's casing for display, keyed by the normalised form.
    required_display = {normalize_skill(s): s for s in required_skills}
    missing_required = sorted([
        {
            "skill": required_display.get(skill_norm, skill_norm),
            "source": "missing_required",
            "importance": REQUIRED_SKILL_IMPORTANCE.get(skill_norm, 1),
            "priority": REQUIRED_SKILL_IMPORTANCE.get(skill_norm, 1),
            "based_on_context": None,
        }
        for skill_norm in (required_normalized - candidate_normalized)
    ], key=lambda x: x["importance"], reverse=True)[:MISSING_SLOTS]

    plan: List[Dict[str, Any]] = []
    for i, item in enumerate(matched):
        item["objective"] = QUESTION_OBJECTIVES[i % len(QUESTION_OBJECTIVES)]
        plan.append(item)
    for item in missing_required:
        item["objective"] = "missing_skill_verification"
        plan.append(item)

    return plan[:MAX_QUESTIONS]


# -----------------------------------------------------------------------------
# Entry point
# -----------------------------------------------------------------------------

def analyze(job_description: str) -> Dict[str, Any]:
    """Parse a job description string; the recruiter page composes it from title/skills/description.

    The job title is used only for addressing the role in copy — it is never
    promoted into `required_skills` or `preferred_skills`, even when the
    recruiter created the role with only a title and no description.
    """
    sections = detect_jd_sections(job_description)
    title = extract_job_title(job_description)
    required = clean_skill_list(sections.get("required_skills", []))
    preferred = clean_skill_list(sections.get("preferred_skills", []))

    # Defence in depth: if any skill-list entry accidentally equals the title
    # (e.g. a stub JD that lists the title under "Required Skills:"), drop it.
    if title:
        title_norm = normalize_skill(title)
        required = [s for s in required if normalize_skill(s) != title_norm]
        preferred = [s for s in preferred if normalize_skill(s) != title_norm]

    result = {
        "title": title,
        "sections": sections,
        "required_skills": required,
        "preferred_skills": preferred,
        "required_normalized": sorted({normalize_skill(s) for s in required}),
        "preferred_normalized": sorted({normalize_skill(s) for s in preferred}),
    }

    if _DEBUG:
        logger.info("[JOB_ENGINE] raw_jd_first_500=%r", job_description[:500])
        logger.info(
            "[JOB_ENGINE] title=%r required_skills=%s preferred_skills=%s responsibilities=%s",
            title, required, preferred,
            [l for l in sections.get("responsibilities", [])],
        )

    return result


def compose_description(title: str, description: str, required_skills: List[str]) -> str:
    """Assemble the free-text block the parser expects, from the recruiter's structured fields."""
    parts: List[str] = []
    if title: parts.append(f"Job Title: {title}\n")
    if description: parts.append(f"About the Role:\n{description}\n")
    if required_skills:
        parts.append("Required Skills:")
        for skill in required_skills:
            parts.append(f"- {skill}")
    return "\n".join(parts)
