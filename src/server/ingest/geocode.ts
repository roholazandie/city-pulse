import "server-only";
import { currentCity, DEFAULT_CITY } from "@/cities";
import { withCity } from "@/cities/server";
import { getDb, pgArray, type Db } from "@/server/db/client";
import { USER_AGENT } from "@/server/ingest/sources";

// Both services are free and ask for at most ~1 request/second, with results cached.
const SPACING_MS = 1100;
// One slow lookup mustn't eat the rest of a collection's time budget.
const LOOKUP_TIMEOUT_MS = 6_000;
const bbox = () => currentCity().bbox;
/** Bump to retry venues that failed under an older lookup method. */
export const STRATEGY = 2;
/** Venues whose address came from the model get one more try at that address. */
const SUGGESTED = STRATEGY + 1;

type Point = { lat: number; lon: number };

export function venueKey(venue: string | null, address: string | null): string | null {
  const v = (address || venue || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return v || null;
}

/**
 * Waits for this lookup's turn. The services' limit is per app, and every city's jobs (and
 * every server instance) geocode, often at the same moment; so turns are handed out by one
 * row in the main database, each at least SPACING_MS after the last. If that fails, turns are
 * spaced within this instance only.
 */
let lastCall = 0;
let queue: Promise<unknown> = Promise.resolve();
async function polite<T>(fn: () => Promise<T>): Promise<T> {
  const turn = queue.then(async () => {
    const wait = await sharedTurn().catch(() => lastCall + SPACING_MS - Date.now());
    if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
    lastCall = Date.now();
  });
  queue = turn.catch(() => {});
  await turn;
  return fn();
}

/** Milliseconds until this caller's turn, from the shared clock. */
async function sharedTurn(): Promise<number> {
  const db = await withCity(DEFAULT_CITY, () => getDb());
  const [row] = await db.query<{ wait_ms: number }>(
    `insert into geocode_clock (id, next_at) values (1, now()) on conflict (id) do update
       set next_at = greatest(geocode_clock.next_at + make_interval(secs => $1), now())
     returning extract(epoch from (next_at - now())) * 1000 as wait_ms`,
    [SPACING_MS / 1000],
  );
  return Number(row?.wait_ms ?? 0);
}

/** Good at street addresses. */
async function nominatim(q: string): Promise<Point | null> {
  const b = bbox();
  const params = new URLSearchParams({
    q,
    format: "jsonv2",
    limit: "1",
    countrycodes: currentCity().country.toLowerCase(),
    viewbox: `${b.west},${b.north},${b.east},${b.south}`,
    bounded: "1",
  });
  const res = await polite(() =>
    fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "user-agent": USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    }),
  );
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const [hit] = await res.json();
  return hit ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
}

