import "server-only";
import { mbtaGet } from "@/server/feeds/mbta";
import { walkMinutes } from "@/shared/geo";

const ORIGIN_RADIUS_DEG = 0.006; // about 650 m
const DEST_RADIUS_DEG = 0.008; // about 850 m
const LOOKAHEAD_MIN = 45;
const MAX_TRIPS = 25;
const MAX_OPTIONS = 3;
const CACHE_MS = 60_000;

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

/** A JSON:API resource from the MBTA v3 API. */
export type Resource = {
  id: string;
  type: string;
  attributes: Record<string, never>;
  relationships?: Record<string, { data: { id: string } | null }>;
};
export type Doc = { data: Resource[]; included?: Resource[] };

export interface Departure {
  trip: string;
  route: string;
  stop: Resource;
  seq: number;
  departs: number;
  walkTo: number;
}

const stopPoint = (s: Resource): Point => ({ lat: s.attributes.latitude, lon: s.attributes.longitude });

export function routeName(route: Resource | undefined, id: string): string {
  if (!route) return id;
  const a = route.attributes as unknown as { type: number; short_name: string; long_name: string };
  if (a.type === 3) return `Bus ${a.short_name || id}`;
  if (id.startsWith("Green-")) return `Green Line ${id.slice(6)}`;
  return a.long_name || id;
}

/** The first departure you can still walk to in time, per route and stop, within the lookahead. */
export function catchableDepartures(predictions: Doc, from: Point, now: number): Departure[] {
  const included = new Map((predictions.included ?? []).map((r) => [`${r.type}:${r.id}`, r]));
  const out: Departure[] = [];
  const seen = new Set<string>();
  for (const p of predictions.data) {
    const departs = Date.parse(p.attributes.departure_time ?? "");
    const stop = included.get(`stop:${p.relationships?.stop?.data?.id}`);
    const route = p.relationships?.route?.data?.id;
    const trip = p.relationships?.trip?.data?.id;
    if (!Number.isFinite(departs) || !stop || !route || !trip) continue;
    const walkTo = walkMinutes(from, stopPoint(stop));
    if (departs < now + walkTo * 60_000 || departs > now + LOOKAHEAD_MIN * 60_000) continue;
    const key = `${route}|${stop.id}`;
    if (seen.has(key) || seen.has(`trip:${trip}`)) continue;
    seen.add(key).add(`trip:${trip}`);
    out.push({ trip, route, stop, seq: p.attributes.stop_sequence, departs, walkTo });
    if (out.length >= MAX_TRIPS) break;
  }
  return out;
}

/**
 * Turns departures plus the trips' scheduled stops into options: only trips that reach a
 * stop near the destination after boarding, best arrival per route, and only when riding
 * beats walking.
 */
export function rankTrips(
  departures: Departure[],
  routes: Map<string, Resource>,
  destStops: Map<string, Resource>,
  schedules: Doc,
  to: Point,
  now: number,
  walkMin: number,
): TransitOption[] {
  const byTrip = new Map<string, Resource[]>();
  for (const s of schedules.data) {
    const t = s.relationships?.trip?.data?.id;
    if (t) byTrip.set(t, [...(byTrip.get(t) ?? []), s]);
  }

  const options: { option: TransitOption; finish: number }[] = [];
  for (const d of departures) {
    const rows = byTrip.get(d.trip) ?? [];
    const origin = rows.find((r) => r.relationships?.stop?.data?.id === d.stop.id);
    const originTime = Date.parse(origin?.attributes.departure_time ?? origin?.attributes.arrival_time ?? "");
    if (!Number.isFinite(originTime)) continue;
    let best: { stop: Resource; ride: number; walkFrom: number; finish: number } | null = null;
    for (const r of rows) {
      const stop = destStops.get(r.relationships?.stop?.data?.id ?? "");
      const arrive = Date.parse(r.attributes.arrival_time ?? "");
      if (!stop || r.attributes.stop_sequence <= d.seq || !Number.isFinite(arrive)) continue;
      const ride = Math.max(1, Math.round((arrive - originTime) / 60_000));
      const walkFrom = walkMinutes(stopPoint(stop), to);
      const finish = d.departs + (ride + walkFrom) * 60_000;
      if (!best || finish < best.finish) best = { stop, ride, walkFrom, finish };
    }
    if (!best) continue;
    const route = routes.get(d.route);
    options.push({
      finish: best.finish,
      option: {
        route: d.route,
        name: routeName(route, d.route),
        color: (route?.attributes as { color?: string } | undefined)?.color ?? "7C878E",
        fromStop: d.stop.attributes.name,
        toStop: best.stop.attributes.name,
        walkToStopMin: d.walkTo,
        leaveAt: new Date(d.departs - d.walkTo * 60_000).toISOString(),
        departsAt: new Date(d.departs).toISOString(),
        rideMin: best.ride,
        walkFromStopMin: best.walkFrom,
        arriveAt: new Date(best.finish).toISOString(),
      },
    });
  }

  const byRoute = new Map<string, (typeof options)[number]>();
  for (const o of options.sort((a, b) => a.finish - b.finish)) if (!byRoute.has(o.option.name)) byRoute.set(o.option.name, o);
  const walkFinish = now + walkMin * 60_000;
  return [...byRoute.values()]
    .filter((o) => o.finish < walkFinish)
    .slice(0, MAX_OPTIONS)
    .map((o) => o.option);
}

let cache: { key: string; at: number; value: Directions } | undefined;

/** Single-seat T and bus rides from `from` to `to`, using live departures and scheduled ride times. */
export async function directions(from: Point, to: Point): Promise<Directions> {
  const key = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
  if (cache?.key === key && Date.now() - cache.at < CACHE_MS) return cache.value;

  const now = Date.now();
  const walk = walkMinutes(from, to);
  const [predictions, dest] = (await Promise.all([
    mbtaGet(
      `/predictions?filter[latitude]=${from.lat}&filter[longitude]=${from.lon}&filter[radius]=${ORIGIN_RADIUS_DEG}` +
        `&filter[route_type]=0,1,3&sort=departure_time&include=stop,route&page[limit]=150` +
        `&fields[prediction]=departure_time,stop_sequence&fields[stop]=name,latitude,longitude&fields[route]=type,short_name,long_name,color`,
    ),
    mbtaGet(
      `/stops?filter[latitude]=${to.lat}&filter[longitude]=${to.lon}&filter[radius]=${DEST_RADIUS_DEG}` +
        `&filter[location_type]=0&fields[stop]=name,latitude,longitude`,
    ),
  ])) as [Doc, Doc];

  const departures = catchableDepartures(predictions, from, now);
  const destStops = new Map(dest.data.map((s) => [s.id, s]));
  let options: TransitOption[] = [];
  if (departures.length && destStops.size) {
    // One request: scheduled times for every candidate trip at its boarding stop and every stop near the venue.
    const stops = [...new Set([...departures.map((d) => d.stop.id), ...destStops.keys()])];
    const schedules = (await mbtaGet(
      `/schedules?filter[trip]=${departures.map((d) => d.trip).join(",")}&filter[stop]=${stops.join(",")}` +
        `&fields[schedule]=arrival_time,departure_time,stop_sequence`,
    )) as Doc;
    const routes = new Map((predictions.included ?? []).filter((r) => r.type === "route").map((r) => [r.id, r]));
    options = rankTrips(departures, routes, destStops, schedules, to, now, walk);
  }

  const value = { walkMin: walk, options };
  cache = { key, at: Date.now(), value };
  return value;
}
