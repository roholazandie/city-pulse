import "server-only";
import { currentCity } from "@/cities";
import type { Db } from "@/server/db/client";
import { env } from "@/server/env";
import { locate } from "@/server/ingest/geocode";
import { discoverPlaces, ratePlaces, type Usage } from "@/server/ingest/llm";
import { fetchOsmPlaces } from "@/server/places/osm";
import { MIN_INTEREST, samePlace, saveFound, type FoundPlace } from "@/server/places/store";
import { clockTime, dayIndex, instagramHandle, isPlaceKind, uniqueSessions, type Session } from "@/shared/places";

/**
 * The weekly refresh of a city's places: OpenStreetMap's list, the model screening places it
 * hasn't seen, then a few themed web searches for the small spots no map lists (a weekly
 * figure-drawing night in a Somerville loft). Themes rotate, a few per week.
 */

export const THEMES = [
  "drop-in figure drawing, sketch nights and open art studios",
  "paint-your-own pottery, craft studios and DIY workshops you can walk into",
  "makerspaces, community woodshops, print shops and hands-on classes open to the public",
  "board game cafés, puzzle and escape rooms, arcades and weekly game nights",
  "climbing gyms, dance socials and unusual ways to move (aerial, circus, fencing, swing dancing)",
  "open mics, music jams, choirs and sing-alongs that happen every week",
  "run clubs, sketch crawls, language exchanges and other free weekly meetups",
  "hidden gems: odd small museums, curious collections and spots locals love",
  "secret gardens, quiet green corners and unusual outdoor places",
];
const THEMES_PER_RUN = 3;
// Places the web search found were looked for specifically, so they start out well rated.
const FOUND_INTEREST = 7;
const RATE_BATCH = 80;
const RATE_TIMEOUT_MS = 60_000;
const OSM_REFRESH_DAYS = 6;
// A theme: the search (capped), then placing its finds on the map (capped), then saving.
const SEARCH_TIMEOUT_MS = 75_000;
const GEOCODE_PER_THEME_MS = 20_000;
const THEME_WORST_MS = SEARCH_TIMEOUT_MS + GEOCODE_PER_THEME_MS + 10_000;

export interface DiscoverSummary {
  osm: number;
  rated: number;
  kept: number;
  themes: string[];
  found: number;
  added: number;
  usage: Usage;
  errors: string[];
}

// The route allows 300 s; this leaves room to answer.
export async function refreshPlaces(db: Db, { budgetMs = 275_000, search = true } = {}): Promise<DiscoverSummary> {
  const deadline = Date.now() + budgetMs;
  const usage: Usage = { calls: 0, input: 0, output: 0, searches: 0 };
  const summary: DiscoverSummary = { osm: 0, rated: 0, kept: 0, themes: [], found: 0, added: 0, usage, errors: [] };
  if (!currentCity().placesCatalog) return summary;

  try {
    summary.osm = await refreshOsm(db);
  } catch (err) {
    summary.errors.push(`osm: ${err instanceof Error ? err.message : err}`);
  }
  if (!env.anthropicKey()) {
    summary.errors.push("ANTHROPIC_API_KEY is not set");
    return summary;
  }
  try {
    // Screening gets the time a theme doesn't need; each call is capped by the client timeout.
    Object.assign(summary, await rateNew(db, usage, deadline - (search ? THEME_WORST_MS : 0) - RATE_TIMEOUT_MS));
  } catch (err) {
    summary.errors.push(`rate: ${err instanceof Error ? err.message : err}`);
  }
  for (const theme of search ? await nextThemes(db) : []) {
    // Only start a theme that can finish, at its slowest, inside the budget.
    if (Date.now() + THEME_WORST_MS > deadline) break;
    try {
      const found = parseFound(await discoverPlaces(theme, await knownNames(db), usage, SEARCH_TIMEOUT_MS));
      const geocodeUntil = Date.now() + GEOCODE_PER_THEME_MS;
      for (const f of found) await place(f, geocodeUntil);
      const added = await saveFound(db, found, FOUND_INTEREST);
      await db.query(
        `insert into place_searches (theme, searched_at, found) values ($1, now(), $2)
         on conflict (theme) do update set searched_at = now(), found = $2`,
        [theme, found.length],
      );
      summary.themes.push(theme);
      summary.found += found.length;
      summary.added += added;
    } catch (err) {
      summary.errors.push(`search "${theme}": ${err instanceof Error ? err.message : err}`);
    }
  }
  return summary;
}

/** Re-reads OpenStreetMap about once a week; new places wait for the model's screening. */
async function refreshOsm(db: Db): Promise<number> {
  const [last] = await db.query<{ at: Date | null }>("select max(last_seen) as at from places where source = 'osm'");
  if (last?.at && Date.now() - new Date(last.at).getTime() < OSM_REFRESH_DAYS * 86400_000) return 0;
  // OpenStreetMap sometimes maps one place twice (a node and its building).
  const places = (await fetchOsmPlaces()).filter((p, i, all) => !all.slice(0, i).some((q) => samePlace(p, q)));
  for (const p of places) {
    await db.query(
      `insert into places (id, name, kind, lat, lon, address, url, instagram, source, tags)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'osm',$9::text::jsonb)
       on conflict (id) do update set name = $2, lat = $4, lon = $5, address = coalesce(places.address, $6),
         url = coalesce(places.url, $7), instagram = coalesce(places.instagram, $8), tags = $9::text::jsonb, last_seen = now()`,
      [p.id, p.name, p.kind, p.lat, p.lon, p.address, p.url, p.instagram, JSON.stringify(p.tags)],
    );
  }
  return places.length;
}

