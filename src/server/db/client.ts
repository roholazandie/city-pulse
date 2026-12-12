import "server-only";
import postgres from "postgres";
import { env } from "../env";
import { migrate } from "./migrations";

type Row = Record<string, unknown>;

export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

declare global {
  var __pulseDb: Promise<Db> | undefined;
}

async function connect(): Promise<Db> {
  const url = env.databaseUrl();
  let db: Db;
  if (url) {
    const sql = postgres(url, { max: 3, idle_timeout: 20, prepare: false, onnotice: () => {} });
    db = { query: (text, params = []) => sql.unsafe(text, params as never[]) as never };
  } else {
    if (env.onVercel()) {
      throw new Error("DATABASE_URL is required on Vercel (the embedded database can't persist there).");
    }
    const { PGlite } = await import("@electric-sql/pglite");
    const { mkdir } = await import("node:fs/promises");
    const dir = env.pgliteDir();
    await mkdir(dir, { recursive: true });
    const pg = await PGlite.create(dir);
    db = { query: async (text, params) => (await pg.query(text, params)).rows as never };
  }
  await migrate(db);
  return db;
}

/**
 * A Postgres array literal for an `$n::text[]` parameter, with every element quoted and
 * escaped. Safer than joining ids with commas, which breaks on commas, quotes or braces.
 */
export function pgArray(values: readonly (string | number)[]): string {
  return `{${values.map((v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

/**
 * Multi-row insert: `head` is "insert into t (a, b, c)", each row matches those columns,
 * and `tail` is any "on conflict …" clause. `casts` maps a column index to a cast, e.g.
 * { 3: "::text::jsonb" } for JSON strings (without it postgres.js stores them as JSON strings).
 * Sent in batches to stay under the parameter limit.
 */
export async function insertMany(
  db: Db,
  head: string,
  rows: unknown[][],
  tail = "",
  { casts = {} as Record<number, string>, batch = 500 } = {},
): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    const part = rows.slice(i, i + batch);
    const params: unknown[] = [];
    const tuples = part.map(
      (row) => `(${row.map((v, col) => (params.push(v), `$${params.length}${casts[col] ?? ""}`)).join(",")})`,
    );
    await db.query(`${head} values ${tuples.join(",")} ${tail}`, params);
  }
}

export function getDb(): Promise<Db> {
  globalThis.__pulseDb ??= connect().catch((err) => {
    globalThis.__pulseDb = undefined;
    throw err;
  });
  return globalThis.__pulseDb;
}
