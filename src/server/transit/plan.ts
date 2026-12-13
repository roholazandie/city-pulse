import type { TripUpdate } from "@/server/transit/gtfs-rt";
import type { Point, RouteDepartures, Station, TransitOption } from "@/server/transit/types";
import { distanceKm, walkMinutes } from "@/shared/geo";

/**
 * Pure trip planning over a list of trips (live ones from a realtime feed, or scheduled ones
 * from a timetable): no network here, so it's tested directly. Each agency describes its
 * network with a `Network`.
 */

export type Trip = TripUpdate & {
  /** Where it's headed, when the data says; otherwise its last stop's name. */
  headsign?: string;
};

export interface Network {
  stations: Map<string, { id: string; name: string; lat: number; lon: number }>;
  /** The station a stop belongs to, e.g. NYC's "A28N" (a platform) → "A28". */
  stationOf(stopId: string): string;
  /** How a route is shown: "Q train" on yellow with black text. */
  style(routeId: string): { name: string; color: string; textColor?: string };
}

const ORIGIN_KM = 0.65;
const DEST_KM = 0.85;
const LOOKAHEAD_MIN = 45;
const MAX_OPTIONS = 3;

const near = (net: Network, p: Point, km: number) => new Map([...net.stations].filter(([, s]) => distanceKm(p, s) < km));

const headsign = (t: Trip, net: Network) =>
  t.headsign ?? net.stations.get(net.stationOf(t.stops[t.stops.length - 1].stopId))?.name ?? "";

/**
 * Single-seat rides from `from` to `to`: trains you can still walk to in time that later
 * stop near the destination. Best arrival per line, only when riding beats walking.
 */
export function rideOptions(
  trips: Trip[],
  net: Network,
  from: Point,
  to: Point,
  now: number,
  walkMin: number,
): TransitOption[] {
  const origins = near(net, from, ORIGIN_KM);
  const dests = near(net, to, DEST_KM);
  if (!origins.size || !dests.size) return [];
  const best = new Map<string, { option: TransitOption; finish: number }>();
  for (const t of trips) {
    for (let i = 0; i < t.stops.length; i++) {
      const board = origins.get(net.stationOf(t.stops[i].stopId));
      if (!board) continue;
      const departs = t.stops[i].time * 1000;
      const walkTo = walkMinutes(from, board);
      if (departs < now + walkTo * 60_000 || departs > now + LOOKAHEAD_MIN * 60_000) continue;
      for (let j = i + 1; j < t.stops.length; j++) {
        const alight = dests.get(net.stationOf(t.stops[j].stopId));
        if (!alight || origins.has(alight.id)) continue;
        const arrive = t.stops[j].time * 1000;
        const walkFrom = walkMinutes(alight, to);
        const finish = arrive + walkFrom * 60_000;
        const style = net.style(t.routeId);
        const seen = best.get(style.name);
        if (seen && seen.finish <= finish) continue;
        best.set(style.name, {
          finish,
          option: {
            route: t.routeId,
            ...style,
            fromStop: board.name,
            toStop: alight.name,
            walkToStopMin: walkTo,
            leaveAt: new Date(departs - walkTo * 60_000).toISOString(),
            departsAt: new Date(departs).toISOString(),
            rideMin: Math.max(1, Math.round((arrive - departs) / 60_000)),
            walkFromStopMin: walkFrom,
            arriveAt: new Date(finish).toISOString(),
          },
        });
      }
      break; // one boarding per trip: its first reachable stop near you
    }
  }
  const walkFinish = now + walkMin * 60_000;
  return [...best.values()]
    .filter((o) => o.finish < walkFinish)
    .sort((a, b) => a.finish - b.finish)
    .slice(0, MAX_OPTIONS)
    .map((o) => o.option);
}

/**
 * Trains leaving each station between two times, by line and direction, earliest first.
 * A station id may list several GTFS stations ("A28,128": both halves of Penn Station). A
 * train ending its run at the station isn't a departure.
 */
export function departuresFrom(
  trips: Trip[],
  net: Network,
  wanted: Station[],
  from: number,
  until: number,
  perRoute = 3,
): Map<string, RouteDepartures[]> {
  const owner = new Map<string, string>();
  for (const w of wanted) for (const id of w.id.split(",")) owner.set(id.trim(), w.id);
  const byStation = new Map<string, Map<string, RouteDepartures>>();
  for (const t of trips) {
    t.stops.forEach((s, i) => {
      const station = owner.get(net.stationOf(s.stopId));
      const at = s.time * 1000;
      if (!station || i === t.stops.length - 1 || at < from || at > until) return;
      const routes = byStation.get(station) ?? new Map();
      byStation.set(station, routes);
      const style = net.style(t.routeId);
      const to = headsign(t, net);
      const key = `${style.name}|${to}`;
      const entry = routes.get(key) ?? { ...style, headsign: to, times: [] };
      routes.set(key, entry);
      entry.times.push(new Date(at).toISOString());
    });
  }
  return new Map(
    [...byStation].map(([id, routes]) => [
      id,
      [...routes.values()]
        .map((r) => ({ ...r, times: [...new Set(r.times)].sort().slice(0, perRoute) }))
        .sort((a, b) => a.times[0].localeCompare(b.times[0])),
    ]),
  );
}
