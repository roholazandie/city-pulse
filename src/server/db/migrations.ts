import type { Db } from "./client";

/**
 * Schema changes, applied in order and recorded in schema_migrations so each runs once.
 * Migration 1 is the original schema: every statement is idempotent, so it's safe on the
 * databases that already had it. Add new changes as new entries; never edit old ones.
 */
export const MIGRATIONS: { id: number; name: string; statements: string[] }[] = [
  {
    id: 1,
    name: "initial schema",
    statements: [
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
      // Baselines now come from cell_baselines, so raw rows no longer need a slot index.
      `drop index if exists cell_metrics_slot_idx`,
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
      // Events merged across sources; one row per real-world event occurrence.
      `create table if not exists events (
     id text primary key,
     title text not null,
     start_at timestamptz not null,
     end_at timestamptz,
     all_day boolean not null default false,
     venue text,
     address text,
     neighborhood text,
     lat double precision,
     lon double precision,
     url text,
     price text,
     category text,
     interest real,
     why text,
     sources jsonb not null,
     source_count int not null,
     first_seen timestamptz not null,
     last_seen timestamptz not null,
     merged_into text,
     pick_rank int,
     pick_why text
   )`,
      `create index if not exists events_start_idx on events (start_at)`,
      // Last extraction per scraped page, so unchanged pages skip the LLM.
      `create table if not exists source_pages (
     url text primary key,
     source text not null,
     hash text not null,
     events jsonb not null,
     fetched_at timestamptz not null
   )`,
      `create table if not exists venues (
     key text primary key,
     lat double precision,
     lon double precision,
     found boolean not null,
     geocoded_at timestamptz not null
   )`,
      `create table if not exists ingest_runs (
     ts timestamptz primary key,
     summary jsonb not null
   )`,
      `alter table source_pages add column if not exists links jsonb`,
      `alter table collections add column if not exists folded boolean not null default false`,
      `create table if not exists cell_baselines (
     cell text not null,
     weekend boolean not null,
     slot smallint not null,
     n int not null,
     n_fill int not null,
     mean_fill real,
     var_fill real not null,
     mean_load real not null,
     var_load real not null,
     days int not null,
     last_date date not null,
     primary key (cell, weekend, slot)
   )`,
      // Events starred on a device; reminders go to that device's push subscriptions.
      `create table if not exists saved_events (
     device text not null,
     event_id text not null,
     created_at timestamptz not null default now(),
     primary key (device, event_id)
   )`,
      // Geocoding retries: which lookup method last ran, what was searched, and the model's address guess.
      `alter table venues add column if not exists attempt smallint not null default 1`,
      `alter table venues add column if not exists label text`,
      `alter table venues add column if not exists suggested text`,
      // Thumbs up/down on events, with a snapshot of what was rated so taste outlives the event row.
      `create table if not exists event_feedback (
     device text not null,
     event_id text not null,
     vote smallint not null,
     title text not null,
     category text,
     created_at timestamptz not null default now(),
     primary key (device, event_id)
   )`,
      // Categories a device doesn't want picked or shown.
      `create table if not exists taste (
     device text primary key,
     muted jsonb not null default '[]'::jsonb,
     updated_at timestamptz not null default now()
   )`,
      // Generated evening plans: kept for history and to cap how many the app makes per day.
      `create table if not exists plans (
     id bigserial primary key,
     device text not null,
     created_at timestamptz not null default now(),
     date date not null,
     mood text,
     plan jsonb not null
   )`,
      // Net bike arrivals over the last ~30 minutes, and its running baseline.
      `alter table cell_metrics add column if not exists flow real`,
      `alter table cell_baselines add column if not exists n_flow int not null default 0`,
      `alter table cell_baselines add column if not exists mean_flow real`,
      `alter table cell_baselines add column if not exists var_flow real not null default 0`,
      // Road traffic from TomTom, when a key is configured.
      `alter table city_metrics add column if not exists road_jams int`,
      `alter table city_metrics add column if not exists road_delay_minutes int`,
      // Small key/value store for housekeeping timestamps.
      `create table if not exists meta (
     key text primary key,
     value text not null
   )`,
      `create table if not exists push_subscriptions (
     endpoint text primary key,
     subscription jsonb not null,
     lat double precision,
     lon double precision,
     digest boolean not null default true,
     surges boolean not null default true,
     created_at timestamptz not null default now(),
     updated_at timestamptz not null default now()
   )`,
      // Links a subscription to the device's saved events.
      `alter table push_subscriptions add column if not exists device text`,
      // One row per notification sent, so the same alert isn't repeated.
      `create table if not exists push_log (
     key text primary key,
     sent_at timestamptz not null
   )`,
      // Repair rows written before jsonb params were cast (they were stored as JSON strings).
      `update events set sources = (sources #>> '{}')::jsonb where jsonb_typeof(sources) = 'string'`,
      `update source_pages set events = (events #>> '{}')::jsonb where jsonb_typeof(events) = 'string'`,
      `update ingest_runs set summary = (summary #>> '{}')::jsonb where jsonb_typeof(summary) = 'string'`,
      `update collections set sources = (sources #>> '{}')::jsonb where jsonb_typeof(sources) = 'string'`,
    ],
  },
  {
    id: 2,
    name: "plan reservations",
    // A plan row is reserved before the model call, so the daily cap can't be raced past.
    statements: [`alter table plans alter column plan drop not null`],
  },
  {
    id: 3,
    name: "per-station bike flow",
    statements: [
      // Each station's last count, to clip rebalancing per station rather than per cell.
      `create table if not exists station_state (
         station_id text primary key,
         bikes int not null,
         ts timestamptz not null
       )`,
      // Clipped net arrivals since the previous snapshot; flow is then summed over 30 minutes.
      `alter table cell_metrics add column if not exists step_flow real`,
    ],
  },
  {
    id: 4,
    name: "history totals in meta",
    // The learning-progress numbers used to scan every snapshot on each request; seed the
    // running totals once from what's there.
    statements: [
      `insert into meta (key, value)
       select 'history', json_build_object(
         'collections', count(*),
         'days', count(distinct (ts at time zone 'America/New_York')::date),
         'since', min(ts),
         'lastDate', to_char(max(ts at time zone 'America/New_York'), 'YYYY-MM-DD'))::text
       from collections
       on conflict (key) do nothing`,
    ],
  },
  {
    id: 5,
    name: "complete snapshots",
    // A snapshot whose bike or vehicle feed failed has no cell rows; the app skips those.
    statements: [`alter table collections add column if not exists complete boolean not null default true`],
  },
  {
    id: 6,
    name: "unlisted surges",
    statements: [
      // One row per stretch of time a cell surged with no listed event or alert nearby: the
      // city's own calendar of things nobody announced. status: open (not looked into yet),
      // explained (cause found), unknown (looked, found nothing).
      `create table if not exists unlisted (
         id text primary key,
         cell text not null,
         place text not null,
         lat double precision not null,
         lon double precision not null,
         kind text not null,
         peak real not null,
         first_seen timestamptz not null,
         last_seen timestamptz not null,
         dow smallint not null,
         slot smallint not null,
         reasons jsonb not null,
         status text not null default 'open',
         cause text,
         detail text,
         source_url text,
         -- 'listings' when a listed event turned out to explain it, 'web' after a web search.
         checked_by text,
         checked_at timestamptz
       )`,
      `create index if not exists unlisted_cell_idx on unlisted (cell, last_seen)`,
    ],
  },
  {
    id: 7,
    name: "places",
    statements: [
      // Lasting places worth knowing about (a pottery studio, a weekly drawing night), from
      // OpenStreetMap and from the model's web searches. id: 'osm:node/123' or 'web:<slug>'.
      // interest is null until the model has rated the place; hidden ones (chains, closed,
      // not really a place) stay so they aren't rated or found again.
      `create table if not exists places (
         id text primary key,
         name text not null,
         kind text,
         blurb text,
         lat double precision,
         lon double precision,
         address text,
         neighborhood text,
         url text,
         -- How it runs, for people: "Mon–Wed 6:30–9:30 PM, $20 drop-in".
         schedule text,
         -- The same as data, for "on tonight": [{"day": 1, "start": "18:30", "end": "21:30"}].
         sessions jsonb not null default '[]'::jsonb,
         source text not null,
         tags jsonb,
         interest smallint,
         hidden boolean not null default false,
         first_seen timestamptz not null default now(),
         last_seen timestamptz not null default now()
       )`,
      `create table if not exists place_feedback (
         device text not null,
         place_id text not null,
         vote smallint not null,
         name text,
         kind text,
         created_at timestamptz not null default now(),
         primary key (device, place_id)
       )`,
      // When each discovery theme was last searched, so weekly runs rotate through them.
      `create table if not exists place_searches (
         theme text primary key,
         searched_at timestamptz not null,
         found int not null default 0
       )`,
    ],
  },
  {
    id: 8,
    name: "places checked against their own sites",
    statements: [
      // When the place's own website was last read, and whether it confirmed the schedule
      // (web searches get times and prices wrong now and then).
      `alter table places add column if not exists checked_at timestamptz`,
      `alter table places add column if not exists confirmed boolean not null default false`,
    ],
  },
  {
    id: 9,
    name: "re-check places whose opening hours became sessions",
    // The first site check listed opening hours as weekly sessions, crowding the Events tab.
    statements: [`update places set checked_at = null where confirmed`],
  },
  {
    id: 10,
    name: "places instagram",
    // The place's Instagram username: a link in the app, and the way to follow its posts later.
    statements: [
      `alter table places add column if not exists instagram text`,
      // Places whose "website" was their Instagram.
      `update places set instagram = coalesce(instagram, lower(substring(url from 'instagram\\.com/([A-Za-z0-9._]+)'))), url = null
       where url ~* 'instagram\\.com'`,
    ],
  },
  {
    id: 11,
    name: "places closed",
    // Closed for good (its own site said so): stays hidden even if a search finds it again.
    statements: [`alter table places add column if not exists closed boolean not null default false`],
  },
  {
    id: 12,
    name: "owner devices",
    // Whose votes shape picks for everyone (see server/events/owners.ts). The devices that
    // voted before this existed were the owner's.
    statements: [
      `create table if not exists owners (device text primary key, added_at timestamptz not null default now())`,
      `insert into owners (device)
         select device from event_feedback union select device from taste union select device from place_feedback
       on conflict do nothing`,
    ],
  },
  {
    id: 13,
    name: "geocode clock",
    // One row, in the main database only in practice: when the next geocoding lookup may go,
    // shared by every city and server instance (the free services allow ~1 request/second).
    statements: [`create table if not exists geocode_clock (id int primary key, next_at timestamptz not null)`],
  },
  {
    id: 14,
    name: "places cleanup",
    statements: [
      // Migration 10 read Instagram post and reel links as accounts named "p" or "reel".
      `update places set instagram = null
       where instagram in ('p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'tv', 'about', 'developer', 'legal')`,
      // Confirmed schedules from before sessions meant set happenings (migration 9's re-check
      // could leave opening hours in place when the site then said nothing): check once more.
      `update places set checked_at = null where confirmed`,
    ],
  },
  {
    id: 15,
    name: "places online and AM/PM re-check",
    // Checked again under the new rules: groups that may only meet online, and sessions
    // that start before 10 AM (some were evening sessions missing their PM).
    statements: [
      `update places set checked_at = null
       where not hidden and (blurb ~* '\\m(online|virtual|zoom)\\M'
         or exists (select 1 from jsonb_array_elements(sessions) s where s->>'start' < '10:00'))`,
    ],
  },
  {
    id: 16,
    name: "re-screen places",
    // The screening now also leaves out organizations that aren't somewhere to go (a radio
    // station, an office); everything shown is screened again, with what's known about it.
    // They stay listed as they are until screened again. Hand-added places are marked as such
    // on the next refresh, before screening.
    statements: [
      `alter table places add column if not exists rescreen boolean not null default false`,
      `update places set rescreen = true where not hidden`,
    ],
  },
  {
    id: 17,
    name: "re-screen what the screening left out",
    // The screening dropped walk-in galleries and famous museums as "not a place"; with keep
    // now only about whether it's a place (fame goes in interest), everything it left out,
    // except places closed for good, gets screened again.
    statements: [`update places set rescreen = true where hidden and not closed`],
  },
  {
    id: 18,
    name: "half-hourly flow",
    // Snapshots went from every 10 minutes to every 30, and flow from a half hour of steps to
    // about an hour: the flow learned so far is on the old scale, so it's learned again.
    // Fill and load don't depend on the schedule and are kept.
    statements: [`update cell_baselines set n_flow = 0, mean_flow = null, var_flow = 0`],
  },
];

/** Applies pending migrations. One round trip when the schema is current. */
export async function migrate(db: Db): Promise<number> {
  await db.query(`create table if not exists schema_migrations (
     id int primary key,
     name text not null,
     applied_at timestamptz not null default now()
   )`);
  const done = new Set((await db.query<{ id: number }>("select id from schema_migrations")).map((r) => r.id));
  let applied = 0;
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    for (const stmt of m.statements) await db.query(stmt);
    await db.query("insert into schema_migrations (id, name) values ($1, $2) on conflict do nothing", [m.id, m.name]);
    applied++;
  }
  return applied;
}
