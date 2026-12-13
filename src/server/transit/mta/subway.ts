import "server-only";
import { decodeTripUpdates, type TripUpdate } from "@/server/transit/gtfs-rt";
import type { Point } from "@/server/transit/types";

/**
 * NYC subway data: station locations (NY State open data) and live trip updates (MTA
 * GTFS-realtime, no key needed). Stop ids in the live feeds are the station's GTFS id plus a
 * direction, e.g. "A28N" at 34 St-Penn Station.
 */

const STATIONS_URL = "https://data.ny.gov/resource/39hk-dx4f.json?$limit=1000";
const FEED_BASE = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2F";
const FEEDS = ["gtfs", "gtfs-ace", "gtfs-bdfm", "gtfs-g", "gtfs-jz", "gtfs-nqrw", "gtfs-l", "gtfs-si"];
const STATIONS_TTL_MS = 24 * 3600_000;
const TRIPS_TTL_MS = 30_000;

export interface SubwayStation extends Point {
  id: string;
  name: string;
  routes: string[];
}

/** Official line colors, and black text where white won't read. */
const COLORS: [string[], string, string?][] = [
  [["1", "2", "3"], "EE352E"],
  [["4", "5", "6", "6X"], "00933C"],
  [["7", "7X"], "B933AD"],
  [["A", "C", "E", "H"], "0039A6"],
  [["B", "D", "F", "FX", "M"], "FF6319"],
  [["G"], "6CBE45"],
  [["J", "Z"], "996633"],
  [["L"], "A7A9AC"],
  [["N", "Q", "R", "W"], "FCCC0A", "000000"],
  [["GS", "FS"], "808183"],
  [["SI", "SIR"], "0039A6"],
];

const NAMES: Record<string, string> = {
  GS: "42 St Shuttle",
  FS: "Franklin Av Shuttle",
  H: "Rockaway Shuttle",
  SI: "Staten Island Railway",
  SIR: "Staten Island Railway",
};

export function routeStyle(routeId: string): { name: string; color: string; textColor?: string } {
  const [, color, textColor] = COLORS.find(([ids]) => ids.includes(routeId)) ?? [[], "808183"];
  return { name: NAMES[routeId] ?? `${routeId.replace(/X$/, "")} train`, color, ...(textColor ? { textColor } : {}) };
}

/** "A28N" → "A28": the station, without the direction. */
export const stationOf = (stopId: string) => stopId.replace(/[NS]$/, "");

let stationsCache: { at: number; byId: Map<string, SubwayStation> } | undefined;

export async function subwayStations(): Promise<Map<string, SubwayStation>> {
  if (stationsCache && Date.now() - stationsCache.at < STATIONS_TTL_MS) return stationsCache.byId;
  const res = await fetch(STATIONS_URL, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`NY subway stations ${res.status}`);
  const rows = (await res.json()) as Record<string, string>[];
  const byId = new Map<string, SubwayStation>();
  for (const r of rows) {
    const lat = Number(r.gtfs_latitude);
    const lon = Number(r.gtfs_longitude);
    if (!r.gtfs_stop_id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    byId.set(r.gtfs_stop_id, { id: r.gtfs_stop_id, name: r.stop_name, lat, lon, routes: (r.daytime_routes ?? "").split(" ").filter(Boolean) });
  }
  stationsCache = { at: Date.now(), byId };
  return byId;
}

let tripsCache: { at: number; trips: TripUpdate[] } | undefined;

/** Every train's upcoming stops, across all lines. A line whose feed is down is skipped. */
export async function liveTrips(): Promise<TripUpdate[]> {
  if (tripsCache && Date.now() - tripsCache.at < TRIPS_TTL_MS) return tripsCache.trips;
  const results = await Promise.allSettled(
    FEEDS.map(async (f) => {
      const res = await fetch(FEED_BASE + f, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`MTA ${f} ${res.status}`);
      return decodeTripUpdates(new Uint8Array(await res.arrayBuffer()));
    }),
  );
  const ok = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  if (!results.some((r) => r.status === "fulfilled")) {
    throw new Error(`MTA subway feeds unavailable: ${(results[0] as PromiseRejectedResult).reason}`);
  }
  tripsCache = { at: Date.now(), trips: ok };
  return ok;
}
