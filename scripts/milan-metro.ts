/**
 * Builds Milan's metro timetable (src/cities/milan/metro.json) from the city's open GTFS
 * (dati.comune.milano.it, AMAT/ATM). The full feed is ~350 MB of stop times; the app only
 * needs the five metro lines, so this keeps their stations, stop patterns, trip start times
 * and service dates in a compact file. Run monthly (see .github/workflows/milan-metro.yml):
 *
 *   npx tsx scripts/milan-metro.ts [path/to/gtfs.zip]
 *
 * Needs `unzip` on the PATH. Downloads the feed when no path is given.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const FEED_URL =
  "https://dati.comune.milano.it/dataset/ae3f3db9-de61-45b7-94e7-9395c0e3ef53/resource/6251f156-4c74-4a0b-904e-01bcb701a686/download/gtfs.zip";
const OUT = join(import.meta.dirname, "../src/cities/milan/metro.json");
// Platforms with the same name this close together are one station.
const SAME_STATION_KM = 0.4;

/** Splits one CSV line, honoring quotes ("a, b" stays one field). */
export function csvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Streams one file out of the zip as records. */
async function* rows(zip: string, file: string): AsyncGenerator<Record<string, string>> {
  const proc = spawn("unzip", ["-p", zip, file]);
  let header: string[] | null = null;
  for await (const raw of createInterface({ input: proc.stdout, crlfDelay: Infinity })) {
    const line = raw.replace(/^﻿/, "");
    if (!line) continue;
    const cells = csvLine(line);
    if (!header) {
      header = cells;
      continue;
    }
    yield Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  }
}

const seconds = (hms: string) => {
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + (s || 0);
};

