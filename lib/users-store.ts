import fs from "fs";
import path from "path";
import crypto from "crypto";

type StoredUser = {
  id: string;
  name: string;
  email: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
};

export type PublicUser = { id: string; name: string; email: string };

const DATA_DIR = path.join(process.cwd(), ".data");
const USERS_FILE = path.join(DATA_DIR, "users.json");

function readUsers(): StoredUser[] {
  try {
    const raw = fs.readFileSync(USERS_FILE, "utf-8");
    return JSON.parse(raw) as StoredUser[];
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

export function hashSecret(value: string, salt: string): string {
  return crypto.scryptSync(value, salt, 64).toString("hex");
}

export function findUserByEmail(email: string): StoredUser | undefined {
  const normalized = email.trim().toLowerCase();
  return readUsers().find((u) => u.email === normalized);
}

/** Creates a user from an already-hashed password (used once an email OTP has been verified). */
export function createUserFromHash(name: string, email: string, salt: string, passwordHash: string): PublicUser {
  const normalized = email.trim().toLowerCase();
  if (findUserByEmail(normalized)) {
    throw new Error("EMAIL_TAKEN");
  }
  const user: StoredUser = {
    id: crypto.randomUUID(),
    name: name.trim(),
    email: normalized,
    salt,
    passwordHash,
    createdAt: new Date().toISOString(),
  };
  const users = readUsers();
  users.push(user);
  writeUsers(users);
  return { id: user.id, name: user.name, email: user.email };
}

export function createUser(name: string, email: string, password: string): PublicUser {
  const salt = crypto.randomBytes(16).toString("hex");
  return createUserFromHash(name, email, salt, hashSecret(password, salt));
}

export function verifyUser(email: string, password: string): PublicUser | null {
  const user = findUserByEmail(email);
  if (!user) return null;
  const candidate = hashSecret(password, user.salt);
  const match = crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(user.passwordHash, "hex"));
  if (!match) return null;
  return { id: user.id, name: user.name, email: user.email };
}
