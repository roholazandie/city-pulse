import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";

withTempDb();

test("the concurrency gate never runs more than its limit, even under churn", async () => {
  const { gate } = await import("./pipeline");
  const run = gate(3);
  let active = 0;
  let peak = 0;
  await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((ok) => setTimeout(ok, (i * 7) % 5));
        active--;
      }),
    ),
  );
  assert.equal(peak, 3);
});

test("a matinee and an evening show of the same title get different ids", async () => {
  const { eventId } = await import("./pipeline");
  const { titleTokens } = await import("./match");
  const tokens = titleTokens("A Christmas Carol");
  const matinee = eventId("2026-12-13", new Date("2026-12-13T19:00:00Z"), false, tokens);
  const evening = eventId("2026-12-13", new Date("2026-12-14T01:00:00Z"), false, tokens);
  assert.notEqual(matinee, evening);
  assert.equal(matinee, eventId("2026-12-13", new Date("2026-12-13T19:00:00Z"), false, titleTokens("Christmas Carol, A")));
});
