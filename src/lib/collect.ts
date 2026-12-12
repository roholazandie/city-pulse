import { getDb } from "./db";
import { cellOf, localSlot } from "./geo";
import { fetchStations } from "./sources/bluebikes";
import { EVENT_CAUSES, fetchAlerts, fetchStopCoords, fetchVehicles } from "./sources/mbta";

const MIN_INTERVAL_MS = 4 * 60_000;
const RETENTION_DAYS = 180;

export interface CollectResult {
  ts: string;
  skipped?: boolean;
  cells?: number;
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

  const [stations, vehicles, alerts] = await Promise.allSettled([fetchStations(), fetchVehicles(), fetchAlerts()]);
  const errors = [stations, vehicles, alerts].flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));
  const { slot, dow, weekend } = localSlot(now);
  const result: CollectResult = { ts: now.toISOString(), errors };

  // Cell and city rows need both sources, or the baselines get skewed by zeros.
  if (stations.status === "fulfilled" && vehicles.status === "fulfilled") {
    const cells = new Map<string, { bikes: number; capacity: number; stations: number; vehicles: number; load: number }>();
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

    const rows = [...cells.entries()];
    const values: unknown[] = [];
    const tuples = rows.map(([id, c], i) => {
      values.push(now, id, slot, weekend, c.bikes, c.capacity, c.stations, c.vehicles, c.load);
      const b = i * 9;
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9})`;
    });
    await db.query(
      `insert into cell_metrics (ts, cell, slot, weekend, bikes, capacity, stations, vehicles, load)
       values ${tuples.join(",")} on conflict do nothing`,
      values,
    );

    const alertList = alerts.status === "fulfilled" ? alerts.value : [];
    await db.query(
      `insert into city_metrics (ts, slot, weekend, bikes, docks, vehicles, load, traffic_alerts, delay_minutes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing`,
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

  await db.query("insert into collections (ts, slot, dow, sources) values ($1,$2,$3,$4::text::jsonb)", [
    now,
    slot,
    dow,
    JSON.stringify({ errors }),
  ]);
  if (now.getUTCHours() === 4 && now.getUTCMinutes() < 10) {
    await db.query(`delete from cell_metrics where ts < now() - interval '${RETENTION_DAYS} days'`);
    await db.query(`delete from city_metrics where ts < now() - interval '${RETENTION_DAYS} days'`);
  }
  return result;
}
