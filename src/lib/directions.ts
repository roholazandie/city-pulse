import { distanceKm } from "./geo";

const BASE = "https://api-v3.mbta.com";
const WALK_KMH = 4.8;
// Streets aren't straight lines; scale crow-flies distance to a rough walking distance.
const DETOUR = 1.3;
const ORIGIN_RADIUS_DEG = 0.006; // about 650 m
const DEST_RADIUS_DEG = 0.008; // about 850 m
const LOOKAHEAD_MIN = 45;
const MAX_TRIPS = 25;

type Point = { lat: number; lon: number };

export interface TransitOption {
  route: string;
  /** e.g. "Green Line E", "Red Line", "Bus 39". */
  name: string;
  /** Hex color without '#', from the MBTA. */
  color: string;
  fromStop: string;
  toStop: string;
  walkToStopMin: number;
  /** When to start walking to make this departure. */
  leaveAt: string;
  departsAt: string;
  rideMin: number;
  walkFromStopMin: number;
  arriveAt: string;
}

export interface Directions {
  walkMin: number;
  options: TransitOption[];
}

const walkMin = (a: Point, b: Point) => Math.max(1, Math.round(((distanceKm(a, b) * DETOUR) / WALK_KMH) * 60));

async function get(path: string) {
  const headers: Record<string, string> = {
    accept: "application/vnd.api+json",
  };
  if (process.env.MBTA_API_KEY) headers["x-api-key"] = process.env.MBTA_API_KEY;
  const res = await fetch(`${BASE}${path}`, { headers, cache: "no-store" });
  if (!res.ok)
    throw new Error(res.status === 429 ? "MBTA rate limit reached, try again in a minute" : `MBTA ${res.status}`);
  return res.json();
}

type Res = {
  id: string;
  type: string;
  attributes: Record<string, never>;
  relationships?: Record<string, { data: { id: string } | null }>;
};

function routeName(route: Res | undefined, id: string): string {
  if (!route) return id;
  const a = route.attributes as unknown as {
    type: number;
    short_name: string;
    long_name: string;
  };
  if (a.type === 3) return `Bus ${a.short_name || id}`;
  if (id.startsWith("Green-")) return `Green Line ${id.slice(6)}`;
  return a.long_name || id;
}

let cache: { key: string; at: number; value: Directions } | undefined;

