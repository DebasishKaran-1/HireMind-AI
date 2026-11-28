import { NextResponse } from "next/server";
import { createUserFromHash } from "@/lib/users-store";
import { verifyPendingSignup } from "@/lib/otp-store";

const REASON_MESSAGES: Record<string, string> = {
  NOT_FOUND: "This code has expired or wasn't requested. Please request a new one.",
  EXPIRED: "This code has expired. Please request a new one.",
  TOO_MANY_ATTEMPTS: "Too many incorrect attempts. Please request a new code.",
  WRONG_CODE: "That code is incorrect. Please try again.",
};

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";

  if (!email || !code) {
    return NextResponse.json({ error: "Enter the verification code." }, { status: 400 });
  }

  const result = await verifyPendingSignup(email, code);
  if (!result.ok) {
    return NextResponse.json({ error: REASON_MESSAGES[result.reason] }, { status: 400 });
  }

  try {
    const user = await createUserFromHash(result.name, result.email, result.salt, result.passwordHash);
    return NextResponse.json({ ok: true, user }, { status: 201 });
  } catch (err) {
    if (err instanceof Error && err.message === "EMAIL_TAKEN") {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
