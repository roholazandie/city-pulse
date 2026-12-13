import "server-only";
import { departuresFrom, rideOptions, type Network, type Trip } from "@/server/transit/plan";
import type { Point, TransitProvider } from "@/server/transit/types";
import { localDate, walkMinutes } from "@/shared/geo";
import { tz } from "@/shared/time";

/**
 * Transit from a published timetable only (no live data): for cities whose agency offers a
 * GTFS schedule but no realtime feeds. A build script squeezes the GTFS into a `Timetable`
 * (see scripts/milan-metro.ts); trips are then expanded for the hours asked about.
 */

export interface Timetable {
  validUntil: string | null;
  stations: { id: string; name: string; lat: number; lon: number; lines: string[] }[];
  /** A stop sequence with seconds from the trip's start at each stop. */
  patterns: { route: string; headsign: string; stops: number[]; offsets: number[] }[];
  /** Dates each service runs, as YYYYMMDD numbers. */
  services: number[][];
  /** [pattern, service, start seconds after the service day's midnight (may pass 24h)]. */
  trips: [number, number, number][];
}

export type RouteStyle = (routeId: string) => { name: string; color: string; textColor?: string };

/** Milliseconds at midnight of a local date (YYYY-MM-DD) in the city's time zone. */
export function zonedMidnight(date: string, timeZone = tz()): number {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return guess - (shown - guess);
}

/** Every trip with a stop between `from` and `until` (ms), across the service days involved. */
export function tripsBetween(tt: Timetable, from: number, until: number, timeZone = tz()): Trip[] {
  const out: Trip[] = [];
  const runs = tt.services.map((dates) => new Set(dates));
  // A trip after midnight belongs to the previous service day, so look one day back.
  const days = new Set<string>();
  for (let t = from - 24 * 3600_000; t <= until; t += 12 * 3600_000) days.add(localDate(new Date(t)));
  days.add(localDate(new Date(until)));
  for (const day of days) {
    const ymd = Number(day.replaceAll("-", ""));
    const midnight = zonedMidnight(day, timeZone);
    tt.trips.forEach(([p, svc, start], i) => {
      if (!runs[svc]?.has(ymd)) return;
      const pattern = tt.patterns[p];
      const begin = midnight + start * 1000;
      const end = begin + pattern.offsets[pattern.offsets.length - 1] * 1000;
      if (begin > until || end < from) return;
      out.push({
        tripId: `${ymd}:${i}`,
        routeId: pattern.route,
        headsign: pattern.headsign,
        stops: pattern.stops.map((s, k) => ({ stopId: tt.stations[s].id, time: Math.round(begin / 1000) + pattern.offsets[k] })),
      });
    });
  }
  return out;
}

/** The last date the timetable covers, or null when it doesn't say. */
export function lastServiceDate(tt: Timetable): string | null {
  const last = Math.max(0, ...tt.services.map((d) => d[d.length - 1] ?? 0));
  if (!last) return null;
  const s = String(last);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** A TransitProvider backed by a timetable: directions and departures, no vehicles or alerts. */
export function timetableProvider(tt: Timetable, style: RouteStyle): TransitProvider {
  const net: Network = {
    stations: new Map(tt.stations.map((s) => [s.id, s])),
    stationOf: (stopId) => stopId,
    style,
  };
  return {
    fetchVehicles: async () => [],
    fetchAlerts: async () => [],
    async fetchStopCoords(ids) {
      const out = new Map<string, Point>();
      for (const id of ids) {
        const s = net.stations.get(id);
        if (s) out.set(id, { lat: s.lat, lon: s.lon });
      }
      return out;
    },
    async directions(from, to) {
      const now = Date.now();
      const walkMin = walkMinutes(from, to);
      const trips = tripsBetween(tt, now, now + 3 * 3600_000);
      return { walkMin, options: rideOptions(trips, net, from, to, now, walkMin) };
    },
    async departures(stations, from, until) {
      return departuresFrom(tripsBetween(tt, from.getTime(), until.getTime()), net, stations, from.getTime(), until.getTime());
    },
    timetableEnds: () => lastServiceDate(tt),
  };
}
