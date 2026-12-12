import { BOSTON } from "../geo";

export interface PulseEvent {
  name: string;
  venue: string;
  lat: number;
  lon: number;
  start: string;
  url: string;
}

let cached: { at: number; value: PulseEvent[] } | undefined;

/** Ticketed events today and tomorrow. Optional: needs a free TICKETMASTER_API_KEY. */
export async function fetchEvents(): Promise<PulseEvent[]> {
  const key = process.env.TICKETMASTER_API_KEY;
  if (!key) return [];
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
  const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const params = new URLSearchParams({
    apikey: key,
    latlong: `${BOSTON.lat},${BOSTON.lon}`,
    radius: "10",
    unit: "miles",
    startDateTime: iso(new Date(Date.now() - 6 * 3600_000)),
    endDateTime: iso(new Date(Date.now() + 30 * 3600_000)),
    size: "200",
    sort: "date,asc",
  });
  const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Ticketmaster ${res.status}`);
  const json = await res.json();
  const value: PulseEvent[] = [];
  for (const e of json._embedded?.events ?? []) {
    const venue = e._embedded?.venues?.[0];
    const loc = venue?.location;
    const start = e.dates?.start?.dateTime;
    if (!loc || !start) continue;
    value.push({ name: e.name, venue: venue.name, lat: Number(loc.latitude), lon: Number(loc.longitude), start, url: e.url });
  }
  cached = { at: Date.now(), value };
  return value;
}
