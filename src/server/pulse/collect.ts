import "server-only";
import { getDb, insertMany, type Db } from "@/server/db/client";
import { cityServer } from "@/cities/server";
import { fetchStations, type Station } from "@/server/feeds/bikeshare";
import { fetchTraffic, type Traffic } from "@/server/feeds/traffic";
import { foldPending } from "@/server/pulse/baseline";
import { cellSteps, FLOW_WINDOW_MIN, windowFlow } from "@/server/pulse/flow";
import { EVENT_CAUSES, type Alert, type Vehicle } from "@/server/transit/types";
import { cellOf, localDate, localSlot } from "@/shared/geo";

const MIN_INTERVAL_MS = 4 * 60_000;
// Raw snapshots feed the running baselines, then only the last half hour is read (bike flow).
// Two days are kept for debugging; at ten the table filled most of the free database tier.
const RAW_RETENTION_DAYS = 2;
// City-wide rows are one per snapshot, so a longer history is cheap.
const CITY_RETENTION_DAYS = 180;
const PUSH_LOG_RETENTION_DAYS = 30;

export interface CollectResult {
  ts: string;
  skipped?: boolean;
  /** Feeds that failed this run, by name. */
  failed?: string[];
  cells?: number;
  /** Snapshots folded into the running baselines this run. */
  folded?: number;
  eventAlerts?: number;
  errors: string[];
}

/** Running totals for the "learning" progress, kept in meta so reading them is one row. */
export interface History {
  collections: number;
  days: number;
  since: string | null;
  lastDate: string | null;
}

export async function readHistory(db: Db): Promise<History> {
  const [row] = await db.query<{ value: string }>("select value from meta where key = 'history'");
  return row ? JSON.parse(row.value) : { collections: 0, days: 0, since: null, lastDate: null };
}

async function recordHistory(db: Db, at: Date) {
  const h = await readHistory(db);
  const date = localDate(at);
  const next: History = {
    collections: h.collections + 1,
    days: h.days + (h.lastDate === date ? 0 : 1),
    since: h.since ?? at.toISOString(),
    lastDate: date,
  };
  await db.query(`insert into meta (key, value) values ('history', $1) on conflict (key) do update set value = $1`, [
    JSON.stringify(next),
  ]);
}

// A snapshot that hasn't released its lock after this long is assumed dead.
const LOCK_STALE = "2 minutes";

/**
 * Takes the snapshot lock: one row in meta, claimed atomically. Page loads and the scheduler
 * can both trigger a snapshot, and two at once would double-count bike flow.
 */
async function lock(db: Db, token: string): Promise<boolean> {
  const rows = await db.query(
    `insert into meta (key, value) values ('collect_lock', $1)
     on conflict (key) do update set value = excluded.value
       where split_part(meta.value, '|', 1)::timestamptz < now() - interval '${LOCK_STALE}'
     returning key`,
    [token],
  );
  return rows.length > 0;
}

const unlock = (db: Db, token: string) => db.query("delete from meta where key = 'collect_lock' and value = $1", [token]);

/** The newest snapshot with bike and transit data, which is what the app shows. */
export async function latestComplete(db: Db): Promise<Date | null> {
  const [row] = await db.query<{ ts: Date | null }>("select max(ts) as ts from collections where complete");
  return row?.ts ? new Date(row.ts) : null;
}

/**
 * The newest snapshot attempt, complete or not. Pacing goes by this: while a feed is down,
 * every attempt is incomplete, and pacing by the last complete one would retry on every call.
 */
export async function latestAttempt(db: Db): Promise<Date | null> {
  const [row] = await db.query<{ ts: Date | null }>("select max(ts) as ts from collections");
  return row?.ts ? new Date(row.ts) : null;
}

/** Takes one snapshot of the city: bikes, transit, alerts and (optionally) road traffic. */
export async function collect({ force = false } = {}): Promise<CollectResult> {
  const db = await getDb();
  const now = new Date();
  const token = `${now.toISOString()}|${Math.random().toString(36).slice(2)}`;
  if (!(await lock(db, token))) return { ts: now.toISOString(), skipped: true, errors: [] };
  try {
    if (!force) {
      const last = await latestAttempt(db);
      if (last && now.getTime() - last.getTime() < MIN_INTERVAL_MS) {
        return { ts: last.toISOString(), skipped: true, errors: [] };
      }
    }
    return await snapshot(db, now);
  } finally {
    await unlock(db, token);
  }
}