/** Single-seat T and bus rides from `from` to `to`, using live departures and scheduled ride times. */
export async function directions(from: Point, to: Point): Promise<Directions> {
  const key = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
  if (cache?.key === key && Date.now() - cache.at < 60_000) return cache.value;

  const now = Date.now();
  const [pred, dest] = await Promise.all([
    get(
      `/predictions?filter[latitude]=${from.lat}&filter[longitude]=${from.lon}&filter[radius]=${ORIGIN_RADIUS_DEG}` +
        `&filter[route_type]=0,1,3&sort=departure_time&include=stop,route&page[limit]=150` +
        `&fields[prediction]=departure_time,stop_sequence&fields[stop]=name,latitude,longitude&fields[route]=type,short_name,long_name,color`,
    ),
    get(
      `/stops?filter[latitude]=${to.lat}&filter[longitude]=${to.lon}&filter[radius]=${DEST_RADIUS_DEG}` +
        `&filter[location_type]=0&fields[stop]=name,latitude,longitude`,
    ),
  ]);

  const included = new Map<string, Res>((pred.included ?? []).map((r: Res) => [`${r.type}:${r.id}`, r]));
  const destStops = new Map<string, Res>((dest.data as Res[]).map((s) => [s.id, s]));
  const stopPoint = (s: Res): Point => ({
    lat: s.attributes.latitude,
    lon: s.attributes.longitude,
  });

  // The first catchable departure per route, stop and trip.
  const candidates: {
    trip: string;
    route: string;
    stop: Res;
    seq: number;
    departs: number;
    walkTo: number;
  }[] = [];
  const seen = new Set<string>();
  for (const p of pred.data as Res[]) {
    const departs = Date.parse(p.attributes.departure_time ?? "");
    const stop = included.get(`stop:${p.relationships?.stop?.data?.id}`);
    const route = p.relationships?.route?.data?.id;
    const trip = p.relationships?.trip?.data?.id;
    if (!Number.isFinite(departs) || !stop || !route || !trip) continue;
    const walkTo = walkMin(from, stopPoint(stop));
    if (departs < now + walkTo * 60_000 || departs > now + LOOKAHEAD_MIN * 60_000) continue;
    const k = `${route}|${stop.id}`;
    if (seen.has(k) || seen.has(`trip:${trip}`)) continue;
    seen.add(k).add(`trip:${trip}`);
    candidates.push({
      trip,
      route,
      stop,
      seq: p.attributes.stop_sequence,
      departs,
      walkTo,
    });
    if (candidates.length >= MAX_TRIPS) break;
  }

  const walk = walkMin(from, to);
  if (!candidates.length || !destStops.size) {
    const value = { walkMin: walk, options: [] };
    cache = { key, at: Date.now(), value };
    return value;
  }

  // One request: scheduled times for every candidate trip at its origin stop and every stop near the venue.
  const stops = [...new Set([...candidates.map((c) => c.stop.id), ...destStops.keys()])];
  const sched = await get(
    `/schedules?filter[trip]=${candidates.map((c) => c.trip).join(",")}&filter[stop]=${stops.join(",")}` +
      `&fields[schedule]=arrival_time,departure_time,stop_sequence`,
  );
  const byTrip = new Map<string, Res[]>();
  for (const s of sched.data as Res[]) {
    const t = s.relationships?.trip?.data?.id;
    if (t) byTrip.set(t, [...(byTrip.get(t) ?? []), s]);
  }

  const options: { option: TransitOption; finish: number }[] = [];
  for (const c of candidates) {
    const rows = byTrip.get(c.trip) ?? [];
    const origin = rows.find((r) => r.relationships?.stop?.data?.id === c.stop.id);
    const originTime = Date.parse(origin?.attributes.departure_time ?? origin?.attributes.arrival_time ?? "");
    if (!Number.isFinite(originTime)) continue;
    let best: {
      stop: Res;
      ride: number;
      walkFrom: number;
      finish: number;
    } | null = null;
    for (const r of rows) {
      const stop = destStops.get(r.relationships?.stop?.data?.id ?? "");
      const arrive = Date.parse(r.attributes.arrival_time ?? "");
      if (!stop || r.attributes.stop_sequence <= c.seq || !Number.isFinite(arrive)) continue;
      const ride = Math.max(1, Math.round((arrive - originTime) / 60_000));
      const walkFrom = walkMin(stopPoint(stop), to);
      const finish = c.departs + (ride + walkFrom) * 60_000;
      if (!best || finish < best.finish) best = { stop, ride, walkFrom, finish };
    }
    if (!best) continue;
    const route = included.get(`route:${c.route}`);
    options.push({
      finish: best.finish,
      option: {
        route: c.route,
        name: routeName(route, c.route),
        color: (route?.attributes as { color?: string } | undefined)?.color ?? "7C878E",
        fromStop: c.stop.attributes.name,
        toStop: best.stop.attributes.name,
        walkToStopMin: c.walkTo,
        leaveAt: new Date(c.departs - c.walkTo * 60_000).toISOString(),
        departsAt: new Date(c.departs).toISOString(),
        rideMin: best.ride,
        walkFromStopMin: best.walkFrom,
        arriveAt: new Date(best.finish).toISOString(),
      },
    });
  }

  // Best arrival per route, earliest first; drop rides that lose to just walking.
  const byRoute = new Map<string, (typeof options)[0]>();
  for (const o of options.sort((a, b) => a.finish - b.finish))
    if (!byRoute.has(o.option.name)) byRoute.set(o.option.name, o);
  const walkFinish = now + walk * 60_000;
  const value = {
    walkMin: walk,
    options: [...byRoute.values()]
      .filter((o) => o.finish < walkFinish)
      .slice(0, 3)
      .map((o) => o.option),
  };
  cache = { key, at: Date.now(), value };
  return value;
}