/** Good at fuzzy place names (theaters, clubs, cafes). City-level matches are rejected as too vague. */
async function photon(q: string): Promise<Point | null> {
  const b = bbox();
  const params = new URLSearchParams({
    q,
    lat: String(currentCity().center.lat),
    lon: String(currentCity().center.lon),
    limit: "1",
    bbox: `${b.west},${b.south},${b.east},${b.north}`,
  });
  const res = await polite(() =>
    fetch(`https://photon.komoot.io/api/?${params}`, {
      headers: { "user-agent": USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    }),
  );
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const hit = (await res.json()).features?.[0];
  if (!hit || ["city", "county", "state", "country"].includes(hit.properties?.type)) return null;
  return { lat: hit.geometry.coordinates[1], lon: hit.geometry.coordinates[0] };
}

// Names too vague to place: the city's towns on their own, and online/TBA placeholders.
const generic = () =>
  new RegExp(
    `^(${[...currentCity().towns, "online", "virtual", "tba", "tbd", "various( locations)?", "multiple locations", "see website"].join("|")})$`,
    "i",
  );

/** "Shubert Theatre at the Boch Center" → itself, "Shubert Theatre", "Boch Center"; also dash/comma segments. */
export function nameVariants(venue: string): string[] {
  const out = new Set<string>([venue.trim()]);
  const at = venue.split(/\s+at\s+(?:the\s+)?/i);
  if (at.length === 2) at.forEach((p) => out.add(p.trim()));
  for (const p of venue.split(/\s+[-–|]\s+|,\s*/)) out.add(p.trim());
  // After the full name, longer pieces first: "City Winery Boston" is more specific than "Main Stage".
  const vague = generic();
  const [full, ...parts] = [...out].filter((v) => v.length >= 4 && !vague.test(v));
  return (full ? [full, ...parts.sort((a, b) => b.length - a.length)] : []).slice(0, 4);
}

/** The worst case for one more lookup: waiting for the rate limit, then a full timeout. */
const LOOKUP_WORST_MS = SPACING_MS + LOOKUP_TIMEOUT_MS;

/**
 * Tries each way of finding a venue until one works. Returns null when nothing matched, or
 * undefined when it ran out of time first (so the venue isn't wrongly recorded as unknown).
 */
export async function locate(
  address: string | null,
  venue: string | null,
  deadline: number,
): Promise<Point | null | undefined> {
  const tries: (() => Promise<Point | null>)[] = [];
  if (address)
    tries.push(
      () => nominatim(`${address}, ${currentCity().mapsRegion}`),
      () => photon(address),
    );
  for (const v of venue ? nameVariants(venue) : []) tries.push(() => photon(v));
  for (const attempt of tries) {
    if (Date.now() + LOOKUP_WORST_MS > deadline) return undefined;
    const p = await attempt().catch(() => null);
    if (p) return p;
  }
  return null;
}

interface VenueRow {
  key: string;
  lat: number | null;
  lon: number | null;
  found: boolean;
  attempt: number;
  suggested: string | null;
}

/**
 * Fills lat/lon for upcoming events, looking up new venues until `budgetMs` runs out.
 * Runs on every collection, so a backlog clears within hours.
 */
export async function geocodeEvents(db: Db, budgetMs: number): Promise<{ looked: number; located: number }> {
  const deadline = Date.now() + budgetMs;
  const rows = await db.query<{
    id: string;
    venue: string | null;
    address: string | null;
    neighborhood: string | null;
  }>(
    `select id, venue, address, neighborhood from events
     where lat is null and merged_into is null and start_at > now() - interval '1 day'
     order by pick_rank asc nulls last, start_at`,
  );
  const byKey = new Map<
    string,
    { ids: string[]; venue: string | null; address: string | null; neighborhood: string | null }
  >();
  for (const r of rows) {
    const key = venueKey(r.venue, r.address);
    if (!key) continue;
    const g = byKey.get(key) ?? { ids: [], venue: r.venue, address: r.address, neighborhood: r.neighborhood };
    g.ids.push(r.id);
    byKey.set(key, g);
  }

  const venues = new Map(
    (
      await db.query<VenueRow>(
        "select key, lat, lon, found, attempt, suggested from venues where key = any($1::text[])",
        [pgArray([...byKey.keys()])],
      )
    ).map((v) => [v.key, v]),
  );

  let looked = 0;
  // Once time runs out, stop looking up new venues but keep applying the ones already known.
  let outOfTime = false;
  let located = 0;
  for (const [key, g] of byKey) {
    let v = venues.get(key);
    const retry = !v || (!v.found && (v.attempt < STRATEGY || (v.suggested && v.attempt < SUGGESTED)));
    if (retry && !outOfTime && Date.now() + LOOKUP_WORST_MS < deadline) {
      const useSuggestion = !!v?.suggested && v.attempt >= STRATEGY;
      const p = useSuggestion ? await locate(v!.suggested, null, deadline) : await locate(g.address, g.venue, deadline);
      if (p === undefined) {
        outOfTime = true;
        continue;
      }
      looked++;
      v = {
        key,
        lat: p?.lat ?? null,
        lon: p?.lon ?? null,
        found: !!p,
        attempt: useSuggestion ? SUGGESTED : STRATEGY,
        suggested: v?.suggested ?? null,
      };
      venues.set(key, v);
      await db.query(
        `insert into venues (key, lat, lon, found, attempt, label, geocoded_at) values ($1,$2,$3,$4,$5,$6,now())
         on conflict (key) do update set lat = $2, lon = $3, found = $4, attempt = $5, label = $6, geocoded_at = now()`,
        [key, v.lat, v.lon, v.found, v.attempt, [g.venue ?? g.address, g.neighborhood].filter(Boolean).join(", ")],
      );
    }
    if (v?.found) {
      await db.query("update events set lat = $2, lon = $3 where id = any($1::text[])", [pgArray(g.ids), v.lat, v.lon]);
      located += g.ids.length;
    }
  }
  return { looked, located };
}

/** Venues that no lookup could place yet and haven't been sent to the model for an address. */
export async function venuesNeedingAddress(db: Db, limit: number): Promise<{ key: string; label: string }[]> {
  return db.query<{ key: string; label: string }>(
    `select key, label from venues
     where not found and attempt >= ${STRATEGY} and suggested is null and label is not null
     order by geocoded_at desc limit ${limit}`,
  );
}

/** Records the model's address guess ('' when it had none) so the next collection can look it up. */
export async function saveSuggestion(db: Db, key: string, address: string | null) {
  await db.query("update venues set suggested = $2 where key = $1", [key, address ?? ""]);
}