async function snapshot(db: Db, now: Date): Promise<CollectResult> {
  const [stations, vehicles, alerts, traffic] = await Promise.allSettled([
    fetchStations(),
    cityServer().transit.fetchVehicles(),
    cityServer().transit.fetchAlerts(),
    fetchTraffic(),
  ]);
  const feeds = { bikes: stations, vehicles, alerts, traffic } as const;
  const failed = Object.entries(feeds).flatMap(([name, r]) => (r.status === "rejected" ? [name] : []));
  const errors = Object.entries(feeds).flatMap(([name, r]) => (r.status === "rejected" ? [`${name}: ${r.reason}`] : []));
  const road = traffic.status === "fulfilled" ? traffic.value : null;
  const alertList = alerts.status === "fulfilled" ? alerts.value : [];
  const result: CollectResult = { ts: now.toISOString(), errors, failed };

  // Cell and city rows need both sources, or the baselines get skewed by zeros.
  if (stations.status === "fulfilled" && vehicles.status === "fulfilled") {
    result.cells = await saveCells(db, now, stations.value, vehicles.value);
    await saveCity(db, now, stations.value, vehicles.value, alertList, road);
  }
  if (alerts.status === "fulfilled") result.eventAlerts = await saveEventAlerts(db, now, alerts.value, errors);
  await saveRoadClosures(db, now, road);

  const { slot, dow } = localSlot(now);
  await db.query(
    "insert into collections (ts, slot, dow, sources, complete) values ($1,$2,$3,$4::text::jsonb,$5)",
    [now, slot, dow, JSON.stringify({ errors, failed }), result.cells != null],
  );
  await recordHistory(db, now);

  try {
    result.folded = await foldPending(db);
    await pruneDaily(db);
  } catch (err) {
    errors.push(`housekeeping: ${err}`);
  }
  return result;
}

interface CellTotals {
  bikes: number;
  capacity: number;
  stations: number;
  vehicles: number;
  load: number;
}

async function saveCells(db: Db, now: Date, stations: Station[], vehicles: Vehicle[]): Promise<number> {
  const { slot, weekend } = localSlot(now);
  const cells = new Map<string, CellTotals>();
  const cell = (id: string) => {
    let c = cells.get(id);
    if (!c) cells.set(id, (c = { bikes: 0, capacity: 0, stations: 0, vehicles: 0, load: 0 }));
    return c;
  };
  const placed = stations.map((s) => ({ id: s.id, cell: cellOf(s.lat, s.lon), bikes: s.bikes }));
  for (const [i, s] of stations.entries()) {
    const c = cell(placed[i].cell);
    c.bikes += s.bikes;
    c.capacity += s.bikes + s.docks;
    c.stations += 1;
  }
  for (const v of vehicles) {
    const c = cell(cellOf(v.lat, v.lon));
    c.vehicles += 1;
    c.load += v.load;
  }
  if (!cells.size) return 0;

  // Bike flow: each station's clipped change since its last count, summed per cell, then
  // summed again over the last half hour of snapshots.
  const previous = new Map(
    (await db.query<{ station_id: string; bikes: number; ts: Date }>("select station_id, bikes, ts from station_state")).map(
      (r) => [r.station_id, { bikes: r.bikes, ts: new Date(r.ts) }],
    ),
  );
  const steps = cellSteps(placed, previous, now);
  const earlier = new Map<string, { ts: Date; step: number | null }[]>();
  for (const r of await db.query<{ cell: string; ts: Date; step_flow: number | null }>(
    `select cell, ts, step_flow from cell_metrics
     where ts > $1::timestamptz - make_interval(mins => $2) and step_flow is not null`,
    [now, FLOW_WINDOW_MIN],
  )) {
    earlier.set(r.cell, [...(earlier.get(r.cell) ?? []), { ts: new Date(r.ts), step: r.step_flow }]);
  }

  const rows = [...cells.entries()].map(([id, c]) => {
    const step = steps.get(id) ?? null;
    const flow = c.stations ? windowFlow([...(earlier.get(id) ?? []), { ts: now, step }], now) : null;
    return [now, id, slot, weekend, c.bikes, c.capacity, c.stations, c.vehicles, c.load, step, flow];
  });
  await insertMany(
    db,
    "insert into cell_metrics (ts, cell, slot, weekend, bikes, capacity, stations, vehicles, load, step_flow, flow)",
    rows,
    "on conflict do nothing",
  );
  await insertMany(
    db,
    "insert into station_state (station_id, bikes, ts)",
    placed.map((s) => [s.id, s.bikes, now]),
    "on conflict (station_id) do update set bikes = excluded.bikes, ts = excluded.ts",
  );
  return rows.length;
}

