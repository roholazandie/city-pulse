import "server-only";
import { env } from "../env";

const BASE = "https://api-v3.mbta.com";

/** A GET against the MBTA v3 API, with the API key when configured. */
export async function mbtaGet(path: string) {
  const headers: Record<string, string> = { accept: "application/vnd.api+json" };
  const key = env.mbtaKey();
  if (key) headers["x-api-key"] = key;
  const res = await fetch(`${BASE}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (res.status === 429) throw new Error("MBTA rate limit reached, try again in a minute");
  if (!res.ok) throw new Error(`MBTA ${path.split("?")[0]} ${res.status}`);
  return res.json();
}

const get = mbtaGet;

const OCCUPANCY_LOAD: Record<string, number> = {
  FEW_SEATS_AVAILABLE: 0.5,
  STANDING_ROOM_ONLY: 1,
  CRUSHED_STANDING_ROOM_ONLY: 2,
  FULL: 2,
};

export interface Vehicle {
  route: string;
  lat: number;
  lon: number;
  /** 0 = empty-ish, 2 = packed. Subway trains report per carriage; we take the max. */
  load: number;
}

export async function fetchVehicles(): Promise<Vehicle[]> {
  const json = await get("/vehicles?fields[vehicle]=latitude,longitude,occupancy_status,carriages");
  const out: Vehicle[] = [];
  for (const v of json.data) {
    const a = v.attributes;
    if (a.latitude == null) continue;
    let load = OCCUPANCY_LOAD[a.occupancy_status] ?? 0;
    for (const c of a.carriages ?? []) load = Math.max(load, OCCUPANCY_LOAD[c.occupancy_status] ?? 0);
    out.push({ route: v.relationships?.route?.data?.id ?? "?", lat: a.latitude, lon: a.longitude, load });
  }
  return out;
}

/** Causes that mean "something is happening here", as opposed to routine service issues. */
export const EVENT_CAUSES = new Set(["SPECIAL_EVENT", "PARADE", "DEMONSTRATION", "POLICE_ACTIVITY", "POLICE_ACTION", "FIRE"]);

export interface Alert {
  id: string;
  cause: string;
  effect: string;
  severity: number;
  header: string;
  /** e.g. "National Jacky Liang Day", pulled from "... due to X." */
  label: string | null;
  stops: string[];
  endsAt: string | null;
  delayMinutes: number;
}

export async function fetchAlerts(): Promise<Alert[]> {
  const json = await get("/alerts?filter[datetime]=NOW");
  return json.data.map((a: { id: string; attributes: Record<string, never> }): Alert => {
    const at = a.attributes;
    const header: string = at.header;
    const now = Date.now();
    const period = (at.active_period as { start: string; end: string | null }[]).find(
      (p) => Date.parse(p.start) <= now && (!p.end || Date.parse(p.end) > now),
    );
    return {
      id: a.id,
      cause: at.cause,
      effect: at.effect,
      severity: at.severity,
      header,
      label: header.match(/due to (?:the )?([^.,]+)/i)?.[1]?.trim() ?? null,
      stops: [...new Set((at.informed_entity as { stop?: string }[]).flatMap((e) => (e.stop ? [e.stop] : [])))],
      endsAt: period?.end ?? null,
      delayMinutes: at.effect === "DELAY" ? Number(header.match(/about (\d+) min/)?.[1] ?? 0) : 0,
    };
  });
}

export async function fetchStopCoords(ids: string[]): Promise<Map<string, { lat: number; lon: number }>> {
  const out = new Map<string, { lat: number; lon: number }>();
  if (!ids.length) return out;
  const json = await get(`/stops?filter[id]=${ids.slice(0, 100).join(",")}&fields[stop]=latitude,longitude`);
  for (const s of json.data) out.set(s.id, { lat: s.attributes.latitude, lon: s.attributes.longitude });
  return out;
}
