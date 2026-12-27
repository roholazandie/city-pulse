import "server-only";
import { currentCity } from "@/cities";
import { getDb, pgArray } from "@/server/db/client";
import { upcomingEvents, type PulseEvent } from "@/server/events/store";
import { fetchWeather, type Weather } from "@/server/feeds/weather";
import { readBaselines } from "@/server/pulse/baseline";
import { collect, latestAttempt, latestComplete, readHistory } from "@/server/pulse/collect";
import {
  addAlertSurges,
  cellSurge,
  finishSurges,
  MIN_SAMPLES,
  scoreCell,
  zScore,
  type AlertRow,
  type CellNow,
  type Surge,
} from "@/server/pulse/score";
import { annotateSurges, unlistedCalendar, type UnlistedCalendar } from "@/server/pulse/unlisted";
import { findExits, type ExitPlan } from "@/server/transit/exits";
import { cellCenter, distanceKm, localDate, localSlot } from "@/shared/geo";
import { holidaysBetween, isHoliday } from "@/shared/holidays";
import { tz } from "@/shared/time";

export type { Surge, SurgeKind } from "@/server/pulse/score";

// A page load takes a fresh snapshot itself when the scheduler has fallen this far behind.
const STALE_MS = 12 * 60_000;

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
  /** Games and shows letting out of big venues, with the quieter way home. */
  exits: ExitPlan[];
  /** Surges nothing listed explains, and the ones that keep coming back. */
  unlisted: UnlistedCalendar;
  errors: string[];
}

const neighborSlots = (slot: number) => [(slot + 47) % 48, slot, (slot + 1) % 48];

/** Everything the app's first screen needs: surges, map cells, city stats, weather, events. */
export async function getPulse(here?: { lat: number; lon: number }, { refresh = true } = {}): Promise<Pulse> {
  const db = await getDb();
  const errors: string[] = [];

  // Only snapshots with bike and transit data count; a failed feed shouldn't blank the screen.
  // A fresh one is taken when the last attempt (complete or not) is stale, so a feed that's
  // down isn't retried on every request.
  let latest = await latestComplete(db);
  const attempted = await latestAttempt(db);
  if (refresh && (!attempted || Date.now() - attempted.getTime() > STALE_MS)) {
    const res = await collect().catch((err) => ({ errors: [String(err)] }));
    errors.push(...res.errors);
    latest = await latestComplete(db);
  }

  const [weather, events, [ingest], history, unlisted] = await Promise.all([
    fetchWeather().catch((err) => (errors.push(String(err)), [])),
    upcomingEvents(db, new Date()),
    db.query<{ ts: Date | null }>("select max(ts) as ts from ingest_runs"),
    readHistory(db),
    unlistedCalendar(db),
  ]);

  const pulse: Pulse = {
    generatedAt: new Date().toISOString(),
    collectedAt: latest ? new Date(latest).toISOString() : null,
    history: { collections: history.collections, days: history.days, since: history.since },
    weather,
    city: null,
    surges: [],
    events: here
      ? events.map((e) => (e.lat != null && e.lon != null ? { ...e, distanceKm: distanceKm(here, { lat: e.lat, lon: e.lon }) } : e))
      : events,
    eventsAt: ingest?.ts ? new Date(ingest.ts).toISOString() : null,
    cells: [],
    exits: findExits(events, new Date()),
    unlisted,
    errors,
  };
  if (!latest) return pulse;

  const at = new Date(latest);
  const { slot, weekend: weekendDay } = localSlot(at);
  // A holiday is measured against weekends: the baselines leave holidays out, and on a holiday
  // the city moves like a Sunday, not like the weekday it falls on.
  const { country } = currentCity();
  const weekend = weekendDay || isHoliday(localDate(at), country);
  const slots = neighborSlots(slot);
  const holidays = holidaysBetween(localDate(new Date(at.getTime() - 43 * 86400_000)), localDate(at), country);

  const [current, baselines, alertRows, cityNow, cityBase] = await Promise.all([
    db.query<CellNow>("select cell, bikes, capacity, stations, vehicles, load, flow from cell_metrics where ts = $1", [at]),
    readBaselines(db, weekend, slots),
    db.query<AlertRow>(
      `select id, cause, header, label, lat, lon, severity, ends_at from alerts
       where last_seen >= $1::timestamptz - interval '1 minute' and lat is not null`,
      [at],
    ),
    db.query<{
      traffic_alerts: number;
      delay_minutes: number;
      load: number;
      road_jams: number | null;
      road_delay_minutes: number | null;
    }>("select traffic_alerts, delay_minutes, load, road_jams, road_delay_minutes from city_metrics where ts = $1", [at]),
    // City rows are one per snapshot, so their baseline is still a direct query.
    db.query<{ n: number; load_mean: number; load_sd: number | null; delay_mean: number; delay_sd: number | null }>(
      `select count(*)::int as n, avg(load)::float8 as load_mean, stddev_samp(load)::float8 as load_sd,
              avg(delay_minutes)::float8 as delay_mean, stddev_samp(delay_minutes)::float8 as delay_sd
       from city_metrics
       where weekend = $1 and slot = any($2::int[])
         and ts > $3::timestamptz - interval '42 days' and ts < $3::timestamptz - interval '2 hours'
         and (ts at time zone '${tz()}')::date <> all($4::date[])`,
      [weekend, pgArray(slots), at, pgArray(holidays)],
    ),
  ]);

  if (cityNow[0]) {
    const b = cityBase[0];
    const ready = b && b.n >= MIN_SAMPLES;
    pulse.city = {
      trafficAlerts: cityNow[0].traffic_alerts,
      delayMinutes: cityNow[0].delay_minutes,
      crowdLoad: cityNow[0].load,
      crowdZ: ready ? zScore(cityNow[0].load, b.load_mean, b.load_sd, 5) : null,
      delayZ: ready ? zScore(cityNow[0].delay_minutes, b.delay_mean, b.delay_sd, 30) : null,
      roadJams: cityNow[0].road_jams,
      roadDelayMinutes: cityNow[0].road_delay_minutes,
    };
  }

  const baseByCell = new Map(baselines.map((b) => [b.cell, b]));
  const surges: Surge[] = [];
  for (const c of current) {
    const { fill, zFill, surge } = scoreCell(c, baseByCell.get(c.cell));
    pulse.cells.push({ cell: c.cell, ...cellCenter(c.cell), fill, z: zFill, load: c.load });
    if (surge) surges.push(cellSurge(c.cell, surge));
  }
  addAlertSurges(surges, alertRows);
  pulse.surges = finishSurges(surges, events, at, here);
  annotateSurges(pulse.surges, unlisted.recent, at);
  pulse.exits = findExits(events, new Date(), pulse.surges);
  return pulse;
}
