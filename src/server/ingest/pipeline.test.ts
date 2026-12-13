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

test("event links: ids, full URLs, and a record's link when the model gave none", async () => {
  const { resolveLink } = await import("./pipeline");
  const { recordsContent } = await import("./sources");
  const content = recordsContent([
    "Noemi in Milano | 2026-12-14T21:00 | | Teatro Arcimboldi | | https://allevents.in/milano/noemi/1001",
    "Ludovico Einaudi | 2026-12-14T20:30 | | Teatro degli Arcimboldi | | https://allevents.in/milano/einaudi/2002",
  ]);
  assert.equal(resolveLink("L1", "anything", content), "https://allevents.in/milano/einaudi/2002");
  assert.equal(resolveLink("[L0]", "anything", content), "https://allevents.in/milano/noemi/1001");
  assert.equal(resolveLink("https://example.com/e/1", "x", content), "https://example.com/e/1");
  assert.equal(resolveLink(null, "Noemi in Milano", content), "https://allevents.in/milano/noemi/1001", "matched back by title");
  assert.equal(resolveLink(null, "Ludovico Einaudi - Live", content), "https://allevents.in/milano/einaudi/2002");
  assert.equal(resolveLink(null, "Something else entirely", content), null, "no guessing");
  assert.equal(resolveLink(null, "Noemi in Milano", { text: "", links: ["https://x"] }), null, "page text has no titles to match");
});
