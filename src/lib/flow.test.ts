import assert from "node:assert/strict";
import { test } from "node:test";
import { netFlow } from "./flow";

test("sums steady arrivals", () => {
  assert.equal(netFlow([10, 12, 15, 17], 2), 7);
});

test("clips a rebalancing truck to a few bikes per station", () => {
  // One station, a truck drops 15 bikes in one step: counts as +3, like a busy few minutes.
  assert.equal(netFlow([4, 19], 1), 3);
  // Two stations: the cap scales to 6 per step.
  assert.equal(netFlow([4, 24, 25], 2), 7);
});

test("clips departures symmetrically", () => {
  assert.equal(netFlow([20, 2], 1), -3);
});

test("needs at least two snapshots and a station", () => {
  assert.equal(netFlow([5], 1), null);
  assert.equal(netFlow([5, 6], 0), null);
});
