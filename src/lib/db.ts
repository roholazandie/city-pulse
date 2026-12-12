import postgres from "postgres";

type Row = Record<string, unknown>;

export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

const SCHEMA = [
  `create table if not exists collections (
     ts timestamptz primary key,
     slot smallint not null,
     dow smallint not null,
     sources jsonb not null
   )`,
  // One row per ~650m grid cell per collection.
  `create table if not exists cell_metrics (
     ts timestamptz not null,
     cell text not null,
     slot smallint not null,
     weekend boolean not null,
     bikes int not null,
     capacity int not null,
     stations int not null,
     vehicles int not null,
     load real not null,
     primary key (cell, ts)
   )`,
  `create index if not exists cell_metrics_slot_idx on cell_metrics (weekend, slot, ts)`,
  `create table if not exists city_metrics (
     ts timestamptz primary key,
     slot smallint not null,
     weekend boolean not null,
     bikes int not null,
     docks int not null,
     vehicles int not null,
     load real not null,
     traffic_alerts int not null,
     delay_minutes int not null
   )`,
  `create table if not exists alerts (
     id text primary key,
     first_seen timestamptz not null,
     last_seen timestamptz not null,
     cause text not null,
     effect text not null,
     severity smallint not null,
     header text not null,
     label text,
     lat double precision,
     lon double precision,
     ends_at timestamptz
   )`,
];

declare global {
  var __pulseDb: Promise<Db> | undefined;
}

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  let db: Db;
  if (url) {
    const sql = postgres(url, { max: 3, idle_timeout: 20, prepare: false });
    db = { query: (text, params = []) => sql.unsafe(text, params as never[]) as never };
  } else {
    if (process.env.VERCEL) {
      throw new Error("DATABASE_URL is required on Vercel (the embedded database can't persist there).");
    }
    const { PGlite } = await import("@electric-sql/pglite");
    const { mkdir } = await import("node:fs/promises");
    const dir = process.env.PGLITE_DIR ?? ".data/pglite";
    await mkdir(dir, { recursive: true });
    const pg = await PGlite.create(dir);
    db = { query: async (text, params) => (await pg.query(text, params)).rows as never };
  }
  for (const stmt of SCHEMA) await db.query(stmt);
  return db;
}

export function getDb(): Promise<Db> {
  globalThis.__pulseDb ??= connect().catch((err) => {
    globalThis.__pulseDb = undefined;
    throw err;
  });
  return globalThis.__pulseDb;
}
