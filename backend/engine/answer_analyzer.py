"""
Answer analyzer.

Wrapped from 03_answer_analyzer.ipynb (the final definitions each function
reaches). `analyze_answer` scans an answer for ownership / approach / impact /
measurement signals; `score_answer` turns those signals into a 0-5 score keyed
by question type. `build_skill_evidence` pairs the two for downstream state.
"""
from __future__ import annotations

from typing import Any, Dict, List
import re

# -----------------------------------------------------------------------------
# Answer analysis
# -----------------------------------------------------------------------------

def analyze_answer(answer: str) -> Dict[str, Any]:
    text = answer.strip()
    text_lower = text.lower()
    word_count = len(text.split())

    sufficient_length = word_count >= 20

    ownership_patterns = [
        r"\bi\b", r"\bmy\b", r"\bmyself\b", r"\bi designed\b", r"\bi built\b",
        r"\bi implemented\b", r"\bi developed\b", r"\bi created\b", r"\bi led\b",
        r"\bi worked\b", r"\bi used\b",
    ]
    ownership = any(re.search(p, text_lower) for p in ownership_patterns)

    metric_patterns = [
        r"\b\d+(?:\.\d+)?%", r"\b\d+\+", r"\b\d+x\b", r"(₹|\$|€)\s?\d+",
        r"\b\d+(?:\.\d+)?\s*(users|customers|seconds|minutes|hours|days|ms)\b",
    ]
    measurable_result = any(re.search(p, text_lower) for p in metric_patterns)

    approach_words = [
        "because", "first", "then", "after", "using", "used", "loaded", "cleaned",
        "handled", "removed", "filtered", "grouped", "transformed", "processed",
        "analyzed", "queried", "integrated", "configured", "validated",
        "implemented", "designed", "approach", "method", "process", "so that",
        "in order to",
    ]
    approach_explained = any(word in text_lower for word in approach_words)

    impact_words = [
        "improved", "increased", "decreased", "reduced", "saved", "resulted",
        "achieved", "impact", "outcome", "growth", "faster", "better",
        "made", "helped", "enabled", "allowed", "identified", "easier",
        "useful", "efficient", "reliable",
    ]
    impact_mentioned = any(word in text_lower for word in impact_words)

    vague_phrases = [
        "we did it", "it was good", "it worked", "i don't know", "not sure",
        "something like", "basically yes",
    ]
    vague = word_count < 10 or any(phrase in text_lower for phrase in vague_phrases)

    return {
        "word_count": word_count,
        "sufficient_length": sufficient_length,
        "ownership": ownership,
        "measurable_result": measurable_result,
        "approach_explained": approach_explained,
        "impact_mentioned": impact_mentioned,
        "vague": vague,
    }


# -----------------------------------------------------------------------------
# Scoring
# -----------------------------------------------------------------------------

def score_answer(analysis: Dict[str, Any], question_type: str) -> Dict[str, Any]:
    score = 0
    reasons: List[str] = []
    max_score = 5

    if question_type == "impact":
        if analysis["ownership"]: score += 1; reasons.append("ownership")
        if analysis["approach_explained"]: score += 1; reasons.append("approach")
        if analysis["impact_mentioned"]: score += 2; reasons.append("impact")
        if analysis["measurable_result"]: score += 1; reasons.append("measurement")

    elif question_type == "technical_depth":
        if analysis["ownership"]: score += 1; reasons.append("ownership")
        if analysis["approach_explained"]: score += 2; reasons.append("technical approach")
        if analysis["sufficient_length"]: score += 1; reasons.append("sufficient explanation")
        if not analysis["vague"]: score += 1; reasons.append("specific answer")

    elif question_type == "practical_usage":
        if analysis["ownership"]: score += 1; reasons.append("personal usage")
        if analysis["approach_explained"]: score += 2; reasons.append("how it was used")
        if analysis["sufficient_length"]: score += 1; reasons.append("sufficient explanation")
        if not analysis["vague"]: score += 1; reasons.append("specific answer")

    elif question_type == "problem_solving":
        if analysis["ownership"]: score += 1; reasons.append("ownership")
        if analysis["approach_explained"]: score += 2; reasons.append("problem-solving approach")
        if analysis["impact_mentioned"]: score += 1; reasons.append("outcome")
        if analysis["sufficient_length"]: score += 1; reasons.append("sufficient explanation")

    elif question_type == "missing_skill_verification":
        if analysis["ownership"]: score += 2; reasons.append("personal experience")
        if analysis["approach_explained"]: score += 1; reasons.append("explanation of usage")
        if analysis["sufficient_length"]: score += 1; reasons.append("sufficient explanation")
        if not analysis["vague"]: score += 1; reasons.append("specific answer")

    else:
        # Treat unknown types as practical_usage so one unexpected tag never
        # crashes the flow; returning a 0 score with an "unknown_type" note.
        max_score = 5
        reasons.append(f"unknown_type:{question_type}")

    return {"score": score, "max_score": max_score, "question_type": question_type, "reasons": reasons}


# -----------------------------------------------------------------------------
# Skill-evidence building (combines analyze + score)
# -----------------------------------------------------------------------------

def evaluate_skill_demonstration(skill: str, analysis: Dict[str, Any], score_result: Dict[str, Any]) -> Dict[str, Any]:
    score = score_result["score"]
    reasons = score_result["reasons"]
    if score >= 4:
        demonstrated = True; confidence = "high"
    elif score >= 2:
        demonstrated = "partial"; confidence = "medium"
    else:
        demonstrated = False; confidence = "low"
    return {
        "skill": skill, "demonstrated": demonstrated, "confidence": confidence,
        "score": score, "max_score": score_result["max_score"], "evidence": reasons,
    }


def build_skill_evidence(skill: str, answer: str, analysis: Dict[str, Any], score_result: Dict[str, Any]) -> Dict[str, Any]:
    out = evaluate_skill_demonstration(skill, analysis, score_result)
    out["answer"] = answer.strip()
    return out


# -----------------------------------------------------------------------------
# Public helper
# -----------------------------------------------------------------------------

def analyze(answer_text: str, question_type: str, skill: str) -> Dict[str, Any]:
    """Return both the raw signals and the skill evidence for a single answer."""
    analysis = analyze_answer(answer_text)
    scored = score_answer(analysis, question_type)
    evidence = build_skill_evidence(skill, answer_text, analysis, scored)
    return {"analysis": analysis, "score": scored, "skill_evidence": evidence}
