const RESEND_API_URL = "https://api.resend.com/emails";

export class EmailNotConfiguredError extends Error {
  constructor() {
    super("RESEND_API_KEY is not set");
    this.name = "EmailNotConfiguredError";
  }
}

export async function sendOtpEmail(to: string, code: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") {
      // Local dev convenience only: lets you test the OTP flow before wiring up a real key.
      // Production always requires RESEND_API_KEY and never reaches this branch.
      console.log(`[dev] Verification code for ${to}: ${code}`);
      return;
    }
    throw new EmailNotConfiguredError();
  }

  const from = process.env.RESEND_FROM_EMAIL || "HireMind AI <onboarding@resend.dev>";

  const res = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to,
      subject: `${code} is your HireMind AI verification code`,
      html: `
        <div style="font-family: Helvetica, Arial, sans-serif; max-width: 420px; margin: 0 auto; padding: 32px 0;">
          <p style="font-size: 15px; color: #1d2029;">Your verification code is:</p>
          <p style="font-size: 36px; font-weight: 700; letter-spacing: 6px; color: #1d2029; margin: 16px 0;">${code}</p>
          <p style="font-size: 13px; color: #657084;">This code expires in 10 minutes. If you didn't request this, you can ignore this email.</p>
        </div>
      `,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${body}`);
  }
}
