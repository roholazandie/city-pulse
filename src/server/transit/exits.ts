import "server-only";
import type { PulseEvent } from "@/server/events/store";
import { fetchStations } from "@/server/feeds/bluebikes";
import { mbtaGet } from "@/server/feeds/mbta";
import type { Surge } from "@/server/pulse/score";
import { routeName, type Doc, type Resource } from "@/server/transit/directions";
import { distanceKm, localDate, walkMinutes } from "@/shared/geo";
import { TZ } from "@/shared/time";

/**
 * Getting out of a big game or show: when it should end, how long the nearest station stays
 * jammed, and the quieter way home (another station a short walk away, or a Bluebike).
 */

type Point = { lat: number; lon: number };

export interface Station extends Point {
  /** MBTA parent station id. */
  id: string;
  name: string;
  lines: string;
}

interface Venue extends Point {
  name: string;
  match: RegExp;
  /** Minutes the main station stays jammed after the crowd lets out. */
  crushMin: number;
  main: Station;
  /** Quieter options, best first. */
  alternatives: Station[];
}

const S = {
  north: { id: "place-north", name: "North Station", lines: "Orange, Green, Commuter Rail", lat: 42.365577, lon: -71.06129 },
  haymarket: { id: "place-haecl", name: "Haymarket", lines: "Orange, Green", lat: 42.363021, lon: -71.05829 },
  bowdoin: { id: "place-bomnl", name: "Bowdoin", lines: "Blue", lat: 42.361365, lon: -71.062037 },
  sciencePark: { id: "place-spmnl", name: "Science Park/West End", lines: "Green", lat: 42.366664, lon: -71.067666 },
  kenmore: { id: "place-kencl", name: "Kenmore", lines: "Green B, C, D", lat: 42.348949, lon: -71.095169 },
  lansdowne: { id: "place-WML-0025", name: "Lansdowne", lines: "Commuter Rail", lat: 42.347581, lon: -71.099974 },
  fenway: { id: "place-fenwy", name: "Fenway", lines: "Green D", lat: 42.345403, lon: -71.104213 },
  hynes: { id: "place-hymnl", name: "Hynes Convention Center", lines: "Green B, C, D", lat: 42.347888, lon: -71.087903 },
  mfa: { id: "place-mfa", name: "Museum of Fine Arts", lines: "Green E", lat: 42.337711, lon: -71.095512 },
  amory: { id: "place-amory", name: "Amory Street", lines: "Green B", lat: 42.350992, lon: -71.114748 },
  babcock: { id: "place-babck", name: "Babcock Street", lines: "Green B", lat: 42.351616, lon: -71.119924 },
  buCentral: { id: "place-bucen", name: "Boston University Central", lines: "Green B", lat: 42.350082, lon: -71.106865 },
  stPaul: { id: "place-stpul", name: "Saint Paul Street", lines: "Green C", lat: 42.343254, lon: -71.116954 },
  wtc: { id: "place-wtcst", name: "World Trade Center", lines: "Silver Line", lat: 42.34863, lon: -71.04246 },
  slWay: { id: "place-conrd", name: "Silver Line Way", lines: "Silver Line", lat: 42.347154, lon: -71.038385 },
  courthouse: { id: "place-crtst", name: "Courthouse", lines: "Silver Line", lat: 42.35245, lon: -71.04685 },
  southStation: { id: "place-sstat", name: "South Station", lines: "Red, Silver Line, Commuter Rail", lat: 42.352271, lon: -71.055242 },
  symphony: { id: "place-symcl", name: "Symphony", lines: "Green E", lat: 42.342687, lon: -71.085056 },
  massAve: { id: "place-masta", name: "Massachusetts Avenue", lines: "Orange", lat: 42.341512, lon: -71.083423 },
  northeastern: { id: "place-nuniv", name: "Northeastern University", lines: "Green E", lat: 42.340401, lon: -71.088806 },
  ruggles: { id: "place-rugg", name: "Ruggles", lines: "Orange, Commuter Rail", lat: 42.336377, lon: -71.088961 },
  bostonLanding: { id: "place-WML-0035", name: "Boston Landing", lines: "Commuter Rail", lat: 42.357293, lon: -71.139883 },
  packards: { id: "place-brico", name: "Packard's Corner", lines: "Green B", lat: 42.351967, lon: -71.125031 },
} satisfies Record<string, Station>;

