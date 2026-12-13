import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeTripUpdates, encodeTripUpdates, type TripUpdate } from "./gtfs-rt";

test("decodes trip updates, including large timestamps and unknown fields", () => {
  const trips: TripUpdate[] = [
    { tripId: "131800_A..N85X003", routeId: "A", stops: [{ stopId: "A15N", time: 1797135468 }, { stopId: "A12N", time: 1797135768 }] },
    { tripId: "t2", routeId: "7", stops: [{ stopId: "702S", time: 4102444800 }] },
  ];
  const buf = encodeTripUpdates(trips);
  assert.deepEqual(decodeTripUpdates(buf), trips);

  // A feed header (field 1: version "2.0" plus a fixed64) and an entity holding only an id
  // and a fixed32 are skipped.
  const headerBody = [0x0a, 0x03, 0x32, 0x2e, 0x30, 0x21, 1, 2, 3, 4, 5, 6, 7, 8];
  const header = [0x0a, headerBody.length, ...headerBody];
  const entityExtra = [0x12, 0x07, 0x0a, 0x00, 0x2d, 1, 2, 3, 4];
  const withExtras = Uint8Array.from([...header, ...entityExtra, ...buf]);
  assert.deepEqual(decodeTripUpdates(withExtras), trips);
});

test("a truncated feed fails loudly instead of returning half a timetable", () => {
  const buf = encodeTripUpdates([{ tripId: "t", routeId: "1", stops: [{ stopId: "127N", time: 1797135468 }] }]);
  assert.throws(() => decodeTripUpdates(buf.subarray(0, buf.length - 3)), /truncated/);
});
