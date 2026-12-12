import assert from "node:assert/strict";
import { test } from "node:test";
import { cellCenter, cellOf, distanceKm, localDate, localSlot } from "@/shared/geo";

test("a cell's center falls inside the cell", () => {
  for (const [lat, lon] of [
    [42.3555, -71.0605],
    [42.3736, -71.119],
    [42.2871, -71.129],
  ]) {
    const cell = cellOf(lat, lon);
    const c = cellCenter(cell);
    assert.equal(cellOf(c.lat, c.lon), cell);
    assert.ok(distanceKm({ lat, lon }, c) < 0.5);
  }
});

test("distance between Park Street and Harvard is about 5 km", () => {
  const d = distanceKm({ lat: 42.3564, lon: -71.0624 }, { lat: 42.3736, lon: -71.119 });
  assert.ok(d > 4.8 && d < 5.3, `got ${d}`);
});

test("half-hour slots use Boston time across daylight saving", () => {
  // Saturday 2:38 PM EST.
  assert.deepEqual(localSlot(new Date("2026-12-12T19:38:00Z")), { slot: 29, dow: 6, weekend: true });
  // Wednesday noon EDT.
  assert.deepEqual(localSlot(new Date("2026-07-15T16:00:00Z")), { slot: 24, dow: 3, weekend: false });
});

test("local dates roll over at Boston midnight, not UTC midnight", () => {
  assert.equal(localDate(new Date("2026-12-13T03:00:00Z")), "2026-12-12");
  assert.equal(localDate(new Date("2026-12-13T05:30:00Z")), "2026-12-13");
});
