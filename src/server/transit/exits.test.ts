import assert from "node:assert/strict";
import { test } from "node:test";
import type { PulseEvent } from "@/server/events/store";
import type { Surge } from "@/server/pulse/score";
import { estimateEnd, findExits, groupDepartures, serviceTime, venueFor } from "@/server/transit/exits";
import type { Doc } from "@/server/transit/directions";

const event = (over: Partial<PulseEvent> = {}): PulseEvent => ({
  id: "celtics",
  name: "Celtics vs. Knicks",
  start: "2026-12-12T00:30:00.000Z", // 7:30 PM Boston
  end: null,
  allDay: false,
  venue: "TD Garden",
  address: null,
  neighborhood: "West End",
  lat: null,
  lon: null,
  url: null,
  price: "paid",
  category: "sports",
  interest: 8,
  why: null,
  sources: [],
  pickRank: null,
  ...over,
});

test("finds the venue by name, or by standing right next to it", () => {
  assert.equal(venueFor(event())?.name, "TD Garden");
  assert.equal(venueFor(event({ venue: "Fenway Park - Gate A" }))?.name, "Fenway Park");
  assert.equal(venueFor(event({ venue: null, lat: 42.3661, lon: -71.0622 }))?.name, "TD Garden");
  // A named hall next door isn't the arena.
  assert.equal(venueFor(event({ venue: "New England Conservatory - Brown Hall", lat: 42.3412, lon: -71.0849 })), null);
  assert.equal(venueFor(event({ venue: "Wally's Cafe", lat: 42.343, lon: -71.08 })), null);
});

test("estimates the end from the kind of event when none is listed", () => {
  assert.deepEqual(estimateEnd(event()), { endsAt: new Date("2026-12-12T03:15:00.000Z"), estimated: true });
  assert.deepEqual(estimateEnd(event({ end: "2026-12-12T03:00:00.000Z" })), {
    endsAt: new Date("2026-12-12T03:00:00.000Z"),
    estimated: false,
  });
});

test("a listed end days away is a run's last date, not tonight's end", () => {
  assert.deepEqual(estimateEnd(event({ category: "theater", end: "2026-12-14T04:59:00.000Z" })), {
    endsAt: new Date("2026-12-12T03:00:00.000Z"),
    estimated: true,
  });
});

test("tomorrow's matinee doesn't show up late tonight", () => {
  const matinee = event({ start: "2026-12-12T18:00:00.000Z" }); // 1 PM Saturday
  assert.equal(findExits([matinee], new Date("2026-12-12T04:00:00Z")).length, 0, "11 PM Friday");
  assert.equal(findExits([matinee], new Date("2026-12-12T14:00:00Z")).length, 1, "9 AM Saturday");
});

test("advice appears the afternoon before and disappears once the station clears", () => {
  const plan = (iso: string) => findExits([event()], new Date(iso));
  assert.equal(plan("2026-12-11T13:00:00Z").length, 0, "too early: more than 10 hours ahead");
  const [x] = plan("2026-12-11T20:00:00Z");
  assert.equal(x.main.name, "North Station");
  assert.equal(x.alternatives[0].name, "Haymarket");
  assert.ok(x.alternatives[0].walkMin <= 8);
  assert.equal(x.clearsAt, "2026-12-12T03:50:00.000Z");
  assert.equal(plan("2026-12-12T03:51:00Z").length, 0, "station has cleared");
});

test("one plan per venue, skipping all-day and non-crowd events", () => {
  const exits = findExits(
    [
      event(),
      event({ id: "dup", name: "Boston Celtics v New York Knicks", end: "2026-12-12T03:00:00.000Z" }),
      event({ id: "tour", name: "Fenway Park Tour", venue: "Fenway Park", category: "outdoors" }),
      event({ id: "market", name: "Holiday market", venue: "TD Garden", allDay: true }),
    ],
    new Date("2026-12-11T23:00:00Z"),
  );
  assert.deepEqual(
    exits.map((x) => x.eventId),
    ["dup"],
  );
});

test("flags a main station that's already surging", () => {
  const surge = { kind: "crowding", lat: 42.3657, lon: -71.0612 } as Surge;
  const [x] = findExits([event()], new Date("2026-12-12T02:00:00Z"), [surge]);
  assert.equal(x.busyNow, true);
});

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
  const stations = [
    { id: "place-haecl", name: "Haymarket", lines: "Orange, Green", lat: 0, lon: 0, walkMin: 5 },
    { id: "place-bomnl", name: "Bowdoin", lines: "Blue", lat: 0, lon: 0, walkMin: 6 },
    { id: "place-spmnl", name: "Science Park/West End", lines: "Green", lat: 0, lon: 0, walkMin: 6 },
  ];
  const [haymarket, bowdoin, sciencePark] = groupDepartures(doc, stations, 2);
  assert.deepEqual(
    haymarket.routes.map((r) => [r.name, r.headsign, r.color, r.times.length]),
    [
      ["Orange Line", "Oak Grove", "ED8B00", 1],
      ["Orange Line", "Forest Hills", "ED8B00", 2],
    ],
  );
  assert.equal(haymarket.routes[1].times[0], "2026-12-12T03:09:00.000Z");
  assert.equal(bowdoin.routes[0].name, "Blue", "unknown route falls back to its id");
  assert.deepEqual(sciencePark.routes, []);
});