async function saveCity(db: Db, now: Date, stations: Station[], vehicles: Vehicle[], alerts: Alert[], road: Traffic | null) {
  const { slot, weekend } = localSlot(now);
  await db.query(
    `insert into city_metrics (ts, slot, weekend, bikes, docks, vehicles, load, traffic_alerts, delay_minutes, road_jams, road_delay_minutes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing`,
    [
      now,
      slot,
      weekend,
      stations.reduce((n, s) => n + s.bikes, 0),
      stations.reduce((n, s) => n + s.docks, 0),
      vehicles.length,
      vehicles.reduce((n, v) => n + v.load, 0),
      alerts.filter((a) => a.cause === "TRAFFIC").length,
      alerts.reduce((n, a) => n + a.delayMinutes, 0),
      road?.jams ?? null,
      road?.delayMinutes ?? null,
    ],
  );
}

/** Transit alerts caused by events, placed at the average of their stops. */
async function saveEventAlerts(db: Db, now: Date, alerts: Alert[], errors: string[]): Promise<number> {
  const eventAlerts = alerts.filter((a) => EVENT_CAUSES.has(a.cause));
  if (!eventAlerts.length) return 0;
  const known = new Set((await db.query<{ id: string }>("select id from alerts where lat is not null")).map((r) => r.id));
  const coords = await cityServer().transit.fetchStopCoords([
    ...new Set(eventAlerts.filter((a) => !known.has(a.id)).flatMap((a) => a.stops)),
  ]).catch((err) => {
    errors.push(String(err));
    return new Map<string, { lat: number; lon: number }>();
  });
  const rows = eventAlerts.map((a) => {
    const pts = a.stops.flatMap((s) => (coords.has(s) ? [coords.get(s)!] : []));
    const lat = pts.length ? pts.reduce((n, p) => n + p.lat, 0) / pts.length : null;
    const lon = pts.length ? pts.reduce((n, p) => n + p.lon, 0) / pts.length : null;
    return [a.id, now, now, a.cause, a.effect, a.severity, a.header, a.label, lat, lon, a.endsAt];
  });
  await insertMany(
    db,
    "insert into alerts (id, first_seen, last_seen, cause, effect, severity, header, label, lat, lon, ends_at)",
    rows,
    `on conflict (id) do update set last_seen = excluded.last_seen, severity = excluded.severity, header = excluded.header,
       label = excluded.label, lat = coalesce(alerts.lat, excluded.lat), lon = coalesce(alerts.lon, excluded.lon),
       ends_at = excluded.ends_at`,
  );
  return eventAlerts.length;
}

/** Event road closures surface exactly like transit event alerts. */
async function saveRoadClosures(db: Db, now: Date, road: Traffic | null) {
  if (!road?.eventClosures.length) return;
  await insertMany(
    db,
    "insert into alerts (id, first_seen, last_seen, cause, effect, severity, header, label, lat, lon)",
    road.eventClosures.map((c) => [c.id, now, now, "ROAD_EVENT", "ROAD_CLOSED", 6, c.header, c.label, c.lat, c.lon]),
    "on conflict (id) do update set last_seen = excluded.last_seen, header = excluded.header, label = excluded.label",
  );
}

/** Deletes old rows at most once a day, whenever a collection runs. */
async function pruneDaily(db: Db) {
  const [last] = await db.query<{ value: string }>("select value from meta where key = 'pruned_at'");
  if (last && Date.now() - Date.parse(last.value) < 24 * 3600_000) return;
  await db.query(`delete from cell_metrics where ts < now() - interval '${RAW_RETENTION_DAYS} days'`);
  // Folded snapshots live on in the baselines and in meta's history totals.
  await db.query(`delete from collections where folded and ts < now() - interval '${RAW_RETENTION_DAYS} days'`);
  await db.query(`delete from city_metrics where ts < now() - interval '${CITY_RETENTION_DAYS} days'`);
  await db.query(`delete from push_log where sent_at < now() - interval '${PUSH_LOG_RETENTION_DAYS} days'`);
  await db.query(`delete from station_state where ts < now() - interval '1 day'`);
  await db.query(`insert into meta (key, value) values ('pruned_at', $1) on conflict (key) do update set value = $1`, [
    new Date().toISOString(),
  ]);
}
