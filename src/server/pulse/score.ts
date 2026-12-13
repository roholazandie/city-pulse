import { currentCity } from "@/cities";
import type { PulseEvent } from "@/server/events/store";
import type { Baseline } from "@/server/pulse/baseline";
import type { UnlistedNote } from "@/server/pulse/unlisted";
import { cellCenter, distanceKm, placeName } from "@/shared/geo";

/**
 * Pure surge scoring: turns one snapshot plus baselines into ranked surges. No database or
 * network here, so the rules can be tested directly.
 */

/** A cell needs this much history for its slot before a z-score is trusted. */
export const MIN_SAMPLES = 6;
export const MIN_DAYS = 2;
export const Z_SURGE = 2;
// Floors keep near-constant cells from producing huge z-scores on tiny wiggles.
const FILL_SD_FLOOR = 0.07;
const LOAD_SD_FLOOR = 1;
const FLOW_SD_FLOOR = 2;
// Ignore tiny flows even when they're unusual: a handful of bikes isn't a crowd.
export const FLOW_MIN_BIKES = 4;
// Small cells swing on a single station, so dock fullness needs a few docks to mean anything.
const MIN_DOCKS = 20;
export const NEARBY_KM = 0.8;
const MAX_SURGES = 25;

export type SurgeKind = "arrivals" | "crowding" | "exodus" | "event" | "busy";

export interface Surge {
  id: string;
  kind: SurgeKind;
  place: string;
  lat: number;
  lon: number;
  score: number;
  confidence: "baseline" | "learning" | "alert";
  reasons: string[];
  alerts: { header: string; label: string | null; endsAt: string | null }[];
  events: PulseEvent[];
  distanceKm?: number;
  /** Set when nothing listed explains this surge: what the app found out about it. */
  unlisted?: UnlistedNote;
}

export interface CellNow {
  cell: string;
  bikes: number;
  capacity: number;
  stations: number;
  vehicles: number;
  load: number;
  /** Net bike arrivals over the last 30 minutes, rebalancing-clipped (see flow.ts). */
  flow: number | null;
}

export interface AlertRow {
  id: string;
  cause: string;
  header: string;
  label: string | null;
  lat: number;
  lon: number;
  severity: number;
  ends_at: Date | string | null;
}

