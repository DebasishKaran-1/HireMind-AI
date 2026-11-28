import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { createJob, listJobsForOwner } from "@/lib/jobs-store";
import type { JobStatus } from "@/lib/types";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const jobs = await listJobsForOwner(session.user.email);
  return NextResponse.json(jobs);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if (!title || !description) {
    return NextResponse.json({ error: "Add a role title and description to continue." }, { status: 400 });
  }

  const status: JobStatus = body?.status === "Draft" ? "Draft" : "Live";
  const job = await createJob(session.user.email, {
    title,
    description,
    team: typeof body?.team === "string" ? body.team.trim() : "",
    location: typeof body?.location === "string" ? body.location.trim() : "",
    employmentType: typeof body?.employmentType === "string" ? body.employmentType : "Full-time",
    requiredSkills: Array.isArray(body?.requiredSkills) ? body.requiredSkills.filter((item: unknown) => typeof item === "string") : [],
    status,
  });

  return NextResponse.json(job, { status: 201 });
}
