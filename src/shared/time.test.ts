import assert from "node:assert/strict";
import { test } from "node:test";
import { bostonHour, bostonTime, longDay } from "./time";

test("formats in Boston time regardless of the server's zone", () => {
  assert.equal(bostonTime("2026-12-13T00:30:00Z"), "7:30 PM");
  assert.equal(bostonTime("2026-07-04T01:00:00Z"), "9:00 PM");
  assert.equal(bostonHour(new Date("2026-12-13T04:59:00Z")), 23);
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
