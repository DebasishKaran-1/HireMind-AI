import { NextResponse } from "next/server";
import { findUserByEmail } from "@/lib/users-store";
import { startPendingSignup } from "@/lib/otp-store";
import { sendOtpEmail, EmailNotConfiguredError } from "@/lib/email";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!name || !email || !password) {
    return NextResponse.json({ error: "Please fill in all fields." }, { status: 400 });
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
  }
  if (await findUserByEmail(email)) {
    return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
  }

  const result = await startPendingSignup(name, email, password);
  if (!result.ok) {
    return NextResponse.json(
      { error: `Please wait ${result.retryAfterSeconds}s before requesting another code.` },
      { status: 429 }
    );
  }

  try {
    await sendOtpEmail(email, result.code);
  } catch (err) {
    if (err instanceof EmailNotConfiguredError) {
      return NextResponse.json(
        { error: "Email sending isn't configured yet. Add RESEND_API_KEY to .env.local to enable verification codes." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Could not send the verification email. Please try again." }, { status: 502 });
  }

  return NextResponse.json({ ok: true, expiresInSeconds: result.expiresInSeconds });
}
