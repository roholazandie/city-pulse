import type { Db } from "../db";
import { USER_AGENT } from "./sources";

// Nominatim's usage policy: at most 1 request/second, and cache results.
const SPACING_MS = 1100;
const VIEWBOX = "-71.35,42.52,-70.85,42.20";

export function venueKey(venue: string | null, address: string | null): string | null {
  const v = (address || venue || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  return v || null;
}

async function nominatim(q: string): Promise<{ lat: number; lon: number } | null> {
  const params = new URLSearchParams({ q, format: "jsonv2", limit: "1", countrycodes: "us", viewbox: VIEWBOX, bounded: "1" });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { "user-agent": USER_AGENT },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const [hit] = await res.json();
  return hit ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
}

/** Fills lat/lon for events, geocoding at most `limit` new venues per run. */
export async function geocodeEvents(db: Db, limit: number): Promise<number> {
  const rows = await db.query<{ id: string; venue: string | null; address: string | null; neighborhood: string | null }>(
    `select id, venue, address, neighborhood from events
     where lat is null and merged_into is null and start_at > now() - interval '1 day'`,
  );
  const cached = new Map(
    (await db.query<{ key: string; lat: number | null; lon: number | null; found: boolean }>("select * from venues")).map((v) => [
      v.key,
      v,
    ]),
  );
  let looked = 0;
  for (const r of rows) {
    const key = venueKey(r.venue, r.address);
    if (!key) continue;
    let hit = cached.get(key);
    if (!hit) {
      if (looked >= limit) continue;
      if (looked++) await new Promise((ok) => setTimeout(ok, SPACING_MS));
      const q = r.address ? `${r.address}, MA` : `${r.venue}, ${r.neighborhood ?? "Boston"}, MA`;
      const p = await nominatim(q).catch(() => null);
      hit = { key, lat: p?.lat ?? null, lon: p?.lon ?? null, found: !!p };
      cached.set(key, hit);
      await db.query(
        `insert into venues (key, lat, lon, found, geocoded_at) values ($1,$2,$3,$4,now())
         on conflict (key) do update set lat = $2, lon = $3, found = $4, geocoded_at = now()`,
        [key, hit.lat, hit.lon, hit.found],
      );
    }
    if (hit.found) await db.query("update events set lat = $2, lon = $3 where id = $1", [r.id, hit.lat, hit.lon]);
  }
  return looked;
}
