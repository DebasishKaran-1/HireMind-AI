"""
Resume intelligence engine.

Returns structured entities (projects, roles, education) and an honest
`parseable` flag. Downstream consumers:
  * interview_engine reads `projects` / `roles` / `skills` to ground questions.
  * app.py reads `parseable` to short-circuit the interview when the uploaded
    file is not a résumé.

The old notebook functions (skill_evidence, skill_contexts, metrics, sections)
are kept because evaluation.py and the recruiter page still consume them.
"""
from __future__ import annotations

import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

import pymupdf

logger = logging.getLogger("hiremind.resume")
logger.setLevel(logging.INFO)

# Temporary verbose logging (Step 1 of the fix plan). Toggle off by setting
# HIREMIND_DEBUG=0 before start.
_DEBUG = os.environ.get("HIREMIND_DEBUG", "1") != "0"


# -----------------------------------------------------------------------------
# Constants
# -----------------------------------------------------------------------------

SECTION_HEADERS: Dict[str, List[str]] = {
    "education": ["education", "academic background", "academic qualifications"],
    "experience": ["experience", "work experience", "professional experience", "internships", "employment"],
    "projects": ["project", "projects", "personal projects", "academic projects", "selected projects"],
    "skills": ["skills", "technical skills", "core skills", "tools"],
    "achievements": [
        "honours & awards", "honors & awards", "achievements", "awards", "honors", "honours",
        "competitions", "competitions & honors", "competitions and honors",
    ],
    "responsibility": ["position of responsibility", "positions of responsibility", "leadership", "leadership experience"],
    "certifications": ["certifications", "certificates", "courses", "coursework"],
    "summary": ["summary", "profile", "about me", "about"],
    "extras": [
        "publications", "languages", "interests", "hobbies",
        "volunteer", "volunteering", "activities",
        "extra curricular", "extracurricular", "extra-curricular",
        "references",
    ],
}

# Any candidate project title that normalises to one of these is a section
# header the parser mistook for content, not a project.
PROJECT_BLOCKLIST: set = {
    "projects", "project", "experience", "work experience", "professional experience",
    "education", "skills", "technical skills", "achievements", "awards", "honors", "honours",
    "competitions", "competitions and honors", "competitions honors",
    "honours awards", "honors awards",
    "certifications", "publications", "languages", "interests", "hobbies",
    "volunteer", "volunteering", "leadership", "positions of responsibility",
    "summary", "objective", "contact", "references", "extra curricular",
    "extracurricular", "activities", "courses", "coursework",
    "personal projects", "academic projects", "selected projects",
}


def _normalize_for_blocklist(s: str) -> str:
    """Lowercase, strip punctuation, collapse spaces."""
    cleaned = re.sub(r"[^\w\s]", " ", (s or "")).lower()
    return re.sub(r"\s+", " ", cleaned).strip()


# Known locations: Indian states + major Indian cities + common countries.
# Used to prevent location strings from landing in the company slot of a role header.
KNOWN_LOCATIONS: frozenset = frozenset({
    # Indian states and union territories
    "andhra pradesh", "arunachal pradesh", "assam", "bihar", "chhattisgarh",
    "goa", "gujarat", "haryana", "himachal pradesh", "jharkhand", "karnataka",
    "kerala", "madhya pradesh", "maharashtra", "manipur", "meghalaya", "mizoram",
    "nagaland", "odisha", "punjab", "rajasthan", "sikkim", "tamil nadu",
    "telangana", "tripura", "uttar pradesh", "uttarakhand", "west bengal",
    "delhi", "new delhi", "jammu", "kashmir", "ladakh", "puducherry", "chandigarh",
    "andaman", "nicobar", "dadra", "daman", "diu", "lakshadweep",
    # Major Indian cities
    "mumbai", "bangalore", "bengaluru", "hyderabad", "chennai", "kolkata",
    "pune", "ahmedabad", "surat", "jaipur", "lucknow", "kanpur", "nagpur",
    "indore", "thane", "bhopal", "visakhapatnam", "patna", "vadodara",
    "ghaziabad", "ludhiana", "agra", "nashik", "faridabad", "meerut",
    "rajkot", "varanasi", "srinagar", "aurangabad", "dhanbad", "amritsar",
    "navi mumbai", "coimbatore", "vijayawada", "madurai", "prayagraj",
    "ranchi", "howrah", "guwahati", "thiruvananthapuram", "kochi", "mysore",
    "mysuru", "hubli", "mangalore", "tirupati", "tiruchirappalli",
    "noida", "gurgaon", "gurugram", "bhubaneswar", "cuttack", "dehradun",
    "haridwar", "raipur",
    # Countries and common international cities
    "india", "usa", "us", "uk", "united states", "united kingdom",
    "canada", "australia", "germany", "france", "singapore", "uae",
    "dubai", "london", "new york", "san francisco", "seattle",
    "boston", "chicago", "los angeles", "remote",
    "delhi ncr", "ncr region", "gurugram ncr", "noida ncr",
})


