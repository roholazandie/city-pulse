import { readBaselines } from "./baseline";
import { collect } from "./collect";
import { getDb } from "./db";
import { cellCenter, distanceKm, localSlot, placeName } from "./geo";
import { upcomingEvents, type PulseEvent } from "./events";
import { fetchWeather, type Weather } from "./sources/weather";

/** A cell needs this much history for its slot before we trust a z-score. */
const MIN_SAMPLES = 6;
const MIN_DAYS = 2;
const Z_SURGE = 2;
// Floors keep near-constant cells from producing huge z-scores on tiny wiggles.
const FILL_SD_FLOOR = 0.07;
const LOAD_SD_FLOOR = 1;
const FLOW_SD_FLOOR = 2;
// Ignore tiny flows even when they're unusual: a handful of bikes isn't a crowd.
const FLOW_MIN_BIKES = 4;
const STALE_MS = 12 * 60_000;
const NEARBY_KM = 0.8;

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
}

export interface MapCell {
  cell: string;
  lat: number;
  lon: number;
  fill: number | null;
  z: number | null;
  load: number;
}

export interface Pulse {
  generatedAt: string;
  collectedAt: string | null;
  history: { collections: number; days: number; since: string | null };
  weather: Weather[];
  city: {
    trafficAlerts: number;
    delayMinutes: number;
    crowdLoad: number;
    crowdZ: number | null;
    delayZ: number | null;
    /** Road jams and their total delay, when TomTom is configured. */
    roadJams: number | null;
    roadDelayMinutes: number | null;
  } | null;
  surges: Surge[];
  events: PulseEvent[];
  /** When the event listings were last refreshed. */
  eventsAt: string | null;
  cells: MapCell[];
  errors: string[];
}

