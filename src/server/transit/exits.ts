import "server-only";
import { cityServer } from "@/cities/server";
import type { PulseEvent } from "@/server/events/store";
import { fetchStations } from "@/server/feeds/bikeshare";
import type { Surge } from "@/server/pulse/score";
import type { Point, RouteDepartures, Station, Venue } from "@/server/transit/types";
import { distanceKm, localDate, walkMinutes } from "@/shared/geo";

/**
 * Getting out of a big game or show: when it should end, how long the nearest station stays
 * jammed, and the quieter way home (another station a short walk away, or a shared bike).
 * The venues and stations are each city's own (src/cities/<id>/venues.ts).
 */

// Venue coordinates from the listings are approximate; this close counts as the same place.
const SAME_PLACE_KM = 0.15;
// How far ahead the advice appears: tonight's game shows up in the afternoon. Shows on
// another date only appear when they're close (a late show just after midnight), so
// tomorrow morning's events don't appear late tonight.
const LOOKAHEAD_H = 10;
const NEXT_DAY_H = 3;
// Typical length when a listing gives no end time.
const TYPICAL_HOURS: Record<string, number> = { sports: 2.75, music: 3, theater: 2.5, comedy: 2 };
const DEFAULT_HOURS = 2.5;
const MAX_EXITS = 3;
// Kinds of events that let a crowd out at once; a stadium tour or a museum day doesn't.
export const CROWD_CATEGORIES = new Set(["sports", "music", "comedy", "theater", "festival", "nightlife"]);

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
export function venueFor(
  e: Pick<PulseEvent, "venue" | "name" | "lat" | "lon">,
  venues: Venue[] = cityServer().venues,
): Venue | null {
  const byName = venues.find((v) => (e.venue && v.match.test(e.venue)) || v.match.test(e.name));
  if (byName || e.venue || e.lat == null || e.lon == null) return byName ?? null;
  return venues.find((v) => distanceKm(v, { lat: e.lat!, lon: e.lon! }) < SAME_PLACE_KM) ?? null;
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
export function findExits(
  events: PulseEvent[],
  now: Date,
  surges: Surge[] = [],
  venues: Venue[] = cityServer().venues,
): ExitPlan[] {
  const byVenue = new Map<string, ExitPlan>();
  for (const e of events) {
    if (e.allDay || (e.category && !CROWD_CATEGORIES.has(e.category))) continue;
    const venue = venueFor(e, venues);
    if (!venue) continue;
    const { endsAt, estimated } = estimateEnd(e);
    const clearsAt = new Date(endsAt.getTime() + venue.crushMin * 60_000);
    const start = new Date(e.start);
    if (clearsAt <= now || start.getTime() > now.getTime() + LOOKAHEAD_H * 3600_000) continue;
    if (start > now && localDate(start) !== localDate(now) && start.getTime() - now.getTime() > NEXT_DAY_H * 3600_000) continue;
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
  routes: RouteDepartures[];
}

export interface ExitDetail {
  from: string;
  until: string;
  /** Null when the agency only publishes live times and it's too early for them. */
  stations: ExitDepartures[] | null;
  bikes: { name: string; bikes: number; docks: number; walkMin: number }[];
}

/** Live detail for one exit: scheduled departures from each station as the crowd leaves, and bikes nearby. */
export async function exitDetail(plan: ExitPlan, now = new Date()): Promise<ExitDetail> {
  const from = new Date(Math.max(now.getTime(), Date.parse(plan.endsAt) - 10 * 60_000));
  const until = new Date(Math.max(from.getTime() + 30 * 60_000, Date.parse(plan.clearsAt) + 20 * 60_000));
  const stations = [plan.main, ...plan.alternatives];
  const [byStation, bikes] = await Promise.all([
    cityServer().transit.departures(stations, from, until),
    fetchStations().catch(() => []),
  ]);

  return {
    from: from.toISOString(),
    until: until.toISOString(),
    stations: byStation && stations.map((st) => ({ station: st.name, walkMin: st.walkMin, routes: byStation.get(st.id) ?? [] })),
    bikes: bikes
      .filter((s) => s.bikes > 0 && distanceKm(plan.venuePoint, s) < 0.6)
      .sort((x, y) => distanceKm(plan.venuePoint, x) - distanceKm(plan.venuePoint, y))
      .slice(0, 3)
      .map((s) => ({ name: s.name, bikes: s.bikes, docks: s.docks, walkMin: walkMinutes(plan.venuePoint, s) })),
  };
}