const GARDEN = { main: S.north, alternatives: [S.haymarket, S.bowdoin, S.sciencePark] };
const FENWAY = { main: S.kenmore, alternatives: [S.lansdowne, S.fenway, S.hynes, S.mfa] };
const COMM_AVE = { main: S.amory, alternatives: [S.babcock, S.buCentral, S.stPaul] };
const SEAPORT = { main: S.wtc, alternatives: [S.slWay, S.courthouse, S.southStation] };
const SYMPHONY = { main: S.symphony, alternatives: [S.massAve, S.northeastern, S.hynes] };

/** Venues big enough to jam their station when a show lets out. */
export const VENUES: Venue[] = [
  { name: "TD Garden", match: /\btd garden\b/i, lat: 42.3662, lon: -71.0621, crushMin: 35, ...GARDEN },
  { name: "Big Night Live", match: /big night live/i, lat: 42.3657, lon: -71.0617, crushMin: 15, ...GARDEN },
  { name: "Fenway Park", match: /fenway park/i, lat: 42.3467, lon: -71.0972, crushMin: 45, ...FENWAY },
  { name: "MGM Music Hall", match: /mgm music hall/i, lat: 42.3462, lon: -71.0961, crushMin: 25, ...FENWAY },
  { name: "House of Blues", match: /house of blues/i, lat: 42.3474, lon: -71.0951, crushMin: 20, ...FENWAY },
  { name: "Agganis Arena", match: /agganis/i, lat: 42.3518, lon: -71.1166, crushMin: 25, ...COMM_AVE },
  { name: "Paradise Rock Club", match: /paradise rock/i, lat: 42.3517, lon: -71.1186, crushMin: 10, ...COMM_AVE },
  { name: "Leader Bank Pavilion", match: /leader bank pavilion/i, lat: 42.348, lon: -71.0353, crushMin: 30, ...SEAPORT },
  { name: "Symphony Hall", match: /symphony hall/i, lat: 42.3426, lon: -71.0857, crushMin: 15, ...SYMPHONY },
  { name: "Matthews Arena", match: /matthews arena/i, lat: 42.341, lon: -71.0848, crushMin: 20, ...SYMPHONY },
  {
    name: "Roadrunner",
    match: /roadrunner/i,
    lat: 42.3555,
    lon: -71.1405,
    crushMin: 25,
    main: S.bostonLanding,
    alternatives: [S.packards, S.babcock],
  },
];

// Venue coordinates from the listings are approximate; this close counts as the same place.
const SAME_PLACE_KM = 0.15;
// How far ahead the advice appears: tonight's game shows up in the afternoon. Only
// today's shows (Boston date), so tomorrow's matinee doesn't appear at midnight.
const LOOKAHEAD_H = 10;
// Typical length when a listing gives no end time.
const TYPICAL_HOURS: Record<string, number> = { sports: 2.75, music: 3, theater: 2.5, comedy: 2 };
const DEFAULT_HOURS = 2.5;
const MAX_EXITS = 3;
// Kinds of events that let a crowd out at once; a stadium tour or a museum day doesn't.
const CROWD_CATEGORIES = new Set(["sports", "music", "comedy", "theater", "festival", "nightlife"]);

export interface ExitAlternative extends Station {
  walkMin: number;
}

export interface ExitPlan {
  eventId: string;
  eventName: string;
  venue: string;
  venuePoint: Point;
  start: string;
  endsAt: string;
  /** True when the end time is a guess from the kind of event. */
  estimated: boolean;
  /** When the main station should be back to normal. */
  clearsAt: string;
  main: ExitAlternative;
  alternatives: ExitAlternative[];
  /** The area around the main station is already surging right now. */
  busyNow: boolean;
}

