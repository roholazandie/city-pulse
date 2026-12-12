import assert from "node:assert/strict";
import { test } from "node:test";
import { cellSteps, MAX_STEP_GAP_MIN, STATION_STEP_CAP, windowFlow } from "./flow";

const at = (min: number) => new Date(Date.UTC(2026, 11, 12, 20, min));
const prev = (entries: [string, number, number][]) =>
  new Map(entries.map(([id, bikes, min]) => [id, { bikes, ts: at(min) }]));

test("sums each station's change into its cell", () => {
  const steps = cellSteps(
    [
      { id: "a", cell: "x", bikes: 6 },
      { id: "b", cell: "x", bikes: 3 },
      { id: "c", cell: "y", bikes: 1 },
    ],
    prev([
      ["a", 4, 0],
      ["b", 2, 0],
      ["c", 2, 0],
    ]),
    at(10),
  );
  assert.equal(steps.get("x"), 3);
  assert.equal(steps.get("y"), -1);
});

test("a rebalancing truck at one station is clipped even in a busy multi-station cell", () => {
  // Six stations share the cell; a truck drops 16 bikes at one of them, the others are quiet.
  const stations = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, cell: "x", bikes: i === 0 ? 20 : 5 }));
  const before = prev(stations.map((s, i) => [s.id, i === 0 ? 4 : 5, 0]));
  assert.equal(cellSteps(stations, before, at(10)).get("x"), STATION_STEP_CAP);
});

test("stale or missing previous counts don't count as flow", () => {
  const steps = cellSteps(
    [
      { id: "a", cell: "x", bikes: 9 },
      { id: "new", cell: "z", bikes: 9 },
    ],
    prev([["a", 1, 0]]),
    at(MAX_STEP_GAP_MIN + 1),
  );
  assert.equal(steps.get("x"), null);
  assert.equal(steps.get("z"), null);
});

test("window flow sums the last half hour and needs enough time covered", () => {
  const now = at(40);
  assert.equal(
    windowFlow(
      [
        { ts: at(20), step: 2 },
        { ts: at(30), step: 3 },
        { ts: now, step: 1 },
        { ts: at(5), step: 50 }, // older than 30 minutes: ignored
      ],
      now,
    ),
    6,
  );
  // Two snapshots four minutes apart don't say anything about a half hour.
  assert.equal(
    windowFlow(
      [
        { ts: at(36), step: 3 },
        { ts: now, step: 2 },
      ],
      now,
    ),
    null,
  );
  assert.equal(windowFlow([{ ts: now, step: 2 }], now), null);
});
