import assert from "node:assert/strict";
import { test } from "node:test";
import { lastServiceDate, timetableProvider, tripsBetween, zonedMidnight, type Timetable } from "./index";

const ROME = "Europe/Rome";

test("local midnight in Rome, across daylight saving", () => {
  assert.equal(new Date(zonedMidnight("2026-12-14", ROME)).toISOString(), "2026-12-13T23:00:00.000Z");
  assert.equal(new Date(zonedMidnight("2026-07-01", ROME)).toISOString(), "2026-06-30T22:00:00.000Z");
});

// Two stations on one line; trips run on Mondays only (Dec 14 and 21).
const TT: Timetable = {
  validUntil: "20261224",
  stations: [
    { id: "san-siro-stadio", name: "San Siro Stadio", lat: 45.476259, lon: 9.118315, lines: ["M5"] },
    { id: "lotto", name: "Lotto", lat: 45.479782, lon: 9.143669, lines: ["M5"] },
    { id: "bignami", name: "Bignami", lat: 45.5277, lon: 9.2149, lines: ["M5"] },
  ],
  patterns: [{ route: "M5", headsign: "Bignami", stops: [0, 1, 2], offsets: [0, 240, 1800] }],
  services: [[20261214, 20261221]],
  trips: [
    [0, 0, 22 * 3600 + 30 * 60], // 22:30
    [0, 0, 22 * 3600 + 40 * 60], // 22:40
    [0, 0, 24 * 3600 + 15 * 60], // 00:15 the next night, still Monday's service
  ],
};
const at = (iso: string) => Date.parse(iso);

test("expands only the trips running in the window, including ones after midnight", () => {
  const evening = tripsBetween(TT, at("2026-12-14T21:25:00Z"), at("2026-12-14T21:45:00Z"), ROME);
  assert.deepEqual(
    evening.map((t) => new Date(t.stops[0].time * 1000).toISOString()),
    ["2026-12-14T21:30:00.000Z", "2026-12-14T21:40:00.000Z"],
  );
  const late = tripsBetween(TT, at("2026-12-14T23:10:00Z"), at("2026-12-14T23:20:00Z"), ROME);
  assert.deepEqual(late.map((t) => t.tripId), ["20261214:2"], "00:15 Tuesday belongs to Monday's service");
  assert.equal(tripsBetween(TT, at("2026-12-15T21:25:00Z"), at("2026-12-15T21:45:00Z"), ROME).length, 0, "no Tuesday service");
  assert.equal(lastServiceDate(TT), "2026-12-21");
});

test("on the days clocks change, trips still leave at their timetable time", () => {
  // 08:00 on Sunday 28 March 2027 (clocks go forward at 02:00) is 06:00 UTC, and on Sunday
  // 31 October 2027 (back at 03:00) it is 07:00 UTC.
  const tt = (day: number): Timetable => ({ ...TT, services: [[day]], trips: [[0, 0, 8 * 3600]] });
  const spring = tripsBetween(tt(20270328), at("2027-03-28T05:00:00Z"), at("2027-03-28T07:00:00Z"), ROME);
  assert.equal(new Date(spring[0].stops[0].time * 1000).toISOString(), "2027-03-28T06:00:00.000Z");
  const autumn = tripsBetween(tt(20271031), at("2027-10-31T06:00:00Z"), at("2027-10-31T08:00:00Z"), ROME);
  assert.equal(new Date(autumn[0].stops[0].time * 1000).toISOString(), "2027-10-31T07:00:00.000Z");
});

test("the time zone passed in decides the service days, whatever the current city", () => {
  // Outside any city (Boston by default), a 05:40 Rome trip is still found.
  const early: Timetable = { ...TT, services: [[20261215]], trips: [[0, 0, 5 * 3600 + 40 * 60]] };
  assert.equal(tripsBetween(early, at("2026-12-15T04:30:00Z"), at("2026-12-15T05:00:00Z"), ROME).length, 1);
});

test("departures and rides from the timetable, in Milan's time", async () => {
  const { withCity } = await import("@/cities/server");
  const provider = timetableProvider(TT, (r) => ({ name: r, color: "A05EAA" }));
  const stadium = { id: "san-siro-stadio", name: "San Siro Stadio", lines: "M5", lat: 0, lon: 0 };
  const dep = await withCity("milan", () =>
    provider.departures([stadium], new Date("2026-12-14T21:25:00Z"), new Date("2026-12-14T21:45:00Z")),
  );
  assert.deepEqual(dep?.get("san-siro-stadio"), [
    { name: "M5", color: "A05EAA", headsign: "Bignami", times: ["2026-12-14T21:30:00.000Z", "2026-12-14T21:40:00.000Z"] },
  ]);
  // A timetable answers however far ahead you ask (unlike live-only feeds).
  const later = await withCity("milan", () =>
    provider.departures([stadium], new Date("2026-12-21T21:25:00Z"), new Date("2026-12-21T21:35:00Z")),
  );
  assert.equal(later?.get("san-siro-stadio")?.[0].times.length, 1);
  assert.deepEqual(await provider.fetchVehicles(), []);
  assert.deepEqual(await provider.fetchAlerts(), []);
  assert.deepEqual([...(await provider.fetchStopCoords(["lotto", "nope"])).keys()], ["lotto"]);
  assert.equal(provider.timetableEnds?.(), "2026-12-21");
});

test("the real Milan timetable: M1 from the Duomo straight to the fair, and M5 at San Siro", async () => {
  const metro = (await import("@/cities/milan/metro.json")).default as unknown as Timetable;
  const first = String(metro.services.flat().sort()[0]);
  const day = `${first.slice(0, 4)}-${first.slice(4, 6)}-${first.slice(6, 8)}`;
  const evening = zonedMidnight(day, ROME) + 20 * 3600_000; // 8 PM on the first service day
  const trips = tripsBetween(metro, evening, evening + 3600_000, ROME);
  assert.ok(trips.length > 50, "the metro runs every few minutes on five lines");
  const lines = new Set(trips.map((t) => t.routeId));
  assert.deepEqual([...lines].sort(), ["M1", "M2", "M3", "M4", "M5"]);
  const stops = (route: string) => new Set(trips.filter((t) => t.routeId === route).flatMap((t) => t.stops.map((s) => s.stopId)));
  assert.ok(stops("M1").has("duomo") && stops("M1").has("rho-fieramilano"));
  assert.ok(stops("M5").has("san-siro-stadio"));
});