/**
 * The big venue an event is at, by name. Only a listing with no venue name is matched by
 * position: halls next door to an arena (NEC, the Huntington) aren't the arena.
 */
export function venueFor(e: Pick<PulseEvent, "venue" | "name" | "lat" | "lon">): Venue | null {
  const byName = VENUES.find((v) => (e.venue && v.match.test(e.venue)) || v.match.test(e.name));
  if (byName || e.venue || e.lat == null || e.lon == null) return byName ?? null;
  return VENUES.find((v) => distanceKm(v, { lat: e.lat!, lon: e.lon! }) < SAME_PLACE_KM) ?? null;
}

// A listed end further out than this is a run's last date, not when tonight's show lets out.
const MAX_LISTED_HOURS = 6;

/** When it lets out: the listed end, or a typical length for its kind. */
export function estimateEnd(e: Pick<PulseEvent, "start" | "end" | "category">): { endsAt: Date; estimated: boolean } {
  const start = Date.parse(e.start);
  const end = e.end ? Date.parse(e.end) : NaN;
  if (end > start && end - start <= MAX_LISTED_HOURS * 3600_000) return { endsAt: new Date(end), estimated: false };
  const hours = TYPICAL_HOURS[e.category ?? ""] ?? DEFAULT_HOURS;
  return { endsAt: new Date(start + hours * 3600_000), estimated: true };
}

const withWalk = (from: Point, s: Station): ExitAlternative => ({ ...s, walkMin: walkMinutes(from, s) });

/** Games and shows at big venues that start within the next ~10 hours or haven't cleared out yet. */
export function findExits(events: PulseEvent[], now: Date, surges: Surge[] = []): ExitPlan[] {
  const byVenue = new Map<string, ExitPlan>();
  for (const e of events) {
    if (e.allDay || (e.category && !CROWD_CATEGORIES.has(e.category))) continue;
    const venue = venueFor(e);
    if (!venue) continue;
    const { endsAt, estimated } = estimateEnd(e);
    const clearsAt = new Date(endsAt.getTime() + venue.crushMin * 60_000);
    const start = new Date(e.start);
    if (clearsAt <= now || start.getTime() > now.getTime() + LOOKAHEAD_H * 3600_000) continue;
    if (start > now && localDate(start) !== localDate(now)) continue;
    const plan: ExitPlan = {
      eventId: e.id,
      eventName: e.name,
      venue: venue.name,
      venuePoint: { lat: venue.lat, lon: venue.lon },
      start: e.start,
      endsAt: endsAt.toISOString(),
      estimated,
      clearsAt: clearsAt.toISOString(),
      main: withWalk(venue, venue.main),
      alternatives: venue.alternatives.map((s) => withWalk(venue, s)),
      busyNow: surges.some((s) => s.kind !== "exodus" && distanceKm(s, venue.main) < 0.5),
    };
    // One plan per venue: the show that lets out first. Listings often carry the same
    // game twice under different names.
    const seen = byVenue.get(venue.name);
    if (!seen || plan.endsAt < seen.endsAt) byVenue.set(venue.name, plan);
  }
  return [...byVenue.values()].sort((a, b) => a.endsAt.localeCompare(b.endsAt)).slice(0, MAX_EXITS);
}

/** Departures leaving a station around when the crowd does. */
export interface ExitDepartures {
  station: string;
  walkMin: number;
  routes: { name: string; color: string; headsign: string; times: string[] }[];
}

export interface ExitDetail {
  from: string;
  until: string;
  stations: ExitDepartures[];
  bikes: { name: string; bikes: number; docks: number; walkMin: number }[];
}

