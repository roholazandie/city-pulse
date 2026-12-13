import "server-only";
import { pgArray, type Db } from "@/server/db/client";
import { tz } from "@/shared/time";

export interface PulseEvent {
  id: string;
  name: string;
  start: string;
  end: string | null;
  allDay: boolean;
  venue: string | null;
  address: string | null;
  neighborhood: string | null;
  lat: number | null;
  lon: number | null;
  url: string | null;
  price: string | null;
  category: string | null;
  interest: number | null;
  why: string | null;
  sources: { source: string; url: string }[];
  pickRank: number | null;
  distanceKm?: number;
}

const COLUMNS = `id, title, start_at, end_at, all_day, venue, address, neighborhood, lat, lon, url, price, category, interest, why,
                 pick_why, sources, pick_rank`;
/**
 * When an event is over: its end time, or the end of its local day for all-day events,
 * or three hours after it starts when no end is listed.
 */
export const endsAt = () => `coalesce(end_at, case when all_day
  then (((start_at at time zone '${tz()}')::date + 1)::timestamp at time zone '${tz()}')
  else start_at + interval '3 hours' end)`;

const ORDER = "order by pick_rank asc nulls last, interest desc nulls last, start_at";

/** Events that are on now or start within the next ~30 hours, editor's picks first. */
export async function upcomingEvents(db: Db, now: Date): Promise<PulseEvent[]> {
  const rows = await db.query<Record<string, never>>(
    `select ${COLUMNS} from events
     where merged_into is null
       and ${endsAt()} > $1
       and start_at < $1::timestamptz + interval '30 hours'
     ${ORDER} limit 200`,
    [now],
  );
  return rows.map(toEvent);
}

/** Events starting on a city-local date (YYYY-MM-DD), hiding ones that are already over. */
export async function eventsOn(db: Db, date: string, now: Date): Promise<PulseEvent[]> {
  const rows = await db.query<Record<string, never>>(
    `select ${COLUMNS} from events
     where merged_into is null
       and start_at >= ($1::date)::timestamp at time zone '${tz()}'
       and start_at < ($1::date + 1)::timestamp at time zone '${tz()}'
       and ${endsAt()} > $2
     ${ORDER} limit 300`,
    [date, now],
  );
  return rows.map(toEvent);
}

export async function eventsByIds(db: Db, ids: string[]): Promise<PulseEvent[]> {
  if (!ids.length) return [];
  const rows = await db.query<Record<string, never>>(`select ${COLUMNS} from events where id = any($1::text[])`, [
    pgArray(ids),
  ]);
  return rows.map(toEvent);
}

function toEvent(r: Record<string, never>): PulseEvent {
  return {
    id: r.id,
    name: r.title,
    start: new Date(r.start_at).toISOString(),
    end: r.end_at ? new Date(r.end_at).toISOString() : null,
    allDay: r.all_day,
    venue: r.venue,
    address: r.address,
    neighborhood: r.neighborhood,
    lat: r.lat,
    lon: r.lon,
    url: r.url,
    price: r.price,
    category: r.category,
    interest: r.interest,
    why: r.pick_why ?? r.why,
    sources: r.sources,
    pickRank: r.pick_rank,
  };
}
