import { foldPending } from "./baseline";
import { getDb, type Db } from "./db";
import { netFlow } from "./flow";
import { cellOf, localSlot } from "./geo";
import { fetchStations } from "./sources/bluebikes";
import { EVENT_CAUSES, fetchAlerts, fetchStopCoords, fetchVehicles } from "./sources/mbta";
import { fetchTraffic } from "./sources/traffic";

const MIN_INTERVAL_MS = 4 * 60_000;
// Raw snapshots feed the running baselines and are then only kept for debugging.
const RAW_RETENTION_DAYS = 10;
// City-wide rows are one per snapshot, so a longer history is cheap.
const CITY_RETENTION_DAYS = 180;
const PUSH_LOG_RETENTION_DAYS = 30;
// Bike flow compares against the last few snapshots; older ones mean the schedule slipped.
const FLOW_SNAPSHOTS = 3;
const FLOW_WINDOW_MIN = 40;

export interface CollectResult {
  ts: string;
  skipped?: boolean;
  cells?: number;
  /** Snapshots folded into the running baselines this run. */
  folded?: number;
  eventAlerts?: number;
  errors: string[];
}

export async function collect({ force = false } = {}): Promise<CollectResult> {
  const db = await getDb();
  const now = new Date();

  if (!force) {
    const [last] = await db.query<{ ts: Date }>("select max(ts) as ts from collections");
    if (last?.ts && now.getTime() - new Date(last.ts).getTime() < MIN_INTERVAL_MS) {
      return { ts: new Date(last.ts).toISOString(), skipped: true, errors: [] };
    }
  }

  const [stations, vehicles, alerts, traffic] = await Promise.allSettled([
    fetchStations(),
    fetchVehicles(),
    fetchAlerts(),
    fetchTraffic(),
  ]);
  const errors = [stations, vehicles, alerts, traffic].flatMap((r) =>
    r.status === "rejected" ? [String(r.reason)] : [],
  );
  const road = traffic.status === "fulfilled" ? traffic.value : null;
  const { slot, dow, weekend } = localSlot(now);
  const result: CollectResult = { ts: now.toISOString(), errors };

  // Cell and city rows need both sources, or the baselines get skewed by zeros.
  if (stations.status === "fulfilled" && vehicles.status === "fulfilled") {
    const cells = new Map<
      string,
      { bikes: number; capacity: number; stations: number; vehicles: number; load: number }
    >();
    const cell = (id: string) => {
      let c = cells.get(id);
      if (!c) cells.set(id, (c = { bikes: 0, capacity: 0, stations: 0, vehicles: 0, load: 0 }));
      return c;
    };
    for (const s of stations.value) {
      const c = cell(cellOf(s.lat, s.lon));
      c.bikes += s.bikes;
      c.capacity += s.bikes + s.docks;
      c.stations += 1;
    }
    for (const v of vehicles.value) {
      const c = cell(cellOf(v.lat, v.lon));
      c.vehicles += 1;
      c.load += v.load;
    }

    // Bike counts from the previous few snapshots, oldest first, for net arrivals.
    const history = new Map<string, number[]>();
    for (const r of await db.query<{ cell: string; bikes: number }>(
      `select cell, bikes from cell_metrics
       where ts in (select ts from collections where ts > now() - interval '${FLOW_WINDOW_MIN} minutes'
                    order by ts desc limit ${FLOW_SNAPSHOTS})
       order by ts`,
    )) {
      history.set(r.cell, [...(history.get(r.cell) ?? []), r.bikes]);
    }

    const rows = [...cells.entries()];
    const values: unknown[] = [];
    const tuples = rows.map(([id, c], i) => {
      const flow = c.stations ? netFlow([...(history.get(id) ?? []), c.bikes], c.stations) : null;
      values.push(now, id, slot, weekend, c.bikes, c.capacity, c.stations, c.vehicles, c.load, flow);
      const b = i * 10;
      return `(${Array.from({ length: 10 }, (_, k) => `$${b + k + 1}`).join(",")})`;
    });
    await db.query(
      `insert into cell_metrics (ts, cell, slot, weekend, bikes, capacity, stations, vehicles, load, flow)
       values ${tuples.join(",")} on conflict do nothing`,
      values,
    );

    const alertList = alerts.status === "fulfilled" ? alerts.value : [];
    await db.query(
      `insert into city_metrics (ts, slot, weekend, bikes, docks, vehicles, load, traffic_alerts, delay_minutes, road_jams, road_delay_minutes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing`,
      [
        now,
        slot,
        weekend,
        stations.value.reduce((n, s) => n + s.bikes, 0),
        stations.value.reduce((n, s) => n + s.docks, 0),
        vehicles.value.length,
        vehicles.value.reduce((n, v) => n + v.load, 0),
        alertList.filter((a) => a.cause === "TRAFFIC").length,
        alertList.reduce((n, a) => n + a.delayMinutes, 0),
        road?.jams ?? null,
        road?.delayMinutes ?? null,
      ],
    );
    result.cells = rows.length;
  }

  if (alerts.status === "fulfilled") {
    const eventAlerts = alerts.value.filter((a) => EVENT_CAUSES.has(a.cause));
    const known = new Set(
      (await db.query<{ id: string }>("select id from alerts where lat is not null")).map((r) => r.id),
    );
    const coords = await fetchStopCoords([
      ...new Set(eventAlerts.filter((a) => !known.has(a.id)).flatMap((a) => a.stops)),
    ]).catch((err) => {
      errors.push(String(err));
      return new Map<string, { lat: number; lon: number }>();
    });
    for (const a of eventAlerts) {
      const pts = a.stops.flatMap((s) => (coords.has(s) ? [coords.get(s)!] : []));
      const lat = pts.length ? pts.reduce((n, p) => n + p.lat, 0) / pts.length : null;
      const lon = pts.length ? pts.reduce((n, p) => n + p.lon, 0) / pts.length : null;
      await db.query(
        `insert into alerts (id, first_seen, last_seen, cause, effect, severity, header, label, lat, lon, ends_at)
         values ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         on conflict (id) do update set last_seen = $2, severity = $5, header = $6, label = $7,
           lat = coalesce(alerts.lat, $8), lon = coalesce(alerts.lon, $9), ends_at = $10`,
        [a.id, now, a.cause, a.effect, a.severity, a.header, a.label, lat, lon, a.endsAt],
      );
    }
    result.eventAlerts = eventAlerts.length;
  }

  // Event road closures surface exactly like MBTA event alerts.
  for (const c of road?.eventClosures ?? []) {
    await db.query(
      `insert into alerts (id, first_seen, last_seen, cause, effect, severity, header, label, lat, lon)
       values ($1,$2,$2,'ROAD_EVENT','ROAD_CLOSED',6,$3,$4,$5,$6)
       on conflict (id) do update set last_seen = $2, header = $3, label = $4`,
      [c.id, now, c.header, c.label, c.lat, c.lon],
    );
  }

  await db.query("insert into collections (ts, slot, dow, sources) values ($1,$2,$3,$4::text::jsonb)", [
    now,
    slot,
    dow,
    JSON.stringify({ errors }),
  ]);
  try {
    result.folded = await foldPending(db);
    await pruneDaily(db);
  } catch (err) {
    errors.push(`housekeeping: ${err}`);
  }
  return result;
}

/** Deletes old rows at most once a day, whenever a collection runs. */
async function pruneDaily(db: Db) {
  const [last] = await db.query<{ value: string }>("select value from meta where key = 'pruned_at'");
  if (last && Date.now() - Date.parse(last.value) < 24 * 3600_000) return;
  await db.query(`delete from cell_metrics where ts < now() - interval '${RAW_RETENTION_DAYS} days'`);
  await db.query(`delete from city_metrics where ts < now() - interval '${CITY_RETENTION_DAYS} days'`);
  await db.query(`delete from push_log where sent_at < now() - interval '${PUSH_LOG_RETENTION_DAYS} days'`);
  await db.query(`insert into meta (key, value) values ('pruned_at', $1) on conflict (key) do update set value = $1`, [
    new Date().toISOString(),
  ]);
}
