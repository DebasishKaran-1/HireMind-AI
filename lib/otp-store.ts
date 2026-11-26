import fs from "fs";
import path from "path";
import crypto from "crypto";
import { hashSecret } from "@/lib/users-store";

type PendingSignup = {
  name: string;
  email: string;
  salt: string;
  passwordHash: string;
  codeSalt: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
};

const DATA_DIR = path.join(process.cwd(), ".data");
const PENDING_FILE = path.join(DATA_DIR, "pending-signups.json");

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
const MAX_ATTEMPTS = 5;

function readAll(): Record<string, PendingSignup> {
  try {
    const raw = fs.readFileSync(PENDING_FILE, "utf-8");
    return JSON.parse(raw) as Record<string, PendingSignup>;
  } catch {
    return {};
  }
}

function writeAll(data: Record<string, PendingSignup>) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PENDING_FILE, JSON.stringify(data, null, 2));
}

function pruneExpired(data: Record<string, PendingSignup>): Record<string, PendingSignup> {
  const now = Date.now();
  const next: Record<string, PendingSignup> = {};
  for (const [email, entry] of Object.entries(data)) {
    if (entry.expiresAt > now) next[email] = entry;
  }
  return next;
}

function generateCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export type StartSignupResult =
  | { ok: true; code: string; expiresInSeconds: number }
  | { ok: false; reason: "COOLDOWN"; retryAfterSeconds: number };

/** Hashes the password and OTP now, stores the pending record, and returns the plaintext code to email. */
export function startPendingSignup(name: string, email: string, password: string): StartSignupResult {
  const normalized = email.trim().toLowerCase();
  const data = pruneExpired(readAll());
  const existing = data[normalized];
  const now = Date.now();

  if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
    return { ok: false, reason: "COOLDOWN", retryAfterSeconds: Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000) };
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const code = generateCode();
  const codeSalt = crypto.randomBytes(16).toString("hex");

  data[normalized] = {
    name: name.trim(),
    email: normalized,
    salt,
    passwordHash: hashSecret(password, salt),
    codeSalt,
    codeHash: hashSecret(code, codeSalt),
    expiresAt: now + CODE_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  };
  writeAll(data);

  return { ok: true, code, expiresInSeconds: CODE_TTL_MS / 1000 };
}

export type VerifyResult =
  | { ok: true; name: string; email: string; salt: string; passwordHash: string }
  | { ok: false; reason: "NOT_FOUND" | "EXPIRED" | "TOO_MANY_ATTEMPTS" | "WRONG_CODE" };

/** Checks the code; on success returns the hashed credentials so the caller can create the real user, and clears the pending record either way it is consumed. */
export function verifyPendingSignup(email: string, code: string): VerifyResult {
  const normalized = email.trim().toLowerCase();
  const data = pruneExpired(readAll());
  const entry = data[normalized];

  if (!entry) return { ok: false, reason: "NOT_FOUND" };
  if (entry.expiresAt <= Date.now()) {
    delete data[normalized];
    writeAll(data);
    return { ok: false, reason: "EXPIRED" };
  }
  if (entry.attempts >= MAX_ATTEMPTS) {
    delete data[normalized];
    writeAll(data);
    return { ok: false, reason: "TOO_MANY_ATTEMPTS" };
  }

  const candidate = hashSecret(code.trim(), entry.codeSalt);
  const match =
    candidate.length === entry.codeHash.length &&
    crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(entry.codeHash, "hex"));

  if (!match) {
    entry.attempts += 1;
    data[normalized] = entry;
    writeAll(data);
    return { ok: false, reason: "WRONG_CODE" };
  }

  delete data[normalized];
  writeAll(data);
  return { ok: true, name: entry.name, email: entry.email, salt: entry.salt, passwordHash: entry.passwordHash };
}
