import assert from "node:assert/strict";
import { test } from "node:test";
import { cityHour, cityTime, longDay } from "./time";

test("formats in Boston time regardless of the server's zone", () => {
  assert.equal(cityTime("2026-12-13T00:30:00Z"), "7:30 PM");
  assert.equal(cityTime("2026-07-04T01:00:00Z"), "9:00 PM");
  assert.equal(cityHour(new Date("2026-12-13T04:59:00Z")), 23);
  assert.equal(longDay("2026-12-13"), "Sunday, December 13");
});

test("calendar days step cleanly across daylight saving changes", async () => {
  const { addDays, isIsoDate } = await import("./time");
  assert.deepEqual([0, 1, 2].map((n) => addDays("2026-03-07", n)), ["2026-03-07", "2026-03-08", "2026-03-09"]);
  assert.deepEqual([0, 1].map((n) => addDays("2026-10-31", n)), ["2026-10-31", "2026-11-01"]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(isIsoDate("2026-02-28"), true);
  assert.equal(isIsoDate("2026-02-31"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("tomorrow"), false);
});

test("listed times are read as the city's wall clock, whatever offset the model guessed", async () => {
  const { cityInstant } = await import("@/shared/time");
  const { withCity } = await import("@/cities/server");
  // No offset: Boston evening, not 8 PM UTC.
  assert.equal(cityInstant("2026-12-27T20:00")?.toISOString(), "2026-12-28T01:00:00.000Z");
  // A wrong winter offset on a summer date is ignored: 7:30 PM EDT.
  assert.equal(cityInstant("2027-03-20T19:30:00-05:00")?.toISOString(), "2027-03-20T23:30:00.000Z");
  // All-day: local midnight, not UTC midnight (which is the evening before in Boston).
  assert.equal(cityInstant("2026-12-27")?.toISOString(), "2026-12-27T05:00:00.000Z");
  // Z means UTC.
  assert.equal(cityInstant("2026-12-27T20:00:00Z")?.toISOString(), "2026-12-27T20:00:00.000Z");
  assert.equal(cityInstant("tonight"), null);
  // Milan, the day clocks go forward: 8 AM CEST.
  assert.equal(withCity("milan", () => cityInstant("2027-03-28T08:00"))?.toISOString(), "2027-03-28T06:00:00.000Z");
});
