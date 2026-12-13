import "server-only";
import { currentCity } from "@/cities";

/** The current city's bike share, through the standard GBFS feeds (Bluebikes, Citi Bike, Divvy, …). */
const base = () => currentCity().bikeShare.gbfs;

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  bikes: number;
  docks: number;
}

// Station names and places change rarely; cached per city.
const infoByCity = new Map<string, { at: number; byId: Map<string, { name: string; lat: number; lon: number }> }>();

async function stationInfo() {
  const info = infoByCity.get(base());
  if (info && Date.now() - info.at < 6 * 3600_000) return info.byId;
  const res = await fetch(`${base()}/station_information.json`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${currentCity().bikeShare.name} info ${res.status}`);
  const json = await res.json();
  const byId = new Map<string, { name: string; lat: number; lon: number }>();
  for (const s of json.data.stations) byId.set(s.station_id, { name: s.name, lat: s.lat, lon: s.lon });
  infoByCity.set(base(), { at: Date.now(), byId });
  return byId;
}

export async function fetchStations(): Promise<Station[]> {
  const [byId, res] = await Promise.all([
    stationInfo(),
    fetch(`${base()}/station_status.json`, { cache: "no-store", signal: AbortSignal.timeout(15_000) }),
  ]);
  if (!res.ok) throw new Error(`${currentCity().bikeShare.name} status ${res.status}`);
  const json = await res.json();
  const out: Station[] = [];
  for (const s of json.data.stations) {
    const meta = byId.get(s.station_id);
    if (!meta || !s.is_renting || !s.is_returning) continue;
    out.push({ id: s.station_id, ...meta, bikes: s.num_bikes_available, docks: s.num_docks_available });
  }
  return out;
}
