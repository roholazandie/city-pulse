import assert from "node:assert/strict";
import { test } from "node:test";
import { easter, isHoliday } from "@/shared/holidays";

test("Easter falls where the calendars say", () => {
  assert.deepEqual(easter(2026), [4, 5]);
  assert.deepEqual(easter(2027), [3, 28]);
  assert.deepEqual(easter(2025), [4, 20]);
});

test("US holidays, including the moving ones", () => {
  assert.equal(isHoliday("2026-12-27", "US"), true);
  assert.equal(isHoliday("2027-01-01", "US"), true);
  assert.equal(isHoliday("2026-11-26", "US"), true, "Thanksgiving");
  assert.equal(isHoliday("2026-11-27", "US"), true, "the Friday after");
  assert.equal(isHoliday("2026-05-25", "US"), true, "Memorial Day");
  assert.equal(isHoliday("2026-09-07", "US"), true, "Labor Day");
  assert.equal(isHoliday("2027-01-18", "US"), true, "MLK Day");
  assert.equal(isHoliday("2026-10-14", "US"), false);
  assert.equal(isHoliday("2027-01-05", "US"), false);
});

test("Italian holidays, Milan's patron saint and Ferragosto", () => {
  assert.equal(isHoliday("2027-01-05", "IT"), true);
  assert.equal(isHoliday("2027-03-29", "IT"), true, "Pasquetta");
  assert.equal(isHoliday("2026-12-07", "IT"), true, "Sant'Ambrogio");
  assert.equal(isHoliday("2026-08-14", "IT"), true);
  assert.equal(isHoliday("2026-11-26", "IT"), false);
});

test("the holidays in a stretch of days", async () => {
  const { holidaysBetween } = await import("@/shared/holidays");
  assert.deepEqual(holidaysBetween("2026-11-20", "2026-11-30", "US"), ["2026-11-26", "2026-11-27"]);
  assert.deepEqual(holidaysBetween("2026-10-01", "2026-10-31", "US"), []);
});
