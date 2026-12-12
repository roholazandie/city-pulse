import assert from "node:assert/strict";
import { test } from "node:test";
import { nameVariants, venueKey } from "@/server/ingest/geocode";

test("splits 'X at the Y' and segments, specific pieces first", () => {
  assert.deepEqual(nameVariants("Shubert Theatre at the Boch Center"), [
    "Shubert Theatre at the Boch Center",
    "Shubert Theatre",
    "Boch Center",
  ]);
  assert.deepEqual(nameVariants("Main Stage, City Winery Boston"), ["Main Stage, City Winery Boston", "City Winery Boston", "Main Stage"]);
});

test("drops names too vague to place", () => {
  assert.deepEqual(nameVariants("Boston"), []);
  assert.deepEqual(nameVariants("Online"), []);
});

test("venue keys prefer the address and normalize punctuation", () => {
  assert.equal(venueKey("NEC's Jordan Hall", null), "nec s jordan hall");
  assert.equal(venueKey("Trinity Church", "206 Clarendon St."), "206 clarendon st");
  assert.equal(venueKey(null, null), null);
});
