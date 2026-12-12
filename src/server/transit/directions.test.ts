import assert from "node:assert/strict";
import { test } from "node:test";
import { catchableDepartures, rankTrips, type Doc, type Resource } from "./directions";

// Copley to North Station, with a Green Line E train and a bus in the predictions.
const now = Date.parse("2026-12-12T21:00:00Z");
const from = { lat: 42.3497, lon: -71.0776 };
const to = { lat: 42.3662, lon: -71.0621 };
const at = (min: number) => new Date(now + min * 60_000).toISOString();
const res = (type: string, id: string, attributes: object, rel: Record<string, string> = {}): Resource => ({
  id,
  type,
  attributes: attributes as Record<string, never>,
  relationships: Object.fromEntries(Object.entries(rel).map(([k, v]) => [k, { data: { id: v } }])),
});

const predictions: Doc = {
  data: [
    res("prediction", "p0", { departure_time: at(0), stop_sequence: 5 }, { stop: "copley", route: "Green-E", trip: "t0" }), // can't make it
    res("prediction", "p1", { departure_time: at(4), stop_sequence: 5 }, { stop: "copley", route: "Green-E", trip: "t1" }),
    res("prediction", "p2", { departure_time: at(6), stop_sequence: 5 }, { stop: "copley", route: "Green-E", trip: "t2" }), // same route+stop: skipped
    res("prediction", "p3", { departure_time: at(5), stop_sequence: 3 }, { stop: "bus-stop", route: "39", trip: "t3" }),
    res("prediction", "p4", { departure_time: at(90), stop_sequence: 1 }, { stop: "copley", route: "Orange", trip: "t4" }), // too far ahead
  ],
  included: [
    res("stop", "copley", { name: "Copley", latitude: 42.3499, longitude: -71.0774 }),
    res("stop", "bus-stop", { name: "Huntington Ave", latitude: 42.3492, longitude: -71.0779 }),
    res("route", "Green-E", { type: 0, short_name: "E", long_name: "Green Line E", color: "00843D" }),
    res("route", "39", { type: 3, short_name: "39", long_name: "Forest Hills - Back Bay", color: "FFC72C" }),
  ],
};

test("keeps the first catchable departure per route and stop", () => {
  const deps = catchableDepartures(predictions, from, now);
  assert.deepEqual(
    deps.map((d) => d.trip),
    ["t1", "t3"],
  );
  assert.ok(deps.every((d) => d.walkTo >= 1));
});

test("ranks trips that actually reach the destination, best arrival per route", () => {
  const deps = catchableDepartures(predictions, from, now);
  const destStops = new Map([["north-station", res("stop", "north-station", { name: "North Station", latitude: 42.3655, longitude: -71.0613 })]]);
  const schedules: Doc = {
    data: [
      res("schedule", "s1", { departure_time: at(4), stop_sequence: 5 }, { trip: "t1", stop: "copley" }),
      res("schedule", "s2", { arrival_time: at(19), stop_sequence: 12 }, { trip: "t1", stop: "north-station" }),
      // The bus never reaches a stop near the destination.
      res("schedule", "s3", { departure_time: at(5), stop_sequence: 3 }, { trip: "t3", stop: "bus-stop" }),
    ],
  };
  const routes = new Map((predictions.included ?? []).filter((r) => r.type === "route").map((r) => [r.id, r]));
  const options = rankTrips(deps, routes, destStops, schedules, to, now, 36);
  assert.equal(options.length, 1);
  assert.equal(options[0].name, "Green Line E");
  assert.equal(options[0].rideMin, 15);
  assert.equal(options[0].fromStop, "Copley");
  assert.equal(options[0].toStop, "North Station");
  // Walking (5 minutes) beats every ride, so nothing is offered.
  assert.deepEqual(rankTrips(deps, routes, destStops, schedules, to, now, 5), []);
});
