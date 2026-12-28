import "server-only";
import { createHash } from "node:crypto";
import { cityServer } from "@/cities/server";
import type { Db } from "@/server/db/client";
import { BY_OWNER } from "@/server/events/owners";
import { titleTokens } from "@/server/ingest/match";
import { distanceKm } from "@/shared/geo";
import { isPlaceKind, uniqueSessions, type LeftOutPlace, type LeftOutReason, type Place, type PlaceKind, type Session } from "@/shared/places";

// Below this the model thought a place ordinary or already well known; it stays out of the list.
export const MIN_INTEREST = 4;
const NEW_DAYS = 7;
// The catalog's first fill isn't "new": only places found after its first few days are.
const FIRST_FILL_DAYS = 3;

interface Row {
  id: string;
  name: string;
  kind: string | null;
  blurb: string | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  neighborhood: string | null;
  url: string | null;
  instagram: string | null;
  schedule: string | null;
  sessions: Session[];
  interest: number | null;
  confirmed: boolean;
  first_seen: Date;
}

const toPlace = (r: Row, now: Date, newSince: number): Place => ({
  id: r.id,
  name: r.name,
  kind: isPlaceKind(r.kind) ? r.kind : "curious",
  blurb: r.blurb,
  lat: r.lat,
  lon: r.lon,
  address: r.address,
  neighborhood: r.neighborhood,
  url: r.url,
  instagram: r.instagram,
  schedule: r.schedule,
  // Cleaned on the way out too, so rows saved before a fix (and ones a check can't reach) show right.
  sessions: uniqueSessions(r.sessions ?? []),
  confirmed: r.confirmed,
  isNew: new Date(r.first_seen).getTime() > newSince,
});

/**
 * The catalog for one device, best first: the model's interest, nudged toward the kinds
 * this person liked and away from the ones they turned down, with recent finds first among
 * equals. Places the person said aren't for them are left out.
 */
export async function listPlaces(db: Db, device: string | null, now = new Date()): Promise<Place[]> {
  const [rows, votes] = await Promise.all([
    db.query<Row>(
      `select id, name, kind, blurb, lat, lon, address, neighborhood, url, instagram, schedule, sessions, interest, confirmed, first_seen
       from places where not hidden and interest >= ${MIN_INTEREST}`,
    ),
    db.query<{ device: string; place_id: string; vote: number; kind: string | null; owner: boolean }>(
      `select device, place_id, vote, kind, ${BY_OWNER} as owner from place_feedback`,
    ),
  ]);
  // Kind preferences pool across the owner's devices (one person's app), plus this device's
  // own; a "not for me" hides it on that device.
  const kindScore = new Map<string, number>();
  for (const v of votes)
    if (v.kind && (v.owner || v.device === device)) kindScore.set(v.kind, (kindScore.get(v.kind) ?? 0) + v.vote);
  const dropped = new Set(votes.filter((v) => v.device === device && v.vote < 0).map((v) => v.place_id));
  const firstSeen = Math.min(...rows.map((r) => new Date(r.first_seen).getTime()));
  const newSince = Math.max(now.getTime() - NEW_DAYS * 86400_000, firstSeen + FIRST_FILL_DAYS * 86400_000);
  const score = (r: Row) =>
    (r.interest ?? 0) +
    Math.max(-2, Math.min(2, (kindScore.get(r.kind ?? "") ?? 0) * 0.5)) +
    (r.sessions?.length ? 0.5 : 0) +
    (new Date(r.first_seen).getTime() > newSince ? 0.5 : 0);
  return rows
    .filter((r) => !dropped.has(r.id))
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
    .map((r) => toPlace(r, now, newSince));
}

/** Places with a regular session on that weekday (0 = Sunday), earliest first. */
export async function regularsOn(db: Db, day: number, device: string | null, now = new Date()) {
  const places = await listPlaces(db, device, now);
  return places
    .flatMap((p) => p.sessions.filter((s) => s.day === day).map((s) => ({ place: p, session: s })))
    .sort((a, b) => a.session.start.localeCompare(b.session.start));
}

export async function placeVotes(db: Db, device: string): Promise<Record<string, 1 | -1>> {
  const rows = await db.query<{ place_id: string; vote: 1 | -1 }>("select place_id, vote from place_feedback where device = $1", [device]);
  return Object.fromEntries(rows.map((r) => [r.place_id, r.vote]));
}

/** Records a vote (or clears it with 0), keeping the place's kind for ranking. */
export async function votePlace(db: Db, device: string, placeId: string, value: 1 | -1 | 0) {
  if (value === 0) {
    await db.query("delete from place_feedback where device = $1 and place_id = $2", [device, placeId]);
    return;
  }
  await db.query(
    `insert into place_feedback (device, place_id, vote, name, kind)
     select $1, id, $3, name, kind from places where id = $2
     on conflict (device, place_id) do update set vote = $3, created_at = now()`,
    [device, placeId, value],
  );
}

export interface FoundPlace {
  name: string;
  kind: PlaceKind;
  blurb: string | null;
  address: string | null;
  neighborhood: string | null;
  url: string | null;
  instagram: string | null;
  schedule: string | null;
  sessions: Session[];
  lat: number | null;
  lon: number | null;
}

