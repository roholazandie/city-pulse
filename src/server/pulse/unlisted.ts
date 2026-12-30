import "server-only";
import { currentCity } from "@/cities";
import { pgArray, type Db } from "@/server/db/client";
import { env } from "@/server/env";
import { endsAt } from "@/server/events/store";
import { investigateSurge, type Usage } from "@/server/ingest/llm";
import type { Surge, SurgeKind } from "@/server/pulse/score";
import { CROWD_CATEGORIES } from "@/server/transit/exits";
import { distanceKm, localDate, localSlot } from "@/shared/geo";
import { isHoliday } from "@/shared/holidays";
import { cityTime, longDay, tz } from "@/shared/time";

/**
 * Surges nothing explains: no listed event, no transit alert, no road closure. Each stretch of
 * time a place stays busy like that becomes one row, which gets looked into once (first in
 * the event listings, then with a web search), so over the weeks the app keeps its own
 * calendar of things nobody announced, and notices the ones that repeat.
 */

// A new sighting within this long of the last one continues the same row.
const CONTINUES_MIN = 75;
// Only clearly unusual surges go in the calendar, and only the strongest few per snapshot:
// when dozens of places surge at once, it's the whole city (weather, rebalancing), not a
// local happening.
export const MIN_TRACK_SCORE = 3;
const MAX_TRACK_PER_SNAPSHOT = 3;
// Look into a surge once it has held for two snapshots.
const MIN_HELD_MIN = 20;
const CHECKS_PER_RUN = 2;
// At most one web search per collection, and it must finish well inside the route's limit.
const WEB_TIMEOUT_MS = 30_000;
// The web search (it costs money) is kept for strong surges that have lasted a while.
const MIN_WEB_PEAK = 3.5;
const MIN_WEB_HELD_MIN = 20;
// A listed crowd event this close, on at the time, probably explains it after all.
const LISTED_KM = 0.4;
// How far back the calendar and its patterns look.
const HISTORY_DAYS = 56;
// The same place on the same weekday, within this many half-hour slots, counts as a repeat.
const REPEAT_SLOTS = 2;
const MIN_PATTERN_DATES = 3;
const RECENT = 20;

export interface UnlistedNote {
  status: "open" | "explained" | "unknown";
  cause: string | null;
  detail: string | null;
  sourceUrl: string | null;
  /** Earlier dates this place surged on the same weekday at about this time. */
  repeats: number;
}

export interface UnlistedEntry extends UnlistedNote {
  id: string;
  cell: string;
  place: string;
  lat: number;
  lon: number;
  kind: SurgeKind;
  firstSeen: string;
  lastSeen: string;
}

export interface UnlistedPattern {
  place: string;
  lat: number;
  lon: number;
  /** e.g. "Thursdays around 9 PM". */
  when: string;
  dates: number;
  /** The most recent cause found, if any of the sightings was explained. */
  cause: string | null;
}

export interface UnlistedCalendar {
  recent: UnlistedEntry[];
  patterns: UnlistedPattern[];
}

/** A surge worth recording: trusted (has a baseline), nothing nearby explains it, and people are arriving rather than leaving. */
export const isUnexplained = (s: Surge) =>
  s.confidence === "baseline" &&
  s.kind !== "exodus" &&
  s.score >= MIN_TRACK_SCORE &&
  !s.events.length &&
  !s.alerts.length;

/**
 * Records this snapshot's strongest unexplained surges, extending a row when the same place
 * is still busy. Nothing is recorded on holidays, when the whole city is off its usual pattern.
 */
export async function trackUnlisted(db: Db, surges: Surge[], at: Date): Promise<number> {
  if (isHoliday(localDate(at), currentCity().country)) return 0;
  const { dow, slot } = localSlot(at);
  const strongest = surges
    .filter(isUnexplained)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_TRACK_PER_SNAPSHOT);
  let tracked = 0;
  for (const s of strongest) {
    const updated = await db.query(
      `update unlisted set last_seen = $2, peak = greatest(peak, $3), reasons = $4::text::jsonb
       where id = (select id from unlisted where cell = $1 and last_seen >= $2::timestamptz - make_interval(mins => $5)
                   order by last_seen desc limit 1)
       returning id`,
      [s.id, at, s.score, JSON.stringify(s.reasons), CONTINUES_MIN],
    );
    if (!updated.length) {
      await db.query(
        `insert into unlisted (id, cell, place, lat, lon, kind, peak, first_seen, last_seen, dow, slot, reasons)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11::text::jsonb) on conflict do nothing`,
        [`${s.id}@${at.toISOString()}`, s.id, s.place, s.lat, s.lon, s.kind, s.score, at, dow, slot, JSON.stringify(s.reasons)],
      );
    }
    tracked++;
  }
  return tracked;
}

