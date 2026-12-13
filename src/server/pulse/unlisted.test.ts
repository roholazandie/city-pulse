import assert from "node:assert/strict";
import { test } from "node:test";
import type { Surge } from "@/server/pulse/score";
import { countRepeats, findPatterns, isUnexplained, parseVerdict, slotHour } from "@/server/pulse/unlisted";

const surge = (over: Partial<Surge> = {}): Surge => ({
  id: "7059:-8862",
  kind: "arrivals",
  place: "Central Square",
  lat: 42.365,
  lon: -71.103,
  score: 3,
  confidence: "baseline",
  reasons: ["+9 bikes in the last 30 min"],
  alerts: [],
  events: [],
  ...over,
});

test("only trusted, arriving surges with nothing nearby count as unexplained", () => {
  assert.equal(isUnexplained(surge()), true);
  assert.equal(isUnexplained(surge({ confidence: "learning" })), false);
  assert.equal(isUnexplained(surge({ kind: "exodus" })), false);
  assert.equal(isUnexplained(surge({ alerts: [{ header: "Detour", label: null, endsAt: null }] })), false);
});

test("reads the detective's verdict lines, including markdown bold and NONE", () => {
  const found = parseVerdict(`I searched and found a rally.

**CAUSE:** Climate rally at City Hall Plaza
DETAIL: A few thousand people marched from the Common.
SOURCE: https://www.boston.com/news/rally`);
  assert.deepEqual(found, {
    cause: "Climate rally at City Hall Plaza",
    detail: "A few thousand people marched from the Common.",
    sourceUrl: "https://www.boston.com/news/rally",
  });

  assert.deepEqual(parseVerdict("Nothing obvious.\nCAUSE: NONE\nDETAIL: NONE\nSOURCE: NONE"), {
    cause: null,
    detail: null,
    sourceUrl: null,
  });
  // A source that isn't a plain web link is dropped, not shown as a link.
  assert.equal(parseVerdict("CAUSE: Street fair\nDETAIL: x\nSOURCE: javascript:alert(1)").sourceUrl, null);
  assert.deepEqual(parseVerdict("no structured lines at all"), { cause: null, detail: null, sourceUrl: null });
});

test("repeats count earlier dates on the same weekday within an hour", () => {
  const at = (date: string, slot: number, cell = "a") => ({ cell, dow: 4, slot, date });
  const rows = [at("2026-11-19", 42), at("2026-11-26", 43), at("2026-11-26", 41), at("2026-12-03", 46), at("2026-12-03", 42, "b")];
  assert.equal(countRepeats(rows, at("2026-12-10", 42)), 2);
  // Later dates don't count as earlier repeats.
  assert.equal(countRepeats(rows, at("2026-11-19", 42)), 0);
});

test("a place busy on three Thursdays around 9 PM is a pattern", () => {
  const row = (date: string, slot: number, cause: string | null = null) => ({
    cell: "a",
    place: "Central Square",
    lat: 42.365,
    lon: -71.103,
    dow: 4,
    slot,
    date,
    cause,
  });
  const patterns = findPatterns([
    row("2026-12-10", 42, "Open mic night"),
    row("2026-12-03", 42),
    row("2026-11-26", 43),
    row("2026-11-26", 42),
    { ...row("2026-12-05", 42), dow: 6 },
  ]);
  assert.equal(patterns.length, 1);
  assert.deepEqual(patterns[0], {
    place: "Central Square",
    lat: 42.365,
    lon: -71.103,
    when: "Thursdays around 9 PM",
    dates: 3,
    cause: "Open mic night",
  });
});

test("slot hours read like a clock", () => {
  assert.equal(slotHour(0), "12 AM");
  assert.equal(slotHour(25), "1 PM");
  assert.equal(slotHour(42), "9 PM");
  assert.equal(slotHour(47), "12 AM");
});
