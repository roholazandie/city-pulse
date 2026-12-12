import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// An embedded Postgres in a temp folder; never the real database.
const dir = mkdtempSync(join(tmpdir(), "pulse-test-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
after(() => rmSync(dir, { recursive: true, force: true }));

test("folded baselines match the samples' mean and spread, and fold only once", async () => {
  const { getDb } = await import("@/server/db/client");
  const { foldPending, readBaselines } = await import("@/server/pulse/baseline");
  const db = await getDb();

  const fills = [0.2, 0.4, 0.3, 0.5, 0.6, 0.35, 0.45, 0.25, 0.55, 0.4];
  const loads = [0, 1, 2, 0, 1, 3, 0, 2, 1, 0];
  const flows = [1, 3, -2, 0, 4, 2, 1, -1, 2, 0];
  for (let i = 0; i < fills.length; i++) {
    // Saturdays, 3:00 and 3:10 PM, five different weeks, all older than the 2-hour delay.
    const ts = new Date(Date.UTC(2026, 10, 7 + 7 * Math.floor(i / 2), 20, i % 2 ? 10 : 0));
    await db.query("insert into collections (ts, slot, dow, sources) values ($1, 30, 6, '{}'::jsonb)", [ts]);
    await db.query(
      `insert into cell_metrics (ts, cell, slot, weekend, bikes, capacity, stations, vehicles, load, flow)
       values ($1, '7000:-8800', 30, true, $2, 100, 3, 1, $3, $4)`,
      [ts, Math.round(fills[i] * 100), loads[i], flows[i]],
    );
  }

  assert.equal(await foldPending(db), 10);
  assert.equal(await foldPending(db), 0);

  const [b] = await readBaselines(db, true, [29, 30, 31]);
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const sd = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
  const close = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-4, `${a} vs ${b}`);

  assert.equal(b.n, 10);
  assert.equal(b.days, 5);
  close(b.fill_mean, mean(fills));
  close(b.fill_sd, sd(fills));
  close(b.load_mean, mean(loads));
  close(b.load_sd, sd(loads));
  close(b.flow_mean, mean(flows));
  close(b.flow_sd, sd(flows));
});