/** The CAUSE / DETAIL / SOURCE lines at the end of the detective's answer; NONE means not found. */
export function parseVerdict(text: string): { cause: string | null; detail: string | null; sourceUrl: string | null } {
  const line = (name: string) => {
    const m = [...text.matchAll(new RegExp(`^\\s*\\**${name}\\**:\\s*(.+?)\\s*$`, "gim"))].at(-1);
    const v = m?.[1].replace(/^\*+|\*+$/g, "").trim();
    return !v || /^none\b/i.test(v) ? null : v;
  };
  const cause = line("CAUSE");
  const source = line("SOURCE");
  return {
    cause: cause ? cause.slice(0, 80) : null,
    detail: cause ? (line("DETAIL")?.slice(0, 240) ?? null) : null,
    sourceUrl: cause && source && /^https?:\/\/\S+$/i.test(source) ? source : null,
  };
}

interface Row {
  id: string;
  cell: string;
  place: string;
  lat: number;
  lon: number;
  kind: SurgeKind;
  peak: number;
  first_seen: Date;
  last_seen: Date;
  dow: number;
  slot: number;
  reasons: string[];
  status: UnlistedNote["status"];
  cause: string | null;
  detail: string | null;
  source_url: string | null;
}

/**
 * Looks into the strongest open surges: first whether a listed crowd event right there
 * explains it, then, for strong lasting ones and within the city's daily budget, asks the
 * model to search the web. Returns how many it checked.
 */
export async function investigateUnlisted(
  db: Db,
  now = new Date(),
): Promise<{ checked: number; explained: number; searches: number }> {
  const candidates = await db.query<Row>(
    `select * from unlisted
     where status = 'open' and last_seen >= $1::timestamptz - interval '45 minutes'
       and last_seen - first_seen >= make_interval(mins => $2)
     order by peak desc limit ${CHECKS_PER_RUN}`,
    [now, MIN_HELD_MIN],
  );
  const budget = currentCity().webChecksPerDay;
  let searched = false;
  const usage: Usage = { calls: 0, input: 0, output: 0, searches: 0 };
  let checked = 0;
  let explained = 0;
  for (const row of candidates) {
    const listed = await listedEventNear(db, row);
    if (listed) {
      await settle(db, row.id, now, "listings", { cause: listed.cause, detail: listed.detail, sourceUrl: listed.url });
      checked++;
      explained++;
      continue;
    }
    const heldMin = (new Date(row.last_seen).getTime() - new Date(row.first_seen).getTime()) / 60_000;
    if (row.peak < MIN_WEB_PEAK || heldMin < MIN_WEB_HELD_MIN) continue;
    if (searched || !budget || !env.anthropicKey() || (await webChecksToday(db, now)) >= budget) continue;
    // Claim it first: the attempt counts toward the day's budget and isn't picked again even
    // if the search fails or the function is cut off (it stays "unknown").
    await settle(db, row.id, now, "web", { cause: null, detail: null, sourceUrl: null });
    searched = true;
    const verdict = parseVerdict(await investigateSurge(question(row), usage, WEB_TIMEOUT_MS).catch(() => "CAUSE: NONE"));
    await settle(db, row.id, now, "web", verdict);
    checked++;
    if (verdict.cause) explained++;
  }
  return { checked, explained, searches: usage.searches ?? 0 };
}

async function settle(
  db: Db,
  id: string,
  at: Date,
  by: "listings" | "web",
  v: { cause: string | null; detail: string | null; sourceUrl: string | null },
) {
  await db.query(
    `update unlisted set status = $2, cause = $3, detail = $4, source_url = $5, checked_by = $6, checked_at = $7 where id = $1`,
    [id, v.cause ? "explained" : "unknown", v.cause, v.detail, v.sourceUrl, by, at],
  );
}