export const zScore = (x: number, mean: number, sd: number | null, floor: number) => (x - mean) / Math.max(sd ?? 0, floor);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(Math.round(n))}`;

export interface CellScore {
  fill: number | null;
  zFill: number | null;
  surge: Pick<Surge, "kind" | "score" | "confidence" | "reasons"> | null;
}

/** Scores one cell against its baseline, or with cold-start rules when it has none yet. */
export function scoreCell(c: CellNow, b: Baseline | undefined): CellScore {
  const fill = c.capacity > 0 ? c.bikes / c.capacity : null;
  const trusted = !!b && b.n >= MIN_SAMPLES && b.days >= MIN_DAYS;
  const zFill = trusted && fill != null && b.fill_mean != null ? zScore(fill, b.fill_mean, b.fill_sd, FILL_SD_FLOOR) : null;

  if (!trusted) {
    // Cold start: no baseline yet, so flag only the obvious outliers.
    const reasons: string[] = [];
    let kind: SurgeKind | null = null;
    let score = 0;
    if (c.capacity >= 30 && fill != null && fill >= 0.85) {
      kind = "busy";
      score = 1 + (fill - 0.85) * 10;
      reasons.push(`Bike docks ${pct(fill)} full across ${c.stations} ${c.stations === 1 ? "station" : "stations"}`);
    }
    if (c.load >= 4) {
      kind ??= "crowding";
      score = Math.max(score, 1 + c.load / 4);
      reasons.push(`${c.vehicles} vehicles nearby, crowding load ${c.load.toFixed(1)}`);
    }
    return { fill, zFill, surge: kind ? { kind, score, confidence: "learning", reasons } : null };
  }

  const zLoad = zScore(c.load, b.load_mean, b.load_sd, LOAD_SD_FLOOR);
  const zFlow =
    c.flow != null && b.flow_mean != null && b.flow_n >= MIN_SAMPLES ? zScore(c.flow, b.flow_mean, b.flow_sd, FLOW_SD_FLOOR) : null;
  const enoughDocks = c.capacity >= MIN_DOCKS;
  const reasons: string[] = [];
  let kind: SurgeKind | null = null;
  let score = 0;

  // Arrivals: bikes flowing in faster than usual is the stronger sign; unusually full docks back it up.
  if (zFlow != null && zFlow >= Z_SURGE && c.flow! >= FLOW_MIN_BIKES) {
    kind = "arrivals";
    score = zFlow;
    reasons.push(`${signed(c.flow!)} bikes in the last 30 min vs ${signed(b.flow_mean!)} usual: people are arriving`);
  }
  if (enoughDocks && zFill != null && zFill >= Z_SURGE) {
    kind = "arrivals";
    score = Math.max(score, zFill) + (reasons.length ? 0.5 : 0);
    reasons.push(`Bike docks ${pct(fill!)} full vs ${pct(b.fill_mean!)} usual`);
  }
  if (zLoad >= Z_SURGE && c.load >= 2) {
    if (!kind || zLoad > score) kind = "crowding";
    score = Math.max(score, zLoad) + (reasons.length ? 0.5 : 0);
    reasons.push(`Transit crowding ${c.load.toFixed(1)} vs ${b.load_mean.toFixed(1)} usual (z ${zLoad.toFixed(1)})`);
  }
  if (!kind && zFlow != null && zFlow <= -2.5 && c.flow! <= -FLOW_MIN_BIKES) {
    kind = "exodus";
    score = -zFlow * 0.6;
    reasons.push(`${signed(c.flow!)} bikes in the last 30 min vs ${signed(b.flow_mean!)} usual: people are leaving`);
  }
  if (!kind && enoughDocks && zFill != null && zFill <= -2.5) {
    kind = "exodus";
    score = -zFill * 0.6;
    reasons.push(`Bike docks only ${pct(fill!)} full vs ${pct(b.fill_mean!)} usual: people are leaving`);
  }
  return { fill, zFill, surge: kind ? { kind, score, confidence: "baseline", reasons } : null };
}

/** Why the alert matters, in words; alerts without a parsed reason get a plain phrase, never an id. */
const reasonFor = (a: AlertRow) => {
  const road = a.cause === "ROAD_EVENT";
  if (!a.label) return road ? "Road closed nearby" : `${currentCity().transit.agency} changed service nearby`;
  return road ? `Road closed for ${a.label}` : `${currentCity().transit.agency} changed service for ${a.label}`;
};

/**
 * Event alerts (transit detours, event road closures) grouped by what they're for. Each group
 * strengthens a cell surge nearby, or becomes its own "event" surge.
 */
export function addAlertSurges(surges: Surge[], alerts: AlertRow[]): void {
  const byLabel = new Map<string, AlertRow[]>();
  for (const a of alerts) {
    const key = a.label ?? a.id;
    byLabel.set(key, [...(byLabel.get(key) ?? []), a]);
  }
  for (const [key, group] of byLabel) {
    const lat = group.reduce((n, a) => n + a.lat, 0) / group.length;
    const lon = group.reduce((n, a) => n + a.lon, 0) / group.length;
    const details = group.map((a) => ({
      header: a.header,
      label: a.label,
      endsAt: a.ends_at ? new Date(a.ends_at).toISOString() : null,
    }));
    const near = surges.find((s) => distanceKm(s, { lat, lon }) < NEARBY_KM);
    if (near) {
      near.alerts.push(...details);
      near.score += 1;
      near.reasons.push(reasonFor(group[0]));
    } else {
      surges.push({
        id: `alert:${key}`,
        kind: "event",
        place: placeName({ lat, lon }),
        lat,
        lon,
        score: 3 + Math.max(...group.map((a) => a.severity)) / 5,
        confidence: "alert",
        reasons: [reasonFor(group[0])],
        alerts: details,
        events: [],
      });
    }
  }
}

/**
 * Attaches nearby events happening within ±3 hours, adds distance from you, ranks (a 3 km
 * walk halves a surge's rank) and merges neighboring cells that share a place name.
 */
export function finishSurges(surges: Surge[], events: PulseEvent[], at: Date, here?: { lat: number; lon: number }): Surge[] {
  const now = at.getTime();
  const happening = events.filter((e): e is PulseEvent & { lat: number; lon: number } => {
    const t = Date.parse(e.start);
    return e.lat != null && e.lon != null && t > now - 3 * 3600_000 && t < now + 3 * 3600_000;
  });
  for (const s of surges) {
    s.events = happening.filter((e) => distanceKm(s, e) < NEARBY_KM);
    if (s.events.length && s.confidence !== "learning") s.score += 0.5;
    if (here) s.distanceKm = distanceKm(here, s);
  }

  const rank = (s: Surge) => (s.distanceKm == null ? s.score : s.score / (1 + s.distanceKm / 3));
  const byPlace = new Map<string, Surge>();
  for (const s of [...surges].sort((a, b) => rank(b) - rank(a))) {
    const first = byPlace.get(s.place);
    if (!first) {
      byPlace.set(s.place, s);
      continue;
    }
    for (const r of s.reasons) if (!first.reasons.includes(r)) first.reasons.push(r);
    for (const a of s.alerts) if (!first.alerts.some((x) => x.header === a.header)) first.alerts.push(a);
    for (const e of s.events) if (!first.events.some((x) => x.id === e.id)) first.events.push(e);
  }
  return [...byPlace.values()].slice(0, MAX_SURGES);
}

/** A cell surge, placed at its cell's center. */
export function cellSurge(cell: string, s: NonNullable<CellScore["surge"]>): Surge {
  const center = cellCenter(cell);
  return { id: cell, place: placeName(center), ...center, ...s, alerts: [], events: [] };
}
