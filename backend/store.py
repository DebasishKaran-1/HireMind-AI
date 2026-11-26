"""
File-based application store. One JSON file per application under data/applications.

Prototype persistence: single-process, no locking. Replace with a real DB when
the service moves past one dev machine.
"""
from __future__ import annotations

import json
import uuid
from pathlib import Path
from threading import Lock
from typing import Any, Dict, List, Optional

ROOT = Path(__file__).parent / "data" / "applications"
_LOCK = Lock()


def _ensure():
    ROOT.mkdir(parents=True, exist_ok=True)


def new_id(prefix: str = "app") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def path_for(application_id: str) -> Path:
    _ensure()
    return ROOT / f"{application_id}.json"


def save(application_id: str, data: Dict[str, Any]) -> None:
    with _LOCK:
        path_for(application_id).write_text(json.dumps(data, indent=2, default=str))


def load(application_id: str) -> Optional[Dict[str, Any]]:
    path = path_for(application_id)
    if not path.exists(): return None
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError:
        return None


def list_by_job(job_slug: str) -> List[Dict[str, Any]]:
    _ensure()
    out: List[Dict[str, Any]] = []
    for path in sorted(ROOT.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            data = json.loads(path.read_text())
        except json.JSONDecodeError:
            continue
        if data.get("job", {}).get("slug") == job_slug:
            out.append(data)
    return out
