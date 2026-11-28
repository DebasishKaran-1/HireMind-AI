import crypto from "crypto";
import { pool } from "@/lib/db";
import { hashSecret } from "@/lib/users-store";

type PendingSignup = {
  email: string;
  name: string;
  salt: string;
  password_hash: string;
  code_salt: string;
  code_hash: string;
  expires_at: number;
  attempts: number;
  last_sent_at: number;
};

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
const MAX_ATTEMPTS = 5;

async function getNonExpiredPending(email: string): Promise<PendingSignup | undefined> {
  const result = await pool.query<PendingSignup>(
    `SELECT * FROM pending_signups WHERE email = $1`,
    [email]
  );
  const entry = result.rows[0];
  if (entry && Number(entry.expires_at) <= Date.now()) {
    await pool.query(`DELETE FROM pending_signups WHERE email = $1`, [email]);
    return undefined;
  }
  return entry;
}

function generateCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export type StartSignupResult =
  | { ok: true; code: string; expiresInSeconds: number }
  | { ok: false; reason: "COOLDOWN"; retryAfterSeconds: number };

/** Hashes the password and OTP now, stores the pending record, and returns the plaintext code to email. */
export async function startPendingSignup(
  name: string,
  email: string,
  password: string
): Promise<StartSignupResult> {
  const normalized = email.trim().toLowerCase();
  const existing = await getNonExpiredPending(normalized);
  const now = Date.now();

  if (existing && now - Number(existing.last_sent_at) < RESEND_COOLDOWN_MS) {
    return {
      ok: false,
      reason: "COOLDOWN",
      retryAfterSeconds: Math.ceil((RESEND_COOLDOWN_MS - (now - Number(existing.last_sent_at))) / 1000),
    };
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const code = generateCode();
  const codeSalt = crypto.randomBytes(16).toString("hex");

  await pool.query(
    `INSERT INTO pending_signups
       (email, name, salt, password_hash, code_salt, code_hash, expires_at, attempts, last_sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (email) DO UPDATE SET
       name         = EXCLUDED.name,
       salt         = EXCLUDED.salt,
       password_hash = EXCLUDED.password_hash,
       code_salt    = EXCLUDED.code_salt,
       code_hash    = EXCLUDED.code_hash,
       expires_at   = EXCLUDED.expires_at,
       attempts     = EXCLUDED.attempts,
       last_sent_at = EXCLUDED.last_sent_at`,
    [
      normalized,
      name.trim(),
      salt,
      hashSecret(password, salt),
      codeSalt,
      hashSecret(code, codeSalt),
      now + CODE_TTL_MS,
      0,
      now,
    ]
  );

  return { ok: true, code, expiresInSeconds: CODE_TTL_MS / 1000 };
}

export type VerifyResult =
  | { ok: true; name: string; email: string; salt: string; passwordHash: string }
  | { ok: false; reason: "NOT_FOUND" | "EXPIRED" | "TOO_MANY_ATTEMPTS" | "WRONG_CODE" };

/** Checks the code; on success returns the hashed credentials so the caller can create the real user, and clears the pending record. */
export async function verifyPendingSignup(email: string, code: string): Promise<VerifyResult> {
  const normalized = email.trim().toLowerCase();
  const result = await pool.query<PendingSignup>(
    `SELECT * FROM pending_signups WHERE email = $1`,
    [normalized]
  );
  const entry = result.rows[0];

  if (!entry) return { ok: false, reason: "NOT_FOUND" };

  if (Number(entry.expires_at) <= Date.now()) {
    await pool.query(`DELETE FROM pending_signups WHERE email = $1`, [normalized]);
    return { ok: false, reason: "EXPIRED" };
  }

  if (entry.attempts >= MAX_ATTEMPTS) {
    await pool.query(`DELETE FROM pending_signups WHERE email = $1`, [normalized]);
    return { ok: false, reason: "TOO_MANY_ATTEMPTS" };
  }

  const candidate = hashSecret(code.trim(), entry.code_salt);
  const match =
    candidate.length === entry.code_hash.length &&
    crypto.timingSafeEqual(
      Buffer.from(candidate, "hex"),
      Buffer.from(entry.code_hash, "hex")
    );

  if (!match) {
    await pool.query(
      `UPDATE pending_signups SET attempts = $1 WHERE email = $2`,
      [entry.attempts + 1, normalized]
    );
    return { ok: false, reason: "WRONG_CODE" };
  }

  await pool.query(`DELETE FROM pending_signups WHERE email = $1`, [normalized]);
  return {
    ok: true,
    name: entry.name,
    email: entry.email,
    salt: entry.salt,
    passwordHash: entry.password_hash,
  };
}
