import "server-only";
import { BY_OWNER } from "@/server/events/owners";
import type { Db } from "@/server/db/client";
import { eventsByIds, type PulseEvent } from "@/server/events/store";
import { tasteSummary } from "@/server/events/taste";
import { fetchWeather } from "@/server/feeds/weather";
import { planNight, type Usage } from "@/server/ingest/llm";
import { cityServer } from "@/cities/server";
import type { TransitOption } from "@/server/transit/types";
import { localDate, walkMinutes } from "@/shared/geo";
import { cityDateTime, cityTime, longDay, tz } from "@/shared/time";

// Each plan is one model call (about a cent); caps keep a public endpoint from running up the bill.
const PLANS_PER_DEVICE_PER_DAY = 15;
const PLANS_PER_DAY = 40;
const CANDIDATES = 60;
// Live departures only make sense for a first stop starting soon.
const LIVE_TRANSIT_WITHIN_MIN = 150;

export const MOODS = ["lively", "low-key", "free"] as const;
export type Mood = (typeof MOODS)[number];

type Point = { lat: number; lon: number };

export interface PlanStop {
  event: PulseEvent;
  note: string;
  after: string | null;
  /** How to get here from the previous stop (or from you, for the first). */
  leg: { walkMin: number | null; transit: TransitOption[] };
}

export interface Plan {
  title: string;
  summary: string;
  date: string;
  stops: PlanStop[];
}

/** A reason the plan couldn't be made that's fine to show the user as-is. */
export class PlanError extends Error {
  constructor(
    message: string,
    readonly status: 422 | 429,
  ) {
    super(message);
  }
}

export async function makePlan(
  db: Db,
  opts: { device: string; date?: string; here: Point | null; mood: Mood | null },
): Promise<Plan> {
  const now = new Date();
  const date = opts.date ?? localDate(now);

  // Reserve a row before the paid model call, then count including it: concurrent requests
  // can't all slip under the cap, and failed attempts count too.
  const [{ id: reservation }] = await db.query<{ id: number }>(
    "insert into plans (device, date, mood) values ($1, $2, $3) returning id",
    [opts.device, date, opts.mood],
  );
  const [{ mine, total }] = await db.query<{ mine: number; total: number }>(
    `select count(*) filter (where device = $1)::int as mine, count(*)::int as total
     from plans where created_at > now() - interval '1 day'`,
    [opts.device],
  );
  if (mine > PLANS_PER_DEVICE_PER_DAY || total > PLANS_PER_DAY) {
    await db.query("delete from plans where id = $1", [reservation]);
    throw new PlanError("That's enough plans for today. Try again tomorrow.", 429);
  }

  // The evening: from 5 PM (or now, if later) until 2 AM.
  const rows = await db.query<{
    id: string;
    title: string;
    start_at: Date;
    end_at: Date | null;
    all_day: boolean;
    venue: string | null;
    neighborhood: string | null;
    category: string | null;
    price: string | null;
    interest: number | null;
    lat: number | null;
    lon: number | null;
  }>(
    `select id, title, start_at, end_at, all_day, venue, neighborhood, category, price, interest, lat, lon
     from events
     where merged_into is null
       and start_at >= greatest($2::timestamptz, (($1::date)::timestamp + interval '17 hours') at time zone '${tz()}')
       and start_at < (($1::date + 1)::timestamp + interval '2 hours') at time zone '${tz()}'
       and not all_day
       and id not in (select event_id from event_feedback where vote < 0 and ${BY_OWNER})
     order by pick_rank asc nulls last, interest desc nulls last
     limit ${CANDIDATES}`,
    [date, now],
  );
  const taste = await tasteSummary(db);
  const candidates = rows.filter((r) => !taste.muted.has(r.category ?? "other"));
  if (candidates.length < 2) throw new PlanError("There aren't enough evening events listed for that day yet.", 422);

  const weather = await fetchWeather().catch(() => []);
  const lines = candidates.map((r) =>
    [
      r.id,
      cityTime(r.start_at),
      r.end_at ? cityTime(r.end_at) : "?",
      r.title,
      r.venue ?? "?",
      r.neighborhood ?? "?",
      r.category,
      r.price,
      r.interest,
      opts.here && r.lat != null && r.lon != null ? `${walkMinutes(opts.here, { lat: r.lat, lon: r.lon })} min` : "?",
    ].join(" | "),
  );
  const context = [
    `Now: ${cityDateTime(now)}`,
    `Evening to plan: ${longDay(date)}`,
    `Weather: ${weather.map((w) => `${w.name}: ${w.detail}`).join(" ") || "unknown"}`,
    opts.mood && `Mood: ${opts.mood}${opts.mood === "free" ? " (only free events)" : ""}`,
    taste.text,
  ]
    .filter(Boolean)
    .join("\n");

  const usage: Usage = { calls: 0, input: 0, output: 0 };
  const plan = await planNight(lines, context, usage);

  // Keep only real ids, in time order, and work out how to get from one stop to the next.
  const offered = new Set(candidates.map((c) => c.id));
  const ids = plan.stops.map((s) => s.id).filter((id) => offered.has(id));
  const known = new Map((await eventsByIds(db, ids)).map((e) => [e.id, e]));
  const picked = plan.stops
    .filter((s) => known.has(s.id))
    .map((s) => ({ ...s, event: known.get(s.id)! }))
    .sort((a, b) => Date.parse(a.event.start) - Date.parse(b.event.start));
  if (!picked.length) throw new PlanError("Couldn't put a plan together from those events. Try again.", 422);

  const stops: PlanStop[] = [];
  let prev: Point | null = opts.here;
  for (const s of picked) {
    const at = s.event.lat != null && s.event.lon != null ? { lat: s.event.lat, lon: s.event.lon } : null;
    let transit: TransitOption[] = [];
    const soon = Date.parse(s.event.start) - Date.now() < LIVE_TRANSIT_WITHIN_MIN * 60_000;
    if (!stops.length && prev && at && soon) transit = (await cityServer().transit.directions(prev, at).catch(() => null))?.options ?? [];
    stops.push({
      event: s.event,
      note: s.note,
      after: s.after,
      leg: { walkMin: prev && at ? walkMinutes(prev, at) : null, transit },
    });
    prev = at ?? prev;
  }

  const result: Plan = { title: plan.title, summary: plan.summary, date, stops };
  await db.query("update plans set plan = $2::text::jsonb where id = $1", [reservation, JSON.stringify({ ...result, usage })]);
  return result;
}
