import { NextResponse } from "next/server";
import { findLiveJobBySlug } from "@/lib/jobs-store";

/** No auth check — this backs the public candidate application link (/jobs/[slug]). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const job = await findLiveJobBySlug(slug);
  if (!job) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json(job);
}