def _is_location_token(token: str) -> bool:
    """Return True if the token is a known location, e.g. 'Bengaluru,India'."""
    t = token.lower().strip()
    if t in KNOWN_LOCATIONS:
        return True
    # Handle "City,Country" or "City, Country" with no space around comma.
    parts = [p.strip().lower() for p in t.split(",") if p.strip()]
    if len(parts) >= 2 and all(p in KNOWN_LOCATIONS for p in parts):
        return True
    return False


# Words that commonly start a bullet sentence and should not be treated as product names.
_BULLET_VERB_WORDS: frozenset = frozenset({
    "built", "developed", "created", "designed", "led", "managed", "worked",
    "founded", "launched", "architected", "implemented", "wrote", "shipped",
    "migrated", "automated", "optimised", "optimized", "reduced", "increased",
    "improved", "deployed", "integrated", "scaled", "maintained", "extended",
    "refactored", "delivered", "contributed", "established", "coordinated",
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "from",
    "with", "for", "as", "of", "by", "this", "that", "i", "we", "our",
    "its", "their", "my", "your",
})


def _extract_product_name(bullets: List[str]) -> Optional[str]:
    """Extract the first capitalised proper noun from the first bullet.

    E.g. 'Built NextHire from scratch…' → 'NextHire'.
    Skips common sentence-starting verbs and very common words.
    """
    if not bullets:
        return None
    first = _strip_bullet(bullets[0])
    for i, word in enumerate(first.split()):
        if i == 0:
            continue  # usually a verb
        clean = re.sub(r"[^\w]", "", word)
        if not clean or len(clean) < 2:
            continue
        if clean.lower() in _BULLET_VERB_WORDS:
            continue
        # TitleCase / CamelCase: first char upper, not all-uppercase, second char lower.
        if clean[0].isupper() and not clean.isupper() and (len(clean) < 2 or clean[1:2].islower()):
            return clean
    return None

SKILL_VOCAB: Dict[str, List[str]] = {
    "programming": ["Python", "Java", "C", "C++", "C#", "JavaScript", "TypeScript", "Go", "Rust", "Kotlin", "Swift", "R"],
    "web": ["React", "Next.js", "Node.js", "Express", "FastAPI", "Django", "Flask", "HTML", "CSS", "MERN"],
    "data": ["SQL", "MySQL", "PostgreSQL", "MongoDB", "Pandas", "NumPy", "Excel", "Power BI", "Tableau"],
    "ai_ml": ["Machine Learning", "Deep Learning", "PyTorch", "TensorFlow", "Scikit-learn", "GenAI", "NLP", "Computer Vision"],
    "product": ["Jira", "Trello", "Notion", "Agile", "Scrum", "Roadmapping", "A/B Testing", "User Interviews", "Usability Testing", "User Research", "Product Analytics", "Product Strategy", "Product Discovery", "OKRs", "KPIs"],
    "cloud_devops": ["Docker", "Kubernetes", "AWS", "Azure", "GCP", "Render", "Git", "GitHub"],
}

ALL_SKILLS: List[tuple] = [(cat, s) for cat, skills in SKILL_VOCAB.items() for s in skills]

SECTION_WEIGHTS: Dict[str, int] = {
    "experience": 3,
    "projects": 3,
    "responsibility": 2,
    "education": 2,
    "skills": 1,
}

# Matches "Jun 2022", "June 2022", "Jun 2022 - Present", "2020-2022"
_DATE_RE = re.compile(
    r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}",
    re.IGNORECASE,
)
_YEAR_RANGE_RE = re.compile(r"\b(19|20)\d{2}\s*[-–—to]+\s*(19|20)?\d{2,4}\b|\bpresent\b", re.IGNORECASE)
_BARE_YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")
_SEPARATOR_RE = re.compile(r"[·|–—]|  +| \| ")
_AT_COMPANY_RE = re.compile(r"\b\w[\w']*\s+at\s+[A-Z][\w\.&]+")


def _looks_like_role_header(line: str) -> bool:
    """A role header looks like <Title> · <Date>, <Title> at <Company>, etc.

    If a project candidate matches, we route it to roles[] instead.
    """
    if not line:
        return False
    if _looks_like_date(line):
        return True
    if _AT_COMPANY_RE.search(line):
        return True
    if _SEPARATOR_RE.search(line):
        parts = [p.strip() for p in re.split(r"\s+[·|–—]\s+|\s{3,}| \| ", line) if p.strip()]
        if any(_looks_like_date(p) for p in parts):
            return True
        if any(_BARE_YEAR_RE.fullmatch(p or "") for p in parts):
            return True
    # "<Title>, <Company>" — exactly one comma, no digits, both halves short.
    comma_parts = [p.strip() for p in line.split(",")]
    if len(comma_parts) == 2 and all(1 <= len(p.split()) <= 5 for p in comma_parts):
        if not any(c.isdigit() for c in line) and all(p[0:1].isupper() for p in comma_parts):
            return True
    return False