/** Has the model screen places it hasn't seen yet, in batches, until time runs short. */
async function rateNew(db: Db, usage: Usage, until: number): Promise<{ rated: number; kept: number }> {
  let rated = 0;
  let kept = 0;
  while (Date.now() < until) {
    // Hand-added places are the owner's picks: never screened out.
    const batch = await db.query<{ id: string; name: string; tags: Record<string, string> | null; url: string | null; blurb: string | null; schedule: string | null }>(
      `select id, name, tags, url, blurb, schedule from places
       where (interest is null or rescreen) and (not hidden or rescreen) and not closed and source <> 'hand'
       order by first_seen limit ${RATE_BATCH}`,
    );
    if (!batch.length) break;
    const lines = batch.map((p, i) => {
      const tags = Object.entries(p.tags ?? {})
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
      return `${i} | ${p.name} | ${tags} | ${p.url ?? ""} | ${[p.blurb, p.schedule].filter(Boolean).join(" · ")}`;
    });
    const verdicts = new Map((await ratePlaces(lines, usage, RATE_TIMEOUT_MS)).map((v) => [v.id, v]));
    for (const [i, p] of batch.entries()) {
      const v = verdicts.get(i);
      // Unanswered places are hidden rather than asked about forever.
      const keep = !!v?.keep;
      const interest = v ? Math.max(1, Math.min(10, Math.round(v.interest))) : 0;
      await db.query(
        `update places set interest = $2, hidden = $3, kind = coalesce($4, kind), blurb = coalesce($5, blurb),
           neighborhood = coalesce($6, neighborhood), rescreen = false where id = $1`,
        [p.id, interest, !keep, v?.kind ?? null, v?.blurb ?? null, v?.neighborhood ?? null],
      );
      rated++;
      if (keep && interest >= MIN_INTEREST) kept++;
    }
  }
  return { rated, kept };
}

/** The themes searched longest ago (never-searched first). */
async function nextThemes(db: Db): Promise<string[]> {
  const rows = await db.query<{ theme: string; searched_at: Date }>("select theme, searched_at from place_searches");
  const last = new Map(rows.map((r) => [r.theme, new Date(r.searched_at).getTime()]));
  return [...THEMES].sort((a, b) => (last.get(a) ?? 0) - (last.get(b) ?? 0)).slice(0, THEMES_PER_RUN);
}

/** Names already found on the web or rated highly, so searches go looking for others. */
async function knownNames(db: Db): Promise<string[]> {
  const rows = await db.query<{ name: string }>(
    `select name from places where not hidden and (source = 'web' or interest >= 7) order by interest desc nulls last limit 80`,
  );
  return rows.map((r) => r.name);
}

async function place(f: FoundPlace, until: number) {
  if (Date.now() > until) return;
  const p = await locate(f.address, f.name, until).catch(() => null);
  if (p) {
    f.lat = p.lat;
    f.lon = p.lon;
  }
}

/** The JSON block at the end of the model's answer, cleaned up; anything malformed is dropped. */
export function parseFound(text: string): FoundPlace[] {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const raw = blocks.at(-1) ?? text.slice(text.indexOf("["), text.lastIndexOf("]") + 1);
  let items: unknown;
  try {
    items = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() && !/^(null|none|n\/a)$/i.test(v.trim()) ? v.trim().slice(0, max) : null);
  const out: FoundPlace[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = str(o.name, 100);
    if (!name) continue;
    const url = str(o.url, 300);
    const address = str(o.address, 160);
    // An Instagram link in the url field is the account, not a website.
    const instagram = instagramHandle(str(o.instagram, 120)) ?? (url && /instagram\.com/i.test(url) ? instagramHandle(url) : null);
    const site = url && /^https?:\/\/\S+$/i.test(url) && !/instagram\.com/i.test(url) ? url : null;
    // Without a website, an Instagram account or an address there's nothing to check it against, or to find it by.
    if (!site && !address && !instagram) continue;
    const sessions: Session[] = (Array.isArray(o.sessions) ? o.sessions : []).flatMap((s) => {
      if (!s || typeof s !== "object") return [];
      const r = s as Record<string, unknown>;
      const day = typeof r.day === "string" ? dayIndex(r.day) : typeof r.day === "number" && r.day >= 0 && r.day < 7 ? r.day : null;
      const start = clockTime(typeof r.start === "string" ? r.start : null);
      if (day == null || !start) return [];
      return [{ day, start, end: clockTime(typeof r.end === "string" ? r.end : null) }];
    });
    out.push({
      name,
      kind: isPlaceKind(o.kind) ? o.kind : "curious",
      blurb: str(o.blurb, 140),
      address,
      neighborhood: str(o.neighborhood, 60),
      url: site,
      instagram,
      schedule: str(o.schedule, 140),
      sessions: uniqueSessions(sessions),
      lat: null,
      lon: null,
    });
  }
  return out;
}
