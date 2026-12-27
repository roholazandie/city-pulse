import "server-only";
import postgres from "postgres";
import { currentCity, type City } from "@/cities";
import "@/cities/server"; // installs the per-request city
import { env } from "../env";
import { migrate } from "./migrations";

type Row = Record<string, unknown>;

export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

declare global {
  var __pulseDbs: Map<string, Promise<Db>> | undefined;
}

const SAFE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** DATABASE_URL pointed at another database on the same server. */
export function urlForDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/** Creates a city's database the first time it's used. */
async function ensureDatabase(url: string, database: string) {
  if (!SAFE_NAME.test(database)) throw new Error(`Bad database name "${database}"`);
  const admin = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const [found] = await admin.unsafe("select 1 from pg_database where datname = $1", [database]);
    // Two cold starts can both find it missing; whichever creates it second is fine too.
    if (!found)
      await admin.unsafe(`create database ${database}`).catch((err: { code?: string }) => {
        if (err.code !== "42P04" && err.code !== "23505") throw err;
      });
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function connect(city: City): Promise<Db> {
  const base = env.databaseUrl();
  let db: Db;
  if (base) {
    if (city.database) await ensureDatabase(base, city.database);
    const url = city.database ? urlForDatabase(base, city.database) : base;
    const sql = postgres(url, { max: 3, idle_timeout: 20, prepare: false, onnotice: () => {} });
    db = { query: (text, params = []) => sql.unsafe(text, params as never[]) as never };
  } else {
    if (env.onVercel()) {
      throw new Error("DATABASE_URL is required on Vercel (the embedded database can't persist there).");
    }
    const { PGlite } = await import("@electric-sql/pglite");
    const { mkdir } = await import("node:fs/promises");
    // One embedded database per city, side by side.
    const dir = `${env.pgliteDir()}/${city.id}`;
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

/** The current city's database, connected and migrated once per process. */
export function getDb(): Promise<Db> {
  const city = currentCity();
  const dbs = (globalThis.__pulseDbs ??= new Map());
  let db = dbs.get(city.id);
  if (!db) {
    db = connect(city).catch((err) => {
      dbs.delete(city.id);
      throw err;
    });
    dbs.set(city.id, db);
  }
  return db;
}
