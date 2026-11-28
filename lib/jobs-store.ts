import crypto from "crypto";
import { pool } from "@/lib/db";
import type { Job, JobStatus } from "@/lib/types";

type JobRow = {
  id: string;
  slug: string;
  owner_email: string;
  title: string;
  description: string;
  team: string;
  location: string;
  employment_type: string;
  required_skills: string;
  status: JobStatus;
  created_at: string;
};

function toJob(row: JobRow): Job {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    team: row.team,
    location: row.location,
    employmentType: row.employment_type,
    requiredSkills: JSON.parse(row.required_skills || "[]"),
    status: row.status,
    createdAt: row.created_at,
  };
}

export function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export async function createJob(ownerEmail: string, input: {
  title: string; description: string; team: string; location: string; employmentType: string; requiredSkills: string[]; status: JobStatus;
}): Promise<Job> {
  const base = slugify(input.title) || "role";
  let slug = base;
  let attempt = 1;
  while (attempt < 50) {
    const existing = await pool.query(`SELECT 1 FROM jobs WHERE slug = $1`, [slug]);
    if ((existing.rowCount ?? 0) === 0) break;
    attempt += 1;
    slug = `${base}-${attempt}`;
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await pool.query(
    `INSERT INTO jobs (id, slug, owner_email, title, description, team, location, employment_type, required_skills, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [id, slug, ownerEmail, input.title, input.description, input.team, input.location, input.employmentType, JSON.stringify(input.requiredSkills), input.status, createdAt]
  );

  return {
    id, slug, title: input.title, description: input.description, team: input.team, location: input.location,
    employmentType: input.employmentType, requiredSkills: input.requiredSkills, status: input.status, createdAt,
  };
}

export async function listJobsForOwner(ownerEmail: string): Promise<Job[]> {
  const result = await pool.query<JobRow>(`SELECT * FROM jobs WHERE owner_email = $1 ORDER BY created_at DESC`, [ownerEmail]);
  return result.rows.map(toJob);
}

/** Recruiter-scoped lookup by id or slug — used by the workspace job-detail page. */
export async function findJobForOwner(ownerEmail: string, idOrSlug: string): Promise<Job | undefined> {
  const result = await pool.query<JobRow>(`SELECT * FROM jobs WHERE owner_email = $1 AND (id = $2 OR slug = $2)`, [ownerEmail, idOrSlug]);
  return result.rows[0] ? toJob(result.rows[0]) : undefined;
}

/** Public lookup for the candidate application page — no owner check, Live roles only. */
export async function findLiveJobBySlug(slug: string): Promise<Job | undefined> {
  const result = await pool.query<JobRow>(`SELECT * FROM jobs WHERE slug = $1 AND status = 'Live'`, [slug]);
  return result.rows[0] ? toJob(result.rows[0]) : undefined;
}
