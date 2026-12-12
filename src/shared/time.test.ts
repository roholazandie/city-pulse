import assert from "node:assert/strict";
import { test } from "node:test";
import { bostonHour, bostonTime, longDay } from "./time";

test("formats in Boston time regardless of the server's zone", () => {
  assert.equal(bostonTime("2026-12-13T00:30:00Z"), "7:30 PM");
  assert.equal(bostonTime("2026-07-04T01:00:00Z"), "9:00 PM");
  assert.equal(bostonHour(new Date("2026-12-13T04:59:00Z")), 23);
  assert.equal(longDay("2026-12-13"), "Sunday, December 13");
});