interface CellNow {
  cell: string;
  bikes: number;
  capacity: number;
  stations: number;
  vehicles: number;
  load: number;
  /** Net bike arrivals over the last ~30 minutes, rebalancing-clipped (see flow.ts). */
  flow: number | null;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const z = (x: number, mean: number, sd: number | null, floor: number) => (x - mean) / Math.max(sd ?? 0, floor);

function neighborSlots(slot: number): number[] {
  return [(slot + 47) % 48, slot, (slot + 1) % 48];
}

export async function getPulse(here?: { lat: number; lon: number }): Promise<Pulse> {
  const db = await getDb();
  const errors: string[] = [];

  let [{ ts: latest }] = await db.query<{ ts: Date | null }>("select max(ts) as ts from collections");
  if (!latest || Date.now() - new Date(latest).getTime() > STALE_MS) {
    const res = await collect().catch((err) => ({ errors: [String(err)], ts: null }));
    errors.push(...res.errors);
    [{ ts: latest }] = await db.query<{ ts: Date | null }>("select max(ts) as ts from collections");
  }

  const [weather, events, [ingest], [hist]] = await Promise.all([
    fetchWeather().catch((err) => (errors.push(String(err)), [])),
    upcomingEvents(db, new Date()),
    db.query<{ ts: Date | null }>("select max(ts) as ts from ingest_runs"),
    db.query<{ collections: number; days: number; since: Date | null }>(
      `select count(*)::int as collections,
              count(distinct date_trunc('day', ts - interval '5 hours'))::int as days,
              min(ts) as since
       from collections`,
    ),
  ]);

  const pulse: Pulse = {
    generatedAt: new Date().toISOString(),
    collectedAt: latest ? new Date(latest).toISOString() : null,
    history: {
      collections: hist.collections,
      days: hist.days,
      since: hist.since ? new Date(hist.since).toISOString() : null,
    },
    weather,
    city: null,
    surges: [],
    events: here
      ? events.map((e) =>
          e.lat != null && e.lon != null ? { ...e, distanceKm: distanceKm(here, { lat: e.lat, lon: e.lon }) } : e,
        )
      : events,
    eventsAt: ingest.ts ? new Date(ingest.ts).toISOString() : null,
    cells: [],
    errors,
  };
  if (!latest) return pulse;

  const at = new Date(latest);
  const { slot, weekend } = localSlot(at);
  const slots = neighborSlots(slot);
  const baselineWhere = `weekend = $1 and slot in ($2,$3,$4) and ts > $5::timestamptz - interval '42 days' and ts < $5::timestamptz - interval '2 hours'`;
  const baselineParams = [weekend, ...slots, at];

  const [current, baselines, alertRows, cityNow, cityBase] = await Promise.all([
    db.query<CellNow>("select cell, bikes, capacity, stations, vehicles, load, flow from cell_metrics where ts = $1", [
      at,
    ]),
    readBaselines(db, weekend, slots),
    db.query<{
      id: string;
      header: string;
      label: string | null;
      lat: number;
      lon: number;
      severity: number;
      ends_at: Date | null;
    }>(
      `select id, header, label, lat, lon, severity, ends_at from alerts
       where last_seen >= $1::timestamptz - interval '1 minute' and lat is not null`,
      [at],
    ),
    db.query<{
      traffic_alerts: number;
      delay_minutes: number;
      load: number;
      road_jams: number | null;
      road_delay_minutes: number | null;
    }>("select traffic_alerts, delay_minutes, load, road_jams, road_delay_minutes from city_metrics where ts = $1", [
      at,
    ]),
    db.query<{ n: number; load_mean: number; load_sd: number | null; delay_mean: number; delay_sd: number | null }>(
      `select count(*)::int as n, avg(load)::float8 as load_mean, stddev_samp(load)::float8 as load_sd,
              avg(delay_minutes)::float8 as delay_mean, stddev_samp(delay_minutes)::float8 as delay_sd
       from city_metrics where ${baselineWhere}`,
      baselineParams,
    ),
  ]);

  if (cityNow[0]) {
    const b = cityBase[0];
    const ready = b && b.n >= MIN_SAMPLES;
    pulse.city = {
      trafficAlerts: cityNow[0].traffic_alerts,
      delayMinutes: cityNow[0].delay_minutes,
      crowdLoad: cityNow[0].load,
      crowdZ: ready ? z(cityNow[0].load, b.load_mean, b.load_sd, 5) : null,
      delayZ: ready ? z(cityNow[0].delay_minutes, b.delay_mean, b.delay_sd, 30) : null,
      roadJams: cityNow[0].road_jams,
      roadDelayMinutes: cityNow[0].road_delay_minutes,
    };
  }

  const baseByCell = new Map(baselines.map((b) => [b.cell, b]));
  const surges: Surge[] = [];

  for (const c of current) {
    const center = cellCenter(c.cell);
    const fill = c.capacity > 0 ? c.bikes / c.capacity : null;
    const b = baseByCell.get(c.cell);
    const trusted = b && b.n >= MIN_SAMPLES && b.days >= MIN_DAYS;
    const zFill =
      trusted && fill != null && b.fill_mean != null ? z(fill, b.fill_mean, b.fill_sd, FILL_SD_FLOOR) : null;
    const zLoad = trusted ? z(c.load, b.load_mean, b.load_sd, LOAD_SD_FLOOR) : null;
    const zFlow =
      trusted && c.flow != null && b.flow_mean != null && b.flow_n >= MIN_SAMPLES
        ? z(c.flow, b.flow_mean, b.flow_sd, FLOW_SD_FLOOR)
        : null;
    const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(Math.round(n))}`;
    pulse.cells.push({ cell: c.cell, ...center, fill, z: zFill, load: c.load });

    const reasons: string[] = [];
    let kind: SurgeKind | null = null;
    let score = 0;
    let confidence: Surge["confidence"] = "baseline";

    // Small cells swing on one rebalancing truck, so require a few docks.
    const enoughDocks = c.capacity >= 20;
    if (trusted) {
      // Arrivals: bikes flowing in faster than usual is the stronger sign; unusually full docks back it up.
      if (zFlow != null && zFlow >= Z_SURGE && c.flow! >= FLOW_MIN_BIKES) {
        kind = "arrivals";
        score = zFlow;
        reasons.push(
          `${signed(c.flow!)} bikes in the last 30 min vs ${signed(b.flow_mean!)} usual: people are arriving`,
        );
      }
      if (enoughDocks && zFill != null && zFill >= Z_SURGE) {
        kind = "arrivals";
        score = Math.max(score, zFill) + (reasons.length ? 0.5 : 0);
        reasons.push(`Bike docks ${pct(fill!)} full vs ${pct(b.fill_mean!)} usual`);
      }
      if (zLoad != null && zLoad >= Z_SURGE && c.load >= 2) {
        if (!kind || zLoad > score) kind = "crowding";
        score = Math.max(score, zLoad) + (reasons.length ? 0.5 : 0);
        reasons.push(
          `Transit crowding ${c.load.toFixed(1)} vs ${b.load_mean.toFixed(1)} usual (z ${zLoad.toFixed(1)})`,
        );
      }
      if (!kind && zFlow != null && zFlow <= -2.5 && c.flow! <= -FLOW_MIN_BIKES) {
        kind = "exodus";
        score = -zFlow * 0.6;
        reasons.push(
          `${signed(c.flow!)} bikes in the last 30 min vs ${signed(b.flow_mean!)} usual: people are leaving`,
        );
      }
      if (!kind && enoughDocks && zFill != null && zFill <= -2.5) {
        kind = "exodus";
        score = -zFill * 0.6;
        reasons.push(`Bike docks only ${pct(fill!)} full vs ${pct(b.fill_mean!)} usual: people are leaving`);
      }
    } else {
      // Cold start: no baseline yet, so flag only the obvious outliers.
      confidence = "learning";
      if (c.capacity >= 30 && fill != null && fill >= 0.85) {
        kind = "busy";
        score = 1 + (fill - 0.85) * 10;
        reasons.push(`Bike docks ${pct(fill)} full across ${c.stations} stations`);
      }
      if (c.load >= 4) {
        kind ??= "crowding";
        score = Math.max(score, 1 + c.load / 4);
        reasons.push(`${c.vehicles} vehicles nearby, crowding load ${c.load.toFixed(1)}`);
      }
    }

    if (kind) {
      surges.push({
        id: c.cell,
        kind,
        place: placeName(center),
        ...center,
        score,
        confidence,
        reasons,
        alerts: [],
        events: [],
      });
    }
  }

  // MBTA alerts like "detoured due to the parade" are direct evidence of an event.
  const byLabel = new Map<string, typeof alertRows>();
  for (const a of alertRows) {
    const key = a.label ?? a.id;
    byLabel.set(key, [...(byLabel.get(key) ?? []), a]);
  }
  for (const [label, group] of byLabel) {
    const lat = group.reduce((n, a) => n + a.lat, 0) / group.length;
    const lon = group.reduce((n, a) => n + a.lon, 0) / group.length;
    const alerts = group.map((a) => ({
      header: a.header,
      label: a.label,
      endsAt: a.ends_at ? new Date(a.ends_at).toISOString() : null,
    }));
    const near = surges.find((s) => distanceKm(s, { lat, lon }) < NEARBY_KM);
    if (near) {
      near.alerts.push(...alerts);
      near.score += 1;
      near.reasons.push(`MBTA: service changed for ${label}`);
    } else {
      surges.push({
        id: `alert:${label}`,
        kind: "event",
        place: placeName({ lat, lon }),
        lat,
        lon,
        score: 3 + Math.max(...group.map((a) => a.severity)) / 5,
        confidence: "alert",
        reasons: [`MBTA rerouted service for ${label}`],
        alerts,
        events: [],
      });
    }
  }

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

  // Nearby surges matter more; a 3km walk halves the rank.
  const rank = (s: Surge) => (s.distanceKm == null ? s.score : s.score / (1 + s.distanceKm / 3));
  // Neighboring cells often share a place name; show one row per place, keeping the strongest.
  const byPlace = new Map<string, Surge>();
  for (const s of surges.sort((a, b) => rank(b) - rank(a))) {
    const first = byPlace.get(s.place);
    if (!first) {
      byPlace.set(s.place, s);
      continue;
    }
    for (const r of s.reasons) if (!first.reasons.includes(r)) first.reasons.push(r);
    for (const a of s.alerts) if (!first.alerts.some((x) => x.header === a.header)) first.alerts.push(a);
    for (const e of s.events) if (!first.events.some((x) => x.id === e.id)) first.events.push(e);
  }
  pulse.surges = [...byPlace.values()].slice(0, 25);
  return pulse;
}
