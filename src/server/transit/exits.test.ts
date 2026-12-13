import assert from "node:assert/strict";
import { test } from "node:test";
import type { PulseEvent } from "@/server/events/store";
import type { Surge } from "@/server/pulse/score";
import { estimateEnd, findExits, venueFor } from "@/server/transit/exits";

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

test("tomorrow morning's show doesn't appear late tonight, but a show just after midnight does", () => {
  const morning = event({ start: "2026-12-12T13:00:00.000Z" }); // 8 AM Saturday
  assert.equal(findExits([morning], new Date("2026-12-12T03:30:00Z")).length, 0, "10:30 PM Friday");
  assert.equal(findExits([morning], new Date("2026-12-12T11:00:00Z")).length, 1, "6 AM Saturday");
  const late = event({ start: "2026-12-12T05:30:00.000Z" }); // 12:30 AM Saturday
  assert.equal(findExits([late], new Date("2026-12-12T04:00:00Z")).length, 1, "11 PM Friday");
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