/** The MBTA's service day runs past midnight: 12:30 AM is "24:30" on the previous date. */
export function serviceTime(at: Date): { date: string; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  let hour = Number(parts.find((p) => p.type === "hour")!.value);
  const minute = parts.find((p) => p.type === "minute")!.value;
  let date = localDate(at);
  if (hour < 3) {
    hour += 24;
    date = localDate(new Date(at.getTime() - 3 * 3600_000));
  }
  return { date, hhmm: `${String(hour).padStart(2, "0")}:${minute}` };
}

/** Groups scheduled departures by station, then by route and direction, earliest first. */
export function groupDepartures(doc: Doc, stations: ExitAlternative[], perRoute = 3): ExitDepartures[] {
  const included = new Map((doc.included ?? []).map((r) => [`${r.type}:${r.id}`, r]));
  const parentOf = (stopId: string) =>
    included.get(`stop:${stopId}`)?.relationships?.parent_station?.data?.id ?? stopId;
  const byStation = new Map<string, Map<string, { name: string; color: string; headsign: string; times: string[] }>>();
  const rows = [...doc.data].sort((a, b) =>
    String(a.attributes.departure_time ?? "").localeCompare(String(b.attributes.departure_time ?? "")),
  );
  for (const s of rows) {
    const time = s.attributes.departure_time as string | null;
    const stopId = s.relationships?.stop?.data?.id;
    const routeId = s.relationships?.route?.data?.id;
    if (!time || !stopId || !routeId) continue;
    const trip = included.get(`trip:${s.relationships?.trip?.data?.id}`);
    const route = included.get(`route:${routeId}`) as Resource | undefined;
    const headsign = (trip?.attributes as { headsign?: string } | undefined)?.headsign ?? "";
    const station = parentOf(stopId);
    const routes = byStation.get(station) ?? new Map();
    byStation.set(station, routes);
    const key = `${routeId}|${headsign}`;
    const entry = routes.get(key) ?? {
      name: routeName(route, routeId),
      color: (route?.attributes as { color?: string } | undefined)?.color ?? "7C878E",
      headsign,
      times: [],
    };
    routes.set(key, entry);
    if (entry.times.length < perRoute) entry.times.push(new Date(time).toISOString());
  }
  return stations.map((st) => ({
    station: st.name,
    walkMin: st.walkMin,
    routes: [...(byStation.get(st.id)?.values() ?? [])],
  }));
}

/** Live detail for one exit: scheduled departures from each station as the crowd leaves, and bikes nearby. */
export async function exitDetail(plan: ExitPlan, now = new Date()): Promise<ExitDetail> {
  const from = new Date(Math.max(now.getTime(), Date.parse(plan.endsAt) - 10 * 60_000));
  const until = new Date(Math.max(from.getTime() + 30 * 60_000, Date.parse(plan.clearsAt) + 20 * 60_000));
  const a = serviceTime(from);
  let b = serviceTime(until);
  // A window that crosses 3 AM would span two service days; stop it at the first one's end.
  if (b.date !== a.date) b = { date: a.date, hhmm: "27:00" };
  const stations = [plan.main, ...plan.alternatives];

  const [schedules, bikes] = await Promise.all([
    mbtaGet(
      `/schedules?filter[stop]=${stations.map((s) => s.id).join(",")}&filter[date]=${a.date}` +
        `&filter[min_time]=${a.hhmm}&filter[max_time]=${b.hhmm}&include=route,trip,stop` +
        `&fields[schedule]=departure_time&fields[trip]=headsign&fields[route]=type,short_name,long_name,color&fields[stop]=name`,
    ) as Promise<Doc>,
    fetchStations().catch(() => []),
  ]);

  return {
    from: from.toISOString(),
    until: until.toISOString(),
    stations: groupDepartures(schedules, stations),
    bikes: bikes
      .filter((s) => s.bikes > 0 && distanceKm(plan.venuePoint, s) < 0.6)
      .sort((x, y) => distanceKm(plan.venuePoint, x) - distanceKm(plan.venuePoint, y))
      .slice(0, 3)
      .map((s) => ({ name: s.name, bikes: s.bikes, docks: s.docks, walkMin: walkMinutes(plan.venuePoint, s) })),
  };
}
