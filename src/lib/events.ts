import type { Db } from "./db";

export interface PulseEvent {
  id: string;
  name: string;
  start: string;
  end: string | null;
  allDay: boolean;
  venue: string | null;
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

/** Events that are on now or start within the next ~30 hours, editor's picks first. */
export async function upcomingEvents(db: Db, now: Date): Promise<PulseEvent[]> {
  const rows = await db.query<Record<string, never>>(
    `select id, title, start_at, end_at, all_day, venue, neighborhood, lat, lon, url, price, category, interest, why,
            pick_why, sources, pick_rank
     from events
     where merged_into is null
       and coalesce(end_at, start_at + interval '3 hours') > $1
       and start_at < $1::timestamptz + interval '30 hours'
     order by pick_rank asc nulls last, interest desc nulls last, start_at
     limit 200`,
    [now],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.title,
    start: new Date(r.start_at).toISOString(),
    end: r.end_at ? new Date(r.end_at).toISOString() : null,
    allDay: r.all_day,
    venue: r.venue,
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
  }));
}
