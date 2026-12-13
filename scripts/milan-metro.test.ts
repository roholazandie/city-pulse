import assert from "node:assert/strict";
import { test } from "node:test";
import { csvLine, stationName } from "./milan-metro";

test("CSV lines keep quoted commas and doubled quotes", () => {
  assert.deepEqual(csvLine('"B201","via alberelle, 102 (rozzano)","",3'), ["B201", "via alberelle, 102 (rozzano)", "", "3"]);
  assert.deepEqual(csvLine('"say ""ciao""",x'), ['say "ciao"', "x"]);
});

test("station names read like signs", () => {
  assert.equal(stationName("SAN SIRO STADIO"), "San Siro Stadio");
  assert.equal(stationName("duomo m1 m3"), "Duomo");
  assert.equal(stationName("CENTRALE FS"), "Centrale FS");
  assert.equal(stationName("CA' GRANDA"), "Ca' Granda");
  assert.equal(stationName("QT8"), "QT8");
});