# -----------------------------------------------------------------------------
# Cleaning
# -----------------------------------------------------------------------------

def clean_resume_text(text: str) -> str:
    # Common PDF typographic characters that extractors leave in the output.
    # The original notebook code used literal glyphs that became empty strings
    # at module-load, which caused `replace("", "-")` to insert dashes between
    # every character — this version uses explicit code points.
    text = text.replace("‐", "-").replace("‑", "-").replace("‒", "-")
    text = text.replace("–", "-").replace("—", "-")  # en/em dashes
    text = text.replace("ﬀ", "ff").replace("ﬁ", "fi").replace("ﬂ", "fl")
    text = text.replace("ﬃ", "ffi").replace("ﬄ", "ffl")
    text = text.replace("•", "-").replace("▪", "-").replace("●", "-")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]", " ", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = _repair_ligature_gaps(text)
    text = re.sub(r" +\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


# -----------------------------------------------------------------------------
# Ligature-gap repair
# -----------------------------------------------------------------------------
#
# Some résumé PDFs embed a subset font where the "ffi"/"fi"/etc. ligature glyph
# has no ToUnicode mapping. PyMuPDF then extracts *nothing* for that glyph but
# still leaves the space that used to separate it from its neighbors, so e.g.
# "Office" arrives as two already-broken fragments "O" and "ce" with a bare
# space between them — before any string-replace of ours ever runs, there is
# no ligature codepoint left to replace (unlike the ﬃ/ﬄ case handled above).
#
# This is a bounded heuristic fix, not a full PDF-glyph-level fix: it can only
# repair *interior* ligature drops in words on the curated list below (e.g.
# "o ce" -> "Office"). A ligature dropped at the very end of a word (e.g.
# "staff" -> "sta" + next word) is undetectable in principle — the stray space
# becomes identical to a real word boundary once whitespace is normalized.
_LIGATURE_GLYPHS = ["ffi", "ffl", "ff", "fi", "fl", "ft"]

_LIGATURE_COMMON_WORDS = [
    "office", "offices", "officer", "officers",
    "staffing", "staffer", "staffed",
    "effort", "efforts", "effective", "effectively", "ineffective",
    "efficient", "efficiently", "inefficient", "efficiency", "inefficiency",
    "sufficient", "insufficient", "sufficiently",
    "significant", "significantly", "insignificant",
    "difficult", "difficulty", "difficulties",
    "affect", "affects", "affected", "unaffected",
    "afford", "affordable", "affordability",
    "offer", "offers", "offered", "offering",
    "profile", "profiles", "profiled",
    "confident", "confidence", "confidently",
    "influence", "influenced", "influential", "influencer",
    "traffic",
    "fulfill", "fulfilled", "fulfilling", "fulfillment",
    "qualify", "qualified", "qualification", "qualifications",
    "classify", "classified", "classification",
    "workflow", "workflows",
    "flagship",
    "reflect", "reflects", "reflected", "reflection",
    "shift", "shifted", "shifting",
    "draft", "drafted", "drafting",
    "software",
    "benefit", "benefits", "benefited",
    "finance", "financial", "financially",
    "confirm", "confirmed", "confirmation",
    "identify", "identified", "identification",
    "justify", "justified", "justification",
    "satisfy", "satisfied", "satisfaction",
    "fluent", "fluently", "fluency",
]


def _build_ligature_lookup() -> Dict[str, str]:
    """Pre-compute broken_two_fragment_form -> original_word for every way a
    ligature glyph could have been dropped from a common word. Only keep a
    mapping when at least one fragment is <=3 chars — that short-fragment
    signature is what distinguishes "a word that lost a glyph" from "two
    ordinary words that happen to sit next to each other"."""
    lookup: Dict[str, str] = {}
    for word in _LIGATURE_COMMON_WORDS:
        lw = word.lower()
        for lig in _LIGATURE_GLYPHS:
            start = lw.find(lig)
            while start != -1:
                frag1, frag2 = lw[:start], lw[start + len(lig):]
                if frag1 and frag2 and (len(frag1) <= 3 or len(frag2) <= 3):
                    lookup[f"{frag1} {frag2}"] = lw
                start = lw.find(lig, start + 1)
    return lookup


_LIGATURE_BROKEN_LOOKUP = _build_ligature_lookup()
_WORD_RE = re.compile(r"[A-Za-z]+")


def _capitalize_like(fixed: str, frag1: str) -> str:
    if frag1.isupper() and len(frag1) > 1:
        return fixed.upper()
    if frag1[:1].isupper():
        return fixed[:1].upper() + fixed[1:]
    return fixed


def _repair_ligature_gaps(text: str) -> str:
    """Rejoin adjacent word pairs that match a known broken-ligature form.

    A plain `re.sub` over a two-word pattern won't do here: non-overlapping
    regex scanning can consume the wrong neighbor first (e.g. "As Founder"
    matches and is consumed before "O ce" is ever considered, since the scan
    resumes right after "Founder"), silently skipping the exact pair we need.
    Walking the word tokens directly and only advancing past a pair once it
    is actually merged avoids that.
    """
    tokens = list(_WORD_RE.finditer(text))
    if len(tokens) < 2:
        return text

    out: List[str] = []
    last_end = 0
    i = 0
    while i < len(tokens):
        a = tokens[i]
        out.append(text[last_end:a.start()])
        if i + 1 < len(tokens):
            b = tokens[i + 1]
            if text[a.end():b.start()] == " ":
                fixed = _LIGATURE_BROKEN_LOOKUP.get(f"{a.group().lower()} {b.group().lower()}")
                if fixed:
                    out.append(_capitalize_like(fixed, a.group()))
                    last_end = b.end()
                    i += 2
                    continue
        out.append(a.group())
        last_end = a.end()
        i += 1
    out.append(text[last_end:])
    return "".join(out)


def _looks_like_date(line: str) -> bool:
    return bool(_DATE_RE.search(line) or _YEAR_RANGE_RE.search(line))


def reconstruct_resume_lines(text: str) -> str:
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    result: List[str] = []
    section_headers = {h for group in SECTION_HEADERS.values() for h in group}

    i = 0
    while i < len(lines):
        line = lines[i]
        if line.lower().rstrip(":") in section_headers:
            result.append(line); i += 1; continue
        if line.startswith("-") or line.startswith("•"):
            current = line.replace("•", "-", 1)
            j = i + 1
            while j < len(lines):
                nxt = lines[j]
                if nxt.startswith("-") or nxt.startswith("•"): break
                if nxt.lower().rstrip(":") in section_headers: break
                # A line that itself contains a date range or an email is a new
                # header, not a wrap-continuation.
                if _looks_like_date(nxt): break
                if "@" in nxt: break
                # Peek at the line after `nxt`: if it is a bullet, a section
                # header, or a date, then `nxt` is almost certainly a new entity
                # header (project title, role header, education entry) and we
                # should stop concatenating here.
                if j + 1 < len(lines):
                    peek = lines[j + 1]
                    if peek.startswith("-") or peek.startswith("•"): break
                    if peek.lower().rstrip(":") in section_headers: break
                    if _looks_like_date(peek): break
                    if peek.lower() == "link": break
                if current.endswith("-"):
                    current = current[:-1] + nxt
                else:
                    current += " " + nxt
                j += 1
            result.append(current); i = j; continue
        result.append(line); i += 1

    return "\n".join(result)


# -----------------------------------------------------------------------------
# Section detection
# -----------------------------------------------------------------------------

def detect_sections(text: str) -> Dict[str, List[str]]:
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    sections: Dict[str, List[str]] = {"header": []}
    current = "header"
    for line in lines:
        normalized = line.lower().strip().rstrip(":")
        detected = None
        for section_name, headers in SECTION_HEADERS.items():
            if normalized in headers:
                detected = section_name; break
        if detected:
            current = detected
            sections.setdefault(current, [])
        else:
            sections[current].append(line)
    return sections


# -----------------------------------------------------------------------------
# Field extractors
# -----------------------------------------------------------------------------

def extract_email(text: str) -> Optional[str]:
    match = re.search(r"[\w\.-]+@[\w\.-]+\.\w+", text)
    return match.group(0) if match else None


def extract_phone(text: str) -> Optional[str]:
    match = re.search(r"\b(?:\+?\d{1,3}[-\s]?)?\(?\d{3,4}\)?[-\s]?\d{3,4}[-\s]?\d{3,4}\b", text)
    return match.group(0) if match else None


def extract_candidate_name(raw_text: str, email: Optional[str]) -> Optional[str]:
    """Walk the first dozen non-empty lines and pick a plausible name line.

    A name line is short (2–5 words), has no digits or '@', and every word
    starts with a capital. If the email has a 'first.last' local part we fall
    back to that; otherwise we return None and let downstream copy use "there".
    """
    header_lines = [line.strip() for line in raw_text.split("\n") if line.strip()][:12]
    section_header_set = {h for group in SECTION_HEADERS.values() for h in group}
    for line in header_lines:
        if "@" in line or any(c.isdigit() for c in line):
            continue
        if line.lower().rstrip(":") in section_header_set:
            continue
        words = line.split()
        if not (1 < len(words) <= 5):
            continue
        if all(w[0:1].isupper() or w.isupper() for w in words):
            return line
    if email and "." in email.split("@")[0]:
        parts = email.split("@")[0].split(".")
        if all(p.isalpha() for p in parts) and 2 <= len(parts) <= 3:
            return " ".join(p.capitalize() for p in parts)
    return None


def extract_headline(raw_text: str, name: Optional[str]) -> Optional[str]:
    """The tagline most résumés put below the name (e.g. "Product Manager · MBA 2024")."""
    lines = [line.strip() for line in raw_text.split("\n") if line.strip()][:12]
    if not name:
        return None
    try:
        idx = lines.index(name)
    except ValueError:
        return None
    for candidate in lines[idx + 1:idx + 4]:
        if "@" in candidate or _DATE_RE.search(candidate):
            continue
        if any(c.isdigit() for c in candidate):
            # Allow years in headline ("MBA 2024"), block raw phones
            if re.search(r"\b\d{7,}\b", candidate): continue
        if 1 < len(candidate.split()) <= 10:
            return candidate
    return None


# -----------------------------------------------------------------------------
# Projects / Roles / Education (Step 2 of the fix plan)
# -----------------------------------------------------------------------------

_HEADER_SPLIT_RE = re.compile(r"\s+[·|–—]\s+|\s{3,}| \| ")

# A trailing "(LINK)", "(Demo)", etc. is a hyperlink's visible anchor text that
# PDF export left behind next to a project title — not part of the title itself.
_LINK_LABEL_RE = re.compile(
    r"\s*\((?:link|demo|live demo|live|github|repo|view|view project|website|url)\)\s*$",
    re.IGNORECASE,
)


def _strip_link_label(title: str) -> str:
    return _LINK_LABEL_RE.sub("", title).strip()


def _strip_bullet(line: str) -> str:
    return line.lstrip("-•*").strip()


def _tech_mentioned(bullets: List[str]) -> List[str]:
    joined = " ".join(bullets)
    found: List[str] = []
    for _cat, skill in ALL_SKILLS:
        if re.search(rf"(?<!\w){re.escape(skill)}(?!\w)", joined, flags=re.IGNORECASE):
            if skill not in found:
                found.append(skill)
    return found


def _project_candidate_to_role(title: str, bullets: List[str]) -> Dict[str, Any]:
    """Convert a line we rejected from projects into a role dict for roles[]."""
    parts = [p.strip() for p in _HEADER_SPLIT_RE.split(title) if p.strip()]
    role_title = parts[0] if parts else title
    company: Optional[str] = None
    duration: Optional[str] = None
    for p in parts[1:]:
        if _looks_like_date(p) or _BARE_YEAR_RE.fullmatch(p or ""):
            if duration is None:
                duration = p
        elif _is_location_token(p):
            pass  # skip location tokens
        elif company is None:
            company = p
    product_name: Optional[str] = None
    if company is None and bullets:
        product_name = _extract_product_name(bullets)
    return {
        "title": role_title,
        "company": company,
        "product_name": product_name,
        "duration": duration,
        "bullets": bullets,
    }


def extract_projects(sections: Dict[str, List[str]]):
    """Return (projects, rejections, salvaged_roles).

    A project is a non-bullet title line followed by one or more bullets of
    substance (≥20 chars). Lines that look like section headers or role
    headers are rejected; role-shaped lines are salvaged into roles[].
    """
    lines = sections.get("projects", [])
    projects: List[Dict[str, Any]] = []
    rejections: List[Dict[str, str]] = []
    salvaged_roles: List[Dict[str, Any]] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("-") or line.startswith("•"):
            rejections.append({"line": _strip_bullet(line)[:120], "reason": "orphan_bullet"})
            i += 1
            continue
        title = _strip_link_label(line)
        bullets: List[str] = []
        j = i + 1
        while j < len(lines) and (lines[j].startswith("-") or lines[j].startswith("•")):
            bullets.append(_strip_bullet(lines[j]))
            j += 1

        norm = _normalize_for_blocklist(title)
        if norm in PROJECT_BLOCKLIST:
            rejections.append({"line": title, "reason": "rejected_section_header"})
            i = j; continue
        if _looks_like_role_header(title):
            rejections.append({"line": title, "reason": "rejected_role_header"})
            salvaged_roles.append(_project_candidate_to_role(title, bullets))
            i = j; continue
        if not any(len(b) >= 20 for b in bullets):
            rejections.append({"line": title, "reason": "rejected_no_bullets"})
            i = j; continue

        projects.append({"title": title, "bullets": bullets, "tech_used": _tech_mentioned(bullets)})
        i = j
    return projects, rejections, salvaged_roles


def extract_roles(sections: Dict[str, List[str]]) -> List[Dict[str, Any]]:
    """Each role header is split on common separators ("·", "|", "—").

    Each token after the title is classified as duration, location, or company;
    location tokens are never placed in the company slot.  When no company is
    found, `product_name` is extracted from the first bullet instead.
    """
    lines = sections.get("experience", [])
    roles: List[Dict[str, Any]] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.startswith("-") and not line.startswith("•"):
            parts = [p.strip() for p in _HEADER_SPLIT_RE.split(line) if p.strip()]
            # Some templates print the title/company on one line and the
            # location + dates on the next (e.g. "Gurugram, India | Jan 2023 -
            # Present" below "ML Engineer, Acme Corp"). A line made up entirely
            # of location/date tokens is a continuation of the role above it,
            # not a new role — otherwise the location becomes its own "role"
            # titled e.g. "Delhi NCR" and steals the real role's bullets.
            if roles and parts and all(
                _looks_like_date(p) or _BARE_YEAR_RE.fullmatch(p or "") or _is_location_token(p)
                for p in parts
            ):
                for p in parts:
                    if (_looks_like_date(p) or _BARE_YEAR_RE.fullmatch(p or "")) and roles[-1].get("duration") is None:
                        roles[-1]["duration"] = p
                j = i + 1
                while j < len(lines) and (lines[j].startswith("-") or lines[j].startswith("•")):
                    roles[-1]["bullets"].append(_strip_bullet(lines[j]))
                    j += 1
                if roles[-1]["company"] is None and roles[-1].get("product_name") is None and roles[-1]["bullets"]:
                    roles[-1]["product_name"] = _extract_product_name(roles[-1]["bullets"])
                i = j
                continue
            title = _strip_link_label(parts[0] if parts else line)
            company: Optional[str] = None
            duration: Optional[str] = None
            for p in parts[1:]:
                if _looks_like_date(p) or _BARE_YEAR_RE.fullmatch(p or ""):
                    if duration is None:
                        duration = p
                elif _is_location_token(p):
                    pass  # skip — never assign a location to the company slot
                elif company is None:
                    company = p
            bullets: List[str] = []
            j = i + 1
            while j < len(lines) and (lines[j].startswith("-") or lines[j].startswith("•")):
                bullets.append(_strip_bullet(lines[j]))
                j += 1
            # When no company token survives, extract a product name from bullets.
            product_name: Optional[str] = None
            if company is None and bullets:
                product_name = _extract_product_name(bullets)
            roles.append({
                "title": title,
                "company": company,
                "product_name": product_name,
                "duration": duration,
                "bullets": bullets,
            })
            i = j
        else:
            i += 1
    return roles


def extract_education(sections: Dict[str, List[str]]) -> List[Dict[str, Any]]:
    lines = sections.get("education", [])
    out: List[Dict[str, Any]] = []
    for line in lines:
        if line.startswith("-") or line.startswith("•"):
            # Likely a bullet elaborating on the previous entry.
            if out:
                out[-1].setdefault("bullets", []).append(_strip_bullet(line))
            continue
        parts = [p.strip() for p in _HEADER_SPLIT_RE.split(line) if p.strip()]
        school = parts[0] if parts else line
        degree = parts[1] if len(parts) > 1 else None
        year = None
        year_match = re.search(r"\b(19|20)\d{2}\b", line)
        if year_match:
            year = year_match.group(0)
        out.append({"school": school, "degree": degree, "year": year})
    return out


# -----------------------------------------------------------------------------
# Skill / metric extraction (kept for the recruiter page)
# -----------------------------------------------------------------------------

def extract_metrics_with_context(text: str) -> List[Dict[str, str]]:
    patterns = {
        "percentage": r"\b\d+(?:\.\d+)?\s*%",
        "quantity_plus": r"\b\d+(?:\.\d+)?\s*[kKmM]?\+",
        "team_size": r"\b(?:team of\s+)?\d+\s*[- ]?(?:member|person|people)\b",
        "rank": r"\b(?:top\s+\d+(?:\s+of\s+\d+\+?)?|\d+(?:st|nd|rd|th)\s+place)",
        "money": r"(?:₹|\$|€)\s?\d+(?:,\d{3})*(?:\.\d+)?\s*[kKmM]?",
        "users": r"\b\d+(?:,\d{3})*(?:\+)?\s+(?:users|customers|clients|learners|students)\b",
    }
    results = []
    for line in text.split("\n"):
        for metric_type, pattern in patterns.items():
            for match in re.findall(pattern, line, flags=re.IGNORECASE):
                results.append({"type": metric_type, "value": match, "context": line.strip()})
    return results


def extract_skills_with_context(sections: Dict[str, List[str]]) -> List[Dict[str, str]]:
    results = []
    for section_name, lines in sections.items():
        for line in lines:
            for category, skill in ALL_SKILLS:
                pattern = rf"(?<!\w){re.escape(skill)}(?!\w)"
                if re.search(pattern, line, flags=re.IGNORECASE):
                    results.append({"skill": skill, "category": category, "section": section_name, "context": line})
    return results


def build_skill_evidence(skill_contexts: List[Dict[str, str]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for item in skill_contexts:
        skill = item["skill"]
        weight = SECTION_WEIGHTS.get(item["section"], 1)
        if skill not in out:
            out[skill] = {"category": item["category"], "evidence_score": 0, "evidence": []}
        out[skill]["evidence_score"] += weight
        out[skill]["evidence"].append({"section": item["section"], "context": item["context"], "weight": weight})
    return out


# -----------------------------------------------------------------------------
# Parseability
# -----------------------------------------------------------------------------

def _is_parseable(raw_text: str, sections: Dict[str, List[str]], email: Optional[str], phone: Optional[str]) -> Tuple[bool, Optional[str]]:
    """Return (parseable, reason). Reason is 'no_text_extracted' or 'no_resume_signals'."""
    stripped = raw_text.strip()
    if not stripped or len(stripped) < 40:
        return False, "no_text_extracted"
    content_sections = {name for name in sections if name not in {"header", "summary"}}
    has_contact = bool(email or phone)
    has_section = bool(content_sections)
    # Treat anything without BOTH a contact detail AND a section header as "not a résumé".
    if not has_contact and not has_section:
        return False, "no_resume_signals"
    if not has_section:
        return False, "no_resume_signals"
    return True, None


# -----------------------------------------------------------------------------
# PDF text extraction (reading order)
# -----------------------------------------------------------------------------

# Many résumé templates (Canva exports, multi-box layouts, etc.) write text
# into the PDF's content stream in an order that has nothing to do with how
# it's laid out on the page — e.g. a date floating in the top-right corner of
# the page can appear in the stream before the sections above it visually.
# PyMuPDF's plain get_text() returns stream order, which silently scrambles
# section headers away from their own content. We instead pull text as
# positioned blocks and sort them top-to-bottom, left-to-right, which matches
# how a person actually reads a single-column résumé.
_ROW_Y_TOLERANCE = 4  # points; blocks within this band are the same visual row

# Some résumé templates draw bullet markers as vector shapes rather than text
# glyphs, so the extracted text for a bullet line has no leading "-"/"•" at
# all — it just starts with the sentence. The one signal that still survives
# is indentation: a bullet line sits further right than the entry title it
# belongs to. We use that to synthesize a "- " marker so every downstream
# consumer (which all key off a leading "-"/"•") keeps working unchanged.
_INDENT_THRESHOLD = 10.0  # points

# Some templates also pack multiple bullet sentences into a single text block
# with no separator besides the sentence boundary itself (no blank line, no
# second bullet glyph). We split on "previous chunk ends a sentence AND this
# chunk starts with a capital letter" — reliable enough for résumé prose,
# and far better than treating the whole block as one giant bullet.
_SENTENCE_END_RE = re.compile(r"[.!?][\"')]?$")


def _split_into_bullets(raw_block_text: str) -> List[str]:
    raw_lines = [l.strip() for l in raw_block_text.split("\n") if l.strip()]
    if not raw_lines:
        return []
    bullets = [raw_lines[0]]
    for line in raw_lines[1:]:
        prev = bullets[-1]
        starts_new_sentence = bool(_SENTENCE_END_RE.search(prev)) and line[:1].isupper()
        if starts_new_sentence:
            bullets.append(line)
        elif prev.endswith("-"):
            bullets[-1] = prev[:-1] + line
        else:
            bullets[-1] = prev + " " + line
    return bullets


def _page_to_reading_order_lines(page) -> List[str]:
    blocks = [b for b in page.get_text("blocks") if b[6] == 0 and b[4].strip()]
    blocks.sort(key=lambda b: (round(b[1] / 3), b[0]))

    rows: List[List[Any]] = []
    for b in blocks:
        if rows and abs(rows[-1][0][1] - b[1]) <= _ROW_Y_TOLERANCE:
            rows[-1].append(b)
        else:
            rows.append([b])

    section_header_strings = {h for group in SECTION_HEADERS.values() for h in group}
    lines: List[str] = []
    last_title_x0: Optional[float] = None
    for row in rows:
        row.sort(key=lambda b: b[0])
        row_x0 = row[0][0]
        if len(row) == 1:
            text = row[0][4].rstrip()
        else:
            # Multiple blocks sharing a row (e.g. a role title on the left and
            # a right-aligned date) — join with " | " so _HEADER_SPLIT_RE still
            # splits them into separate tokens downstream. (A run of plain
            # spaces would also match that rule, but clean_resume_text()
            # collapses repeated whitespace before the split ever runs.)
            texts = [b[4].strip().replace("\n", " ") for b in row]
            text = " | ".join(texts)

        if text.lower().strip().rstrip(":") in section_header_strings:
            lines.append(text)
            last_title_x0 = None  # the next row is a fresh entry, not a bullet
            continue

        if text.lstrip().startswith(("-", "•", "*")):
            # Already a real bullet marker — pass through untouched and leave
            # last_title_x0 alone, so the next genuine title is still measured
            # against the last real entry header, not this bullet's indent.
            lines.append(text)
            continue

        if last_title_x0 is not None and row_x0 > last_title_x0 + _INDENT_THRESHOLD:
            for item in _split_into_bullets(text):
                lines.append("- " + item)
        else:
            lines.append(text)
            last_title_x0 = row_x0
    return lines


def _extract_reading_order_text(doc) -> str:
    all_lines: List[str] = []
    for page in doc:
        all_lines.extend(_page_to_reading_order_lines(page))
    return "\n".join(all_lines)


# -----------------------------------------------------------------------------
# Entry point
# -----------------------------------------------------------------------------

def extract(pdf_bytes: bytes) -> Dict[str, Any]:
    """Parse a résumé PDF into structured entities.

    Keys consumers can rely on:
      parseable, reason, candidate_name, headline, email, phone,
      projects, roles, education, skills, skill_evidence,
      raw_text, cleaned_text, sections, metrics.
    """
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        raw_text = _extract_reading_order_text(doc)
    finally:
        doc.close()

    if _DEBUG:
        logger.info("[RESUME_ENGINE] raw text length=%s first_500=%r", len(raw_text), raw_text[:500])

    base_text = clean_resume_text(raw_text)
    reconstructed = reconstruct_resume_lines(base_text)
    sections = detect_sections(reconstructed)

    email = extract_email(raw_text)
    phone = extract_phone(raw_text)
    parseable, reason = _is_parseable(raw_text, sections, email, phone)

    if not parseable:
        result = {
            "parseable": False,
            "reason": reason,
            "raw_text": raw_text,
            "cleaned_text": reconstructed,
            "email": email,
            "phone": phone,
            "sections": sections,
            # Empty-but-shaped defaults so downstream code doesn't need `.get` fallbacks.
            "candidate_name": None,
            "headline": None,
            "projects": [],
            "roles": [],
            "education": [],
            "skills": [],
            "skill_evidence": {},
            "metrics": [],
            "interview_targets": [],
        }
        if _DEBUG:
            logger.info("[RESUME_ENGINE] parseable=False reason=%s sections=%s email=%s phone=%s",
                        reason, list(sections.keys()), email, bool(phone))
        return result

    skill_contexts = extract_skills_with_context(sections)
    skill_evidence = build_skill_evidence(skill_contexts)
    projects, project_rejections, salvaged_roles = extract_projects(sections)
    roles = extract_roles(sections) + salvaged_roles
    education = extract_education(sections)
    candidate_name = extract_candidate_name(raw_text, email)
    headline = extract_headline(raw_text, candidate_name)

    result = {
        "parseable": True,
        "reason": None,
        "raw_text": raw_text,
        "cleaned_text": reconstructed,
        "email": email,
        "phone": phone,
        "sections": sections,
        "candidate_name": candidate_name,
        "headline": headline,
        "projects": projects,
        "roles": roles,
        "education": education,
        "metrics": extract_metrics_with_context(reconstructed),
        "skills": [{"skill": s, "category": d["category"], "evidence_score": d["evidence_score"]} for s, d in skill_evidence.items()],
        "skill_evidence": skill_evidence,
        "interview_targets": [],  # Retained for backward-compat; interview_engine no longer reads this.
    }

    if _DEBUG:
        logger.info(
            "[RESUME_ENGINE] parseable=True name=%s headline=%s skills=%s projects=%s roles=%s education=%s sections=%s",
            candidate_name, headline,
            [s["skill"] for s in result["skills"]],
            [{"title": p.get("title"), "bullets": len(p.get("bullets", []))} for p in projects],
            [{"title": r.get("title"), "company": r.get("company"), "bullets": len(r.get("bullets", []))} for r in roles],
            [{"school": e.get("school"), "degree": e.get("degree"), "year": e.get("year")} for e in education],
            list(sections.keys()),
        )
        if project_rejections:
            logger.info("[RESUME_ENGINE] project_rejections=%s", project_rejections)
        if salvaged_roles:
            logger.info("[RESUME_ENGINE] salvaged_roles_from_projects=%s",
                        [{"title": r.get("title"), "company": r.get("company"), "bullets": len(r.get("bullets", []))} for r in salvaged_roles])

    result["project_rejections"] = project_rejections
    return result
