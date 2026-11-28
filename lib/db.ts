import { Pool } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __hiremindPool: Pool | undefined;
}

function createPool(): Pool {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
    max: 10,
  });
  return pool;
}

export const pool = globalThis.__hiremindPool ?? createPool();
if (process.env.NODE_ENV !== "production") {
  globalThis.__hiremindPool = pool;
}

/** Run once at app start to ensure tables exist. */
export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_signups (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      code_salt TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      attempts INTEGER NOT NULL,
      last_sent_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      owner_email TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      team TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      employment_type TEXT NOT NULL DEFAULT '',
      required_skills TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}
