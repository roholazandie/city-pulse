import assert from "node:assert/strict";
import { test } from "node:test";
import { clockTime, dayIndex, sessionTime } from "@/shared/places";

test("reads weekdays and clock times the way people write them", () => {
  assert.equal(dayIndex("Mon"), 1);
  assert.equal(dayIndex("Thursdays"), 4);
  assert.equal(dayIndex("sunday"), 0);
  assert.equal(dayIndex("weekly"), null);
  assert.equal(clockTime("18:30"), "18:30");
  assert.equal(clockTime("6:30 PM"), "18:30");
  assert.equal(clockTime("7pm"), "19:00");
  assert.equal(clockTime("12 a.m."), "00:00");
  assert.equal(clockTime("late"), null);
  assert.equal(clockTime("25:00"), null);
  assert.equal(sessionTime("18:30"), "6:30 PM");
  assert.equal(sessionTime("09:00"), "9 AM");
});