function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** "SAN SIRO STADIO" → "San Siro Stadio"; "duomo m1 m3" → "Duomo"; "CENTRALE FS" → "Centrale FS". */
export function stationName(raw: string): string {
  const base = raw
    .replace(/\b(m[1-5]\s*)+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return base
    .toLowerCase()
    .replace(/(^|[\s'(/.-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
    .replace(/\b(Fs|Fn|Mm|Qt8)\b/g, (m) => m.toUpperCase());
}

const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

async function main() {
  let zip = process.argv[2];
  if (!zip) {
    zip = join(mkdtempSync(join(tmpdir(), "milan-gtfs-")), "gtfs.zip");
    const res = await fetch(FEED_URL);
    if (!res.ok || !res.body) throw new Error(`GTFS download ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(zip));
  }
  if (!existsSync(zip)) throw new Error(`no such file: ${zip}`);

  const feed: Record<string, string> = {};
  for await (const r of rows(zip, "feed_info.txt")) Object.assign(feed, r);

  const metroRoutes = new Set<string>();
  for await (const r of rows(zip, "routes.txt")) if (r.route_type === "1") metroRoutes.add(r.route_id);

  const trips = new Map<string, { route: string; service: string; headsign: string }>();
  for await (const r of rows(zip, "trips.txt")) {
    if (metroRoutes.has(r.route_id)) trips.set(r.trip_id, { route: r.route_id, service: r.service_id, headsign: r.trip_headsign });
  }

  // Every metro trip's stops, in order.
  const stopTimes = new Map<string, { stop: string; seq: number; t: number }[]>();
  for await (const r of rows(zip, "stop_times.txt")) {
    if (!trips.has(r.trip_id)) continue;
    const list = stopTimes.get(r.trip_id) ?? [];
    list.push({ stop: r.stop_id, seq: Number(r.stop_sequence), t: seconds(r.departure_time || r.arrival_time) });
    stopTimes.set(r.trip_id, list);
  }

  const usedStops = new Set([...stopTimes.values()].flatMap((l) => l.map((s) => s.stop)));
  const platforms = new Map<string, { name: string; lat: number; lon: number }>();
  for await (const r of rows(zip, "stops.txt")) {
    if (usedStops.has(r.stop_id)) platforms.set(r.stop_id, { name: stationName(r.stop_name), lat: Number(r.stop_lat), lon: Number(r.stop_lon) });
  }

  // Group platforms into stations: same name, close together.
  const stations: { id: string; name: string; lat: number; lon: number; lines: Set<string>; n: number }[] = [];
  const stationOf = new Map<string, number>();
  for (const [stopId, p] of platforms) {
    let i = stations.findIndex((s) => s.name === p.name && km(s, p) < SAME_STATION_KM);
    if (i < 0) {
      i = stations.length;
      stations.push({ id: slug(p.name), name: p.name, lat: 0, lon: 0, lines: new Set(), n: 0 });
    }
    const s = stations[i];
    s.lat = (s.lat * s.n + p.lat) / (s.n + 1);
    s.lon = (s.lon * s.n + p.lon) / (s.n + 1);
    s.n++;
    stationOf.set(stopId, i);
  }
  // Two different stations sharing a name get distinct ids.
  const seen = new Map<string, number>();
  for (const s of stations) {
    const k = (seen.get(s.id) ?? 0) + 1;
    seen.set(s.id, k);
    if (k > 1) s.id = `${s.id}-${k}`;
  }

  const services = new Map<string, number[]>();
  for await (const r of rows(zip, "calendar_dates.txt")) {
    if (r.exception_type !== "1") continue;
    services.set(r.service_id, [...(services.get(r.service_id) ?? []), Number(r.date)]);
  }
  for await (const r of rows(zip, "calendar.txt")) {
    // calendar.txt is empty in this feed; supporting it would need weekday expansion.
    if (r.service_id) throw new Error("calendar.txt has rows; teach this script to expand them");
  }

  // Trips become (pattern, service, start): a pattern is a stop sequence with time offsets.
  const patterns: { route: string; headsign: string; stops: number[]; offsets: number[] }[] = [];
  const patternIndex = new Map<string, number>();
  const serviceIds = [...new Set([...trips.values()].map((t) => t.service))].filter((s) => services.has(s)).sort();
  const serviceIndex = new Map(serviceIds.map((s, i) => [s, i]));
  const tripRows: [number, number, number][] = [];
  for (const [tripId, list] of stopTimes) {
    const trip = trips.get(tripId)!;
    const svc = serviceIndex.get(trip.service);
    if (svc === undefined) continue;
    list.sort((a, b) => a.seq - b.seq);
    const start = list[0].t;
    const stops = list.map((s) => stationOf.get(s.stop)!);
    const offsets = list.map((s) => s.t - start);
    const key = `${trip.route}|${trip.headsign}|${stops.join(",")}|${offsets.join(",")}`;
    let p = patternIndex.get(key);
    if (p === undefined) {
      p = patterns.length;
      patterns.push({ route: trip.route, headsign: stationName(trip.headsign), stops, offsets });
      patternIndex.set(key, p);
    }
    for (const s of stops) stations[s].lines.add(trip.route);
    tripRows.push([p, svc, start]);
  }
  tripRows.sort((a, b) => a[2] - b[2]);

  const out = {
    source: "Comune di Milano open data, GTFS (AMAT/ATM)",
    feedVersion: feed.feed_version ?? null,
    validFrom: feed.feed_start_date ?? null,
    validUntil: feed.mm_end_date || feed.feed_end_date || null,
    stations: stations.map((s) => ({
      id: s.id,
      name: s.name,
      lat: Number(s.lat.toFixed(6)),
      lon: Number(s.lon.toFixed(6)),
      lines: [...s.lines].sort(),
    })),
    patterns,
    services: serviceIds.map((id) => services.get(id)!.sort()),
    trips: tripRows,
  };
  writeFileSync(OUT, JSON.stringify(out));
  console.log(
    `stations ${out.stations.length}, patterns ${patterns.length}, trips ${tripRows.length}, services ${serviceIds.length}, ` +
      `valid ${out.validFrom}–${out.validUntil} → ${OUT}`,
  );
}

if (process.argv[1]?.endsWith("milan-metro.ts")) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
