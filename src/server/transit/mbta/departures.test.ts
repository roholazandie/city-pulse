import assert from "node:assert/strict";
import { test } from "node:test";
import { groupDepartures, serviceTime } from "./departures";
import type { Doc } from "./directions";

test("service time runs past midnight on the previous date", () => {
  assert.deepEqual(serviceTime(new Date("2026-12-12T03:15:00Z")), { date: "2026-12-11", hhmm: "22:15" });
  assert.deepEqual(serviceTime(new Date("2026-12-12T05:30:00Z")), { date: "2026-12-11", hhmm: "24:30" });
  assert.deepEqual(serviceTime(new Date("2026-12-12T09:05:00Z")), { date: "2026-12-12", hhmm: "04:05" });
});

test("groups departures by station, route and direction, earliest first", () => {
  const sched = (id: string, time: string, stop: string, route: string, trip: string) => ({
    id,
    type: "schedule",
    attributes: { departure_time: time } as never,
    relationships: { stop: { data: { id: stop } }, route: { data: { id: route } }, trip: { data: { id: trip } } },
  });
  const doc: Doc = {
    data: [
      sched("1", "2026-12-11T22:16:00-05:00", "70026", "Orange", "t-fh"),
      sched("2", "2026-12-11T22:09:00-05:00", "70026", "Orange", "t-fh"),
      sched("3", "2026-12-11T22:07:00-05:00", "70027", "Orange", "t-og"),
      sched("4", "2026-12-11T22:30:00-05:00", "70040", "Blue", "t-wd"),
      sched("5", "2026-12-11T22:31:00-05:00", "70026", "Orange", "t-x"),
    ],
    included: [
      { id: "70026", type: "stop", attributes: {}, relationships: { parent_station: { data: { id: "place-haecl" } } } },
      { id: "70027", type: "stop", attributes: {}, relationships: { parent_station: { data: { id: "place-haecl" } } } },
      { id: "70040", type: "stop", attributes: {}, relationships: { parent_station: { data: { id: "place-bomnl" } } } },
      { id: "t-fh", type: "trip", attributes: { headsign: "Forest Hills" } as never },
      { id: "t-og", type: "trip", attributes: { headsign: "Oak Grove" } as never },
      { id: "t-x", type: "trip", attributes: { headsign: "Forest Hills" } as never },
      { id: "Orange", type: "route", attributes: { type: 1, long_name: "Orange Line", color: "ED8B00" } as never },
    ],
  };
  const byStation = groupDepartures(doc, 2);
  const haymarket = byStation.get("place-haecl")!;
  assert.deepEqual(
    haymarket.map((r) => [r.name, r.headsign, r.color, r.times.length]),
    [
      ["Orange Line", "Oak Grove", "ED8B00", 1],
      ["Orange Line", "Forest Hills", "ED8B00", 2],
    ],
  );
  assert.equal(haymarket[1].times[0], "2026-12-12T03:09:00.000Z");
  assert.equal(byStation.get("place-bomnl")![0].name, "Blue", "unknown route falls back to its id");
  assert.equal(byStation.has("place-spmnl"), false);
});
