import "server-only";
import { city } from "@/cities";

/** The city's bike share, through the standard GBFS feeds (Bluebikes, Citi Bike, Divvy, …). */
const BASE = city.bikeShare.gbfs;

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  bikes: number;
  docks: number;
}

let info: { at: number; byId: Map<string, { name: string; lat: number; lon: number }> } | undefined;

async function stationInfo() {
  if (info && Date.now() - info.at < 6 * 3600_000) return info.byId;
  const res = await fetch(`${BASE}/station_information.json`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${city.bikeShare.name} info ${res.status}`);
  const json = await res.json();
  const byId = new Map<string, { name: string; lat: number; lon: number }>();
  for (const s of json.data.stations) byId.set(s.station_id, { name: s.name, lat: s.lat, lon: s.lon });
  info = { at: Date.now(), byId };
  return byId;
}

export async function fetchStations(): Promise<Station[]> {
  const [byId, res] = await Promise.all([
    stationInfo(),
    fetch(`${BASE}/station_status.json`, { cache: "no-store", signal: AbortSignal.timeout(15_000) }),
  ]);
  if (!res.ok) throw new Error(`${city.bikeShare.name} status ${res.status}`);
  const json = await res.json();
  const out: Station[] = [];
  for (const s of json.data.stations) {
    const meta = byId.get(s.station_id);
    if (!meta || !s.is_renting || !s.is_returning) continue;
    out.push({ id: s.station_id, ...meta, bikes: s.num_bikes_available, docks: s.num_docks_available });
  }
  return out;
}
