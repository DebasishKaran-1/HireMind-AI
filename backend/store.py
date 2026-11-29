"""
Postgres-backed application store. Each application is one row, keyed by id,
with the full record kept as JSONB (mirrors the shape app.py already builds).

Previously this wrote one JSON file per application under data/applications.
Render's free web services have no persistent disk, so every restart or
redeploy silently wiped all applications — the dashboard's Candidates section
was reading an empty directory. Uses the same Postgres database as the
Next.js frontend (DATABASE_URL).
"""
from __future__ import annotations

import json
import os
import uuid
from typing import Any, Dict, List, Optional

import psycopg2
import psycopg2.extras


def _connect():
    return psycopg2.connect(os.environ["DATABASE_URL"])


def init_db() -> None:
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("""
            CREATE TABLE IF NOT EXISTS applications (
                id TEXT PRIMARY KEY,
                job_slug TEXT NOT NULL,
                data JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS applications_job_slug_idx ON applications (job_slug);
        """)


def new_id(prefix: str = "app") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def save(application_id: str, data: Dict[str, Any]) -> None:
    job_slug = data.get("job", {}).get("slug", "")
    payload = json.dumps(data, default=str)
    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO applications (id, job_slug, data, updated_at)
            VALUES (%s, %s, %s, now())
            ON CONFLICT (id) DO UPDATE
                SET job_slug = EXCLUDED.job_slug, data = EXCLUDED.data, updated_at = now()
            """,
            (application_id, job_slug, payload),
        )


def load(application_id: str) -> Optional[Dict[str, Any]]:
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT data FROM applications WHERE id = %s", (application_id,))
        row = cur.fetchone()
        return row[0] if row else None


def list_by_job(job_slug: str) -> List[Dict[str, Any]]:
    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT data FROM applications WHERE job_slug = %s ORDER BY updated_at DESC",
            (job_slug,),
        )
        return [row[0] for row in cur.fetchall()]
