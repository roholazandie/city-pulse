import assert from "node:assert/strict";
import { test } from "node:test";
import type { Baseline } from "./baseline";
import { addAlertSurges, cellSurge, finishSurges, scoreCell, type AlertRow, type CellNow, type Surge } from "./score";

const cell = (over: Partial<CellNow> = {}): CellNow => ({
  cell: "7059:-8883",
  bikes: 20,
  capacity: 40,
  stations: 3,
  vehicles: 2,
  load: 0,
  flow: 0,
  ...over,
});
const base = (over: Partial<Baseline> = {}): Baseline => ({
  cell: "7059:-8883",
  n: 30,
  days: 10,
  fill_mean: 0.5,
  fill_sd: 0.1,
  load_mean: 1,
  load_sd: 1,
  flow_mean: 0,
  flow_sd: 2,
  flow_n: 30,
  ...over,
});

test("a typical cell isn't a surge", () => {
  assert.equal(scoreCell(cell(), base()).surge, null);
});

test("bikes flowing in faster than usual means people arriving", () => {
  const { surge } = scoreCell(cell({ flow: 9 }), base());
  assert.equal(surge?.kind, "arrivals");
  assert.equal(surge?.confidence, "baseline");
  assert.match(surge!.reasons[0], /\+9 bikes in the last 30 min vs \+0 usual/);
});

test("a handful of extra bikes isn't a crowd, even when unusual", () => {
  assert.equal(scoreCell(cell({ flow: 3 }), base({ flow_sd: 0.5 })).surge, null);
});

test("packed transit wins over arrivals when it's the stronger signal", () => {
  const { surge } = scoreCell(cell({ flow: 5, load: 9 }), base());
  assert.equal(surge?.kind, "crowding");
  assert.equal(surge?.reasons.length, 2);
});

test("bikes draining away means people leaving", () => {
  assert.equal(scoreCell(cell({ flow: -8 }), base()).surge?.kind, "exodus");
});

test("without a trusted baseline only obvious hotspots show, marked as learning", () => {
  assert.equal(scoreCell(cell({ bikes: 38 }), base({ n: 2 })).surge?.confidence, "learning");
  assert.equal(scoreCell(cell({ bikes: 38 }), undefined).surge?.kind, "busy");
  assert.equal(scoreCell(cell({ bikes: 20 }), undefined).surge, null);
});

const alert = (over: Partial<AlertRow>): AlertRow => ({
  id: "a1",
  cause: "SPECIAL_EVENT",
  header: "SL4 detoured",
  label: "National Jacky Liang Day",
  lat: 42.351,
  lon: -71.0625,
  severity: 7,
  ends_at: null,
  ...over,
});

test("an event alert near a cell surge strengthens it; one elsewhere becomes its own surge", () => {
  const surges: Surge[] = [cellSurge("7059:-8883", { kind: "busy", score: 1.5, confidence: "learning", reasons: ["x"] })];
  const near = surges[0];
  addAlertSurges(surges, [
    alert({ lat: near.lat, lon: near.lon }),
    alert({ id: "r1", cause: "ROAD_EVENT", label: "parade", lat: 42.3647, lon: -71.0542 }),
  ]);
  assert.equal(surges.length, 2);
  assert.equal(near.score, 2.5);
  assert.match(near.reasons.at(-1)!, /MBTA changed service for National Jacky Liang Day/);
  assert.equal(surges[1].kind, "event");
  assert.match(surges[1].reasons[0], /Road closed for parade/);
});

test("ranking favors nearby surges, and neighbors with the same place name merge", () => {
  const far = cellSurge("7056:-8885", { kind: "busy", score: 3, confidence: "learning", reasons: ["far"] });
  const close = cellSurge("7059:-8883", { kind: "busy", score: 2, confidence: "learning", reasons: ["close"] });
  const twin = { ...cellSurge("7059:-8883", { kind: "busy", score: 1, confidence: "learning", reasons: ["twin"] }), id: "twin" };
  const ranked = finishSurges([far, close, twin], [], new Date(), { lat: close.lat, lon: close.lon });
  assert.equal(ranked[0].id, close.id);
  assert.deepEqual(ranked[0].reasons, ["close", "twin"]);
});

test("an alert without a parsed reason reads as a plain phrase, never an id", () => {
  const surges: Surge[] = [];
  addAlertSurges(surges, [alert({ id: "612345", label: null, cause: "POLICE_ACTIVITY" })]);
  assert.equal(surges[0].reasons[0], "MBTA changed service nearby");
  assert.doesNotMatch(surges[0].reasons[0], /612345/);
});