/** "https://www.Foo.com/bar/" → "foo.com/bar". */
export function urlKey(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The same place:
 * - the same Instagram account; or the same website page with at least half the name in
 *   common (two museums on harvard.edu, or anything on a city's events page, aren't one place);
 * - or most of the name in common within a few hundred meters; without locations to
 *   compare, only the very same name ("Saturday Sketch Club" isn't "Sketch Club").
 * With `sameSite: false` the account and website don't count: one venue can host several
 * regular sessions (a Monday open mic and a Wednesday poetry slam).
 */
export function samePlace(
  a: { name: string; url: string | null; lat: number | null; lon: number | null; instagram?: string | null },
  b: { name: string; url: string | null; lat: number | null; lon: number | null; instagram?: string | null },
  sameSite = true,
): boolean {
  if (sameSite && a.instagram && a.instagram === b.instagram) return true;
  const ta = titleTokens(a.name);
  const tb = titleTokens(b.name);
  if (!ta.size || !tb.size) return false;
  const shared = [...ta].filter((t) => tb.has(t)).length / Math.min(ta.size, tb.size);
  const ua = urlKey(a.url);
  if (sameSite && ua && ua === urlKey(b.url) && shared >= 0.5) return true;
  if (shared < 0.8) return false;
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null)
    return ta.size === tb.size && [...ta].every((t) => tb.has(t));
  return distanceKm({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }) < 0.3;
}

export function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

// Hand-added places are ones the owner picked: rated like the best finds.
const HAND_ADDED_INTEREST = 8;

/** Saves the city's hand-added places (src/cities/<city>/places.ts). */
export async function saveHandAdded(db: Db): Promise<number> {
  const places = cityServer().places ?? [];
  return places.length ? saveFound(db, places, HAND_ADDED_INTEREST, "hand") : 0;
}

/**
 * Adds places found on the web. One that's already in the catalog (from OpenStreetMap or an
 * earlier search) gets the web's details (schedule, sessions, a better line) instead of a
 * duplicate. Returns how many were new.
 */
export async function saveFound(db: Db, found: FoundPlace[], interest: number, source: "web" | "hand" = "web"): Promise<number> {
  const existing = await db.query<{
    id: string;
    name: string;
    url: string | null;
    instagram: string | null;
    lat: number | null;
    lon: number | null;
    source: string;
  }>("select id, name, url, instagram, lat, lon, source from places");
  let added = 0;
  for (const f of found) {
    // A web find takes over a map entry with its website, but two web finds need matching names.
    const match = existing.find((e) => samePlace(e, f, e.source === "osm"));
    if (match) {
      await db.query(
        // A schedule confirmed on the place's own site beats a later search's version.
        `update places set blurb = coalesce($2, blurb),
           schedule = case when confirmed then schedule else coalesce($3, schedule) end,
           sessions = case when confirmed or $4::text::jsonb = '[]'::jsonb then sessions else $4::text::jsonb end,
           url = coalesce(url, $5), address = coalesce(address, $6), neighborhood = coalesce(neighborhood, $7),
           kind = $8, interest = greatest(coalesce(interest, 0), $9), instagram = coalesce(instagram, $10),
           -- Found again brings back one the screening left out, but not one that has closed.
           hidden = closed, last_seen = now(), source = case when $11 = 'hand' then 'hand' else source end
         where id = $1`,
        [match.id, f.blurb, f.schedule, JSON.stringify(f.sessions), f.url, f.address, f.neighborhood, f.kind, interest, f.instagram, source],
      );
      continue;
    }
    // The name's slug, or, when another place already has it (the same name across town) or
    // the name has no Latin letters to slug, the slug plus a short hash of what tells them apart.
    const base = slug(f.name);
    const hash = createHash("sha1").update([f.name, f.address, f.lat, f.lon, f.url, f.instagram].join("|")).digest("hex").slice(0, 8);
    let id = "";
    let inserted: unknown[] = [];
    for (const candidate of base ? [`web:${base}`, `web:${base}-${hash}`] : [`web:${hash}`]) {
      id = candidate;
      inserted = await db.query(
        `insert into places (id, name, kind, blurb, lat, lon, address, neighborhood, url, instagram, schedule, sessions, source, interest)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text::jsonb,$14,$13) on conflict (id) do nothing returning id`,
        [id, f.name, f.kind, f.blurb, f.lat, f.lon, f.address, f.neighborhood, f.url, f.instagram, f.schedule, JSON.stringify(f.sessions), interest, source],
      );
      if (inserted.length) break;
    }
    if (inserted.length) {
      added++;
      existing.push({ id, name: f.name, url: f.url, instagram: f.instagram, lat: f.lat, lon: f.lon, source: "web" });
    }
  }
  return added;
}

/**
 * What the screening left out, for a look and a second chance: places closed or online only
 * (from their own sites), ones that aren't somewhere to go, and ones rated too well known or
 * ordinary to list.
 */
export async function leftOut(db: Db): Promise<LeftOutPlace[]> {
  const rows = await db.query<{
    id: string;
    name: string;
    kind: string | null;
    blurb: string | null;
    neighborhood: string | null;
    url: string | null;
    hidden: boolean;
    closed: boolean;
    interest: number | null;
  }>(
    `select id, name, kind, blurb, neighborhood, url, hidden, closed, interest from places
     where hidden or (interest is not null and interest < ${MIN_INTEREST})
     order by closed desc, hidden desc, interest desc nulls last, name`,
  );
  return rows.map((r) => {
    const reason: LeftOutReason = r.closed ? "closed" : r.hidden ? "not-a-place" : "ordinary";
    return { id: r.id, name: r.name, kind: isPlaceKind(r.kind) ? r.kind : "curious", reason, blurb: r.blurb, neighborhood: r.neighborhood, url: r.url };
  });
}

/** Brings a left-out place back for good: listed, and treated like one added by hand (never screened out again). */
export async function restorePlace(db: Db, id: string): Promise<boolean> {
  const rows = await db.query(
    `update places set hidden = false, closed = false, rescreen = false, source = 'hand',
       interest = greatest(coalesce(interest, 0), 7)
     where id = $1 returning id`,
    [id],
  );
  return rows.length > 0;
}
