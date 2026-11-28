import crypto from "crypto";
import { pool } from "@/lib/db";

type StoredUser = {
  id: string;
  name: string;
  email: string;
  salt: string;
  password_hash: string;
  created_at: string;
};

export type PublicUser = { id: string; name: string; email: string };

export function hashSecret(value: string, salt: string): string {
  return crypto.scryptSync(value, salt, 64).toString("hex");
}

export async function findUserByEmail(email: string): Promise<StoredUser | undefined> {
  const normalized = email.trim().toLowerCase();
  const result = await pool.query<StoredUser>(
    `SELECT * FROM users WHERE email = $1`,
    [normalized]
  );
  return result.rows[0];
}

/** Creates a user from an already-hashed password (used once an email OTP has been verified). */
export async function createUserFromHash(
  name: string,
  email: string,
  salt: string,
  passwordHash: string
): Promise<PublicUser> {
  const normalized = email.trim().toLowerCase();
  const existing = await findUserByEmail(normalized);
  if (existing) {
    throw new Error("EMAIL_TAKEN");
  }
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  try {
    await pool.query(
      `INSERT INTO users (id, name, email, salt, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, name.trim(), normalized, salt, passwordHash, createdAt]
    );
  } catch (err) {
    if (err instanceof Error && /unique constraint/i.test(err.message)) {
      throw new Error("EMAIL_TAKEN");
    }
    throw err;
  }
  return { id, name: name.trim(), email: normalized };
}

export async function createUser(name: string, email: string, password: string): Promise<PublicUser> {
  const salt = crypto.randomBytes(16).toString("hex");
  return createUserFromHash(name, email, salt, hashSecret(password, salt));
}

export async function verifyUser(email: string, password: string): Promise<PublicUser | null> {
  const user = await findUserByEmail(email);
  if (!user) return null;
  const candidate = hashSecret(password, user.salt);
  const match = crypto.timingSafeEqual(
    Buffer.from(candidate, "hex"),
    Buffer.from(user.password_hash, "hex")
  );
  if (!match) return null;
  return { id: user.id, name: user.name, email: user.email };
}