async function webChecksToday(db: Db, now: Date): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n from unlisted
     where checked_by = 'web' and (checked_at at time zone '${tz()}')::date = $1::date`,
    [localDate(now)],
  );
  return row?.n ?? 0;
}

/**
 * A listed crowd event (a game, a concert, a show; not an all-day exhibit or a workshop)
 * right at the surge and on while it lasted, that the ±3 h / 800 m match missed.
 */
async function listedEventNear(db: Db, row: Row) {
  const { bbox } = currentCity();
  const events = await db.query<{ title: string; venue: string | null; start_at: Date; url: string | null; lat: number; lon: number }>(
    `select title, venue, start_at, url, lat, lon from events
     where merged_into is null and lat is not null and not all_day
       and category = any($3::text[])
       and lat between $4 and $5 and lon between $6 and $7
       and start_at < $2::timestamptz + interval '1 hour' and ${endsAt()} > $1::timestamptz`,
    [row.first_seen, row.last_seen, pgArray([...CROWD_CATEGORIES]), bbox.south, bbox.north, bbox.west, bbox.east],
  );
  const near = events
    .map((e) => ({ e, km: distanceKm(row, e) }))
    .filter((x) => x.km < LISTED_KM)
    .sort((a, b) => a.km - b.km)[0];
  if (!near) return null;
  const { e } = near;
  return {
    cause: e.title.slice(0, 80),
    detail: [e.venue, `listed for ${cityTime(e.start_at)}`].filter(Boolean).join(" · "),
    url: e.url,
  };
}

function question(row: Row): string {
  const start = new Date(row.first_seen);
  return `Place: ${row.place}, ${currentCity().name} area (around ${row.lat.toFixed(4)}, ${row.lon.toFixed(4)})
When: ${longDay(localDate(start))}, busy since ${cityTime(start)}, still busy at ${cityTime(row.last_seen)} (local time)
What the sensors show:
${row.reasons.map((r) => `- ${r}`).join("\n")}

What is going on there?`;
}

/** "9 PM" for a half-hour slot. */
export function slotHour(slot: number): string {
  const h = Math.round(slot / 2) % 24;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
}

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** Earlier dates in `rows` at the same place and weekday, within an hour of `slot`. */
export function countRepeats(
  rows: { cell: string; dow: number; slot: number; date: string }[],
  target: { cell: string; dow: number; slot: number; date: string },
): number {
  const dates = new Set(
    rows
      .filter(
        (r) =>
          r.cell === target.cell && r.dow === target.dow && r.date < target.date && Math.abs(r.slot - target.slot) <= REPEAT_SLOTS,
      )
      .map((r) => r.date),
  );
  return dates.size;
}

/** Places that surge unannounced on the same weekday at about the same time, week after week. */
export function findPatterns(
  rows: { cell: string; place: string; lat: number; lon: number; dow: number; slot: number; date: string; cause: string | null }[],
): UnlistedPattern[] {
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.cell}|${r.dow}|${Math.round(r.slot / 2)}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: UnlistedPattern[] = [];
  for (const group of groups.values()) {
    const dates = new Set(group.map((r) => r.date));
    if (dates.size < MIN_PATTERN_DATES) continue;
    const latest = [...group].sort((a, b) => b.date.localeCompare(a.date));
    const first = latest[0];
    out.push({
      place: first.place,
      lat: first.lat,
      lon: first.lon,
      when: `${WEEKDAYS[first.dow]} around ${slotHour(first.slot)}`,
      dates: dates.size,
      cause: latest.find((r) => r.cause)?.cause ?? null,
    });
  }
  return out.sort((a, b) => b.dates - a.dates);
}

/** The app's own calendar: recent unannounced surges, and the ones that keep coming back. */
export async function unlistedCalendar(db: Db, now = new Date()): Promise<UnlistedCalendar> {
  // The whole history window (not just the newest rows), or weekly patterns never get the
  // three sightings they need.
  const rows = await db.query<Row>(
    `select * from unlisted where first_seen > $1::timestamptz - make_interval(days => $2) order by first_seen desc`,
    [now, HISTORY_DAYS],
  );
  const dated = rows.map((r) => ({ ...r, date: localDate(new Date(r.first_seen)) }));
  const recent = dated.slice(0, RECENT).map(
    (r): UnlistedEntry => ({
      id: r.id,
      cell: r.cell,
      place: r.place,
      lat: r.lat,
      lon: r.lon,
      kind: r.kind,
      firstSeen: new Date(r.first_seen).toISOString(),
      lastSeen: new Date(r.last_seen).toISOString(),
      status: r.status,
      cause: r.cause,
      detail: r.detail,
      sourceUrl: r.source_url,
      repeats: countRepeats(dated, r),
    }),
  );
  return { recent, patterns: findPatterns(dated) };
}

/** Marks the surges on screen that are in the unlisted calendar, with what's known about them. */
export function annotateSurges(surges: Surge[], recent: UnlistedEntry[], at: Date) {
  for (const s of surges) {
    if (!isUnexplained(s)) continue;
    const entry = recent.find((e) => e.cell === s.id && Date.parse(e.lastSeen) >= at.getTime() - 15 * 60_000);
    if (entry) {
      s.unlisted = {
        status: entry.status,
        cause: entry.cause,
        detail: entry.detail,
        sourceUrl: entry.sourceUrl,
        repeats: entry.repeats,
      };
    }
  }
}
