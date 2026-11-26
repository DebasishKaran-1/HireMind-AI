"""
Composite + per-competency scoring.

Formula is documented below and applied in one place so the recruiter can tune
these numbers later without touching the interview engine. Nothing is invented:
if the engine hasn't produced scored evidence for a competency, the score is
None and the UI is expected to show "Not enough evidence".

Rule:
  * Per competency = mean of (score / max_score) for answers with that question tag,
    rounded to 0-100.
  * Composite    = weighted mean of competency scores (weights below).
  * Label        = Strong evidence >= 75, Some gaps 50-74, Limited evidence < 50.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from .interview_engine import QUESTION_TAG_MAP

COMPETENCIES: List[Tuple[str, str]] = [
    ("product_thinking", "Product thinking"),
    ("analytical", "Analytical ability"),
    ("communication", "Communication"),
    ("execution", "Execution"),
]

# Equal weight by default. Easy to tune per-role later.
COMPETENCY_WEIGHTS: Dict[str, float] = {
    "product_thinking": 1.0,
    "analytical": 1.0,
    "communication": 1.0,
    "execution": 1.0,
}

STRONG_THRESHOLD = 75
PARTIAL_THRESHOLD = 50


def _question_tag_for(question_type: Optional[str]) -> str:
    return QUESTION_TAG_MAP.get(question_type or "", "role_fit")


def _communication_score(analyses: List[Dict[str, Any]]) -> Optional[int]:
    """
    Nothing in the notebooks emits a 'communication' tag explicitly, so derive
    it from the shape of the answers the candidate actually produced: enough
    length and not vague, averaged across all turns.
    """
    graded = [a for a in analyses if a is not None]
    if not graded: return None
    hits = sum((1 if a.get("sufficient_length") else 0) + (0 if a.get("vague") else 1) for a in graded)
    total = len(graded) * 2
    return round((hits / total) * 100) if total else None


def compute(
    transcript: List[Dict[str, Any]],
    scored_answers: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """`scored_answers[i]` corresponds to the i-th candidate turn; contains analysis, score, tag."""
    by_tag: Dict[str, List[float]] = {tag: [] for tag, _ in COMPETENCIES}
    counts: Dict[str, int] = {tag: 0 for tag, _ in COMPETENCIES}

    for item in scored_answers:
        tag = _question_tag_for(item.get("question_type"))
        if tag not in by_tag: continue
        score = item.get("score") or {}
        s, m = score.get("score"), score.get("max_score")
        if s is None or not m: continue
        by_tag[tag].append(s / m)
        counts[tag] += 1

    # Communication derived separately (see rationale above).
    comm = _communication_score([a.get("analysis") for a in scored_answers])
    if comm is not None:
        by_tag["communication"].append(comm / 100)
        counts["communication"] = max(counts["communication"], len([a for a in scored_answers if a.get("analysis")]))

    competencies: List[Dict[str, Any]] = []
    for tag, label in COMPETENCIES:
        ratios = by_tag[tag]
        if not ratios:
            competencies.append({"tag": tag, "label": label, "score": None, "answersConsidered": 0})
            continue
        competencies.append({
            "tag": tag, "label": label,
            "score": round(sum(ratios) / len(ratios) * 100),
            "answersConsidered": counts[tag],
        })

    weighted = [(c["score"], COMPETENCY_WEIGHTS.get(c["tag"], 1.0)) for c in competencies if c["score"] is not None]
    if weighted:
        total_weight = sum(w for _, w in weighted)
        composite = round(sum(s * w for s, w in weighted) / total_weight)
    else:
        composite = None

    if composite is None:
        label = "Limited evidence"
    elif composite >= STRONG_THRESHOLD:
        label = "Strong evidence"
    elif composite >= PARTIAL_THRESHOLD:
        label = "Some gaps"
    else:
        label = "Limited evidence"

    return {
        "overall": {"score": composite, "label": label},
        "competencies": competencies,
    }


def evidence_strength(overall_score: Optional[int]) -> str:
    """The dashboard's one-word judgement. Matches the thresholds above."""
    if overall_score is None: return "limited"
    if overall_score >= STRONG_THRESHOLD: return "strong"
    if overall_score >= PARTIAL_THRESHOLD: return "some_gaps"
    return "limited"
