import "server-only";
import { pgArray, type Db } from "@/server/db/client";
import { currentCity } from "@/cities";
import { localDate } from "@/shared/geo";
import { isHoliday } from "@/shared/holidays";

/**
 * Running baselines per cell, weekday/weekend and half-hour slot, kept as exponentially
 * weighted mean and variance. The table has a fixed size (cells x 2 x 48), so history
 * costs nothing as it grows, and raw snapshots only need to be kept for a few days.
 *
 * A snapshot is folded in once it's 2 hours old, so a surge happening now never
 * dilutes the baseline it's compared against. Holiday snapshots are skipped.
 */

/** Window in samples: roughly 4-10 weeks of history per slot, then older samples fade out. */
const WINDOW = 60;
const FOLD_DELAY = "2 hours";
const MAX_FOLDS_PER_RUN = 24;

export interface Baseline {
  cell: string;
  n: number;
  days: number;
  fill_mean: number | null;
  fill_sd: number | null;
  load_mean: number;
  load_sd: number | null;
  flow_mean: number | null;
  flow_sd: number | null;
  flow_n: number;
}

export async function foldPending(db: Db): Promise<number> {
  const pending = await db.query<{ ts: Date }>(
    `select ts from collections where not folded and ts < now() - interval '${FOLD_DELAY}' order by ts limit ${MAX_FOLDS_PER_RUN}`,
  );
  const { country } = currentCity();
  for (const { ts } of pending) {
    const at = new Date(ts);
    // Holidays would teach the baselines that the city is always half empty (or packed).
    if (isHoliday(localDate(at), country)) {
      await db.query("update collections set folded = true where ts = $1", [at]);
      continue;
    }
    // Welford-style update with weight 1/min(n+1, WINDOW): an exact mean until the window
    // fills, then an exponential moving average. Every SET reads the old row (b.*).
    await db.query(
      `insert into cell_baselines as b
         (cell, weekend, slot, n, n_fill, mean_fill, var_fill, mean_load, var_load, days, last_date, n_flow, mean_flow, var_flow)
       select cell, weekend, slot, 1, case when capacity > 0 then 1 else 0 end,
              bikes::real / nullif(capacity, 0), 0, load, 0, 1, $2::date,
              case when flow is null then 0 else 1 end, flow, 0
       from cell_metrics where ts = $1
       on conflict (cell, weekend, slot) do update set
         n = b.n + 1,
         mean_load = b.mean_load + (excluded.mean_load - b.mean_load) / least(b.n + 1, ${WINDOW}),
         var_load = (1 - 1.0 / least(b.n + 1, ${WINDOW}))
                    * (b.var_load + power(excluded.mean_load - b.mean_load, 2) / least(b.n + 1, ${WINDOW})),
         n_fill = b.n_fill + excluded.n_fill,
         mean_fill = case
           when excluded.mean_fill is null then b.mean_fill
           when b.mean_fill is null then excluded.mean_fill
           else b.mean_fill + (excluded.mean_fill - b.mean_fill) / least(b.n_fill + 1, ${WINDOW}) end,
         var_fill = case
           when excluded.mean_fill is null or b.mean_fill is null then b.var_fill
           else (1 - 1.0 / least(b.n_fill + 1, ${WINDOW}))
                * (b.var_fill + power(excluded.mean_fill - b.mean_fill, 2) / least(b.n_fill + 1, ${WINDOW})) end,
         n_flow = b.n_flow + excluded.n_flow,
         mean_flow = case
           when excluded.mean_flow is null then b.mean_flow
           when b.mean_flow is null then excluded.mean_flow
           else b.mean_flow + (excluded.mean_flow - b.mean_flow) / least(b.n_flow + 1, ${WINDOW}) end,
         var_flow = case
           when excluded.mean_flow is null or b.mean_flow is null then b.var_flow
           else (1 - 1.0 / least(b.n_flow + 1, ${WINDOW}))
                * (b.var_flow + power(excluded.mean_flow - b.mean_flow, 2) / least(b.n_flow + 1, ${WINDOW})) end,
         days = b.days + case when b.last_date < excluded.last_date then 1 else 0 end,
         last_date = greatest(b.last_date, excluded.last_date)`,
      [at, localDate(at)],
    );
    await db.query("update collections set folded = true where ts = $1", [at]);
  }
  return pending.length;
}

/** Baselines for the given slots, pooled into one mean and spread per cell. */
export async function readBaselines(db: Db, weekend: boolean, slots: number[]): Promise<Baseline[]> {
  const rows = await db.query<{
    cell: string;
    n: number;
    n_fill: number;
    mean_fill: number | null;
    var_fill: number;
    mean_load: number;
    var_load: number;
    days: number;
    n_flow: number;
    mean_flow: number | null;
    var_flow: number;
  }>(
    `select cell, n, n_fill, mean_fill, var_fill, mean_load, var_load, days, n_flow, mean_flow, var_flow
     from cell_baselines where weekend = $1 and slot = any($2::int[])`,
    [weekend, pgArray(slots)],
  );
  const byCell = new Map<string, typeof rows>();
  for (const r of rows) byCell.set(r.cell, [...(byCell.get(r.cell) ?? []), r]);

  return [...byCell.entries()].map(([cell, rs]) => {
    // Pool neighboring slots: weighted mean, and variance including between-slot spread.
    const pool = (n: (r: (typeof rs)[0]) => number, mean: (r: (typeof rs)[0]) => number | null, v: (r: (typeof rs)[0]) => number) => {
      const usable = rs.filter((r) => n(r) > 0 && mean(r) != null);
      const total = usable.reduce((s, r) => s + n(r), 0);
      if (!total) return { mean: null, sd: null };
      const m = usable.reduce((s, r) => s + n(r) * mean(r)!, 0) / total;
      const variance = usable.reduce((s, r) => s + n(r) * (v(r) + (mean(r)! - m) ** 2), 0) / total;
      return { mean: m, sd: Math.sqrt(Math.max(variance, 0)) };
    };
    const fill = pool((r) => r.n_fill, (r) => r.mean_fill, (r) => r.var_fill);
    const load = pool((r) => r.n, (r) => r.mean_load, (r) => r.var_load);
    const flow = pool((r) => r.n_flow, (r) => r.mean_flow, (r) => r.var_flow);
    return {
      cell,
      n: rs.reduce((s, r) => s + r.n, 0),
      days: Math.max(...rs.map((r) => r.days)),
      fill_mean: fill.mean,
      fill_sd: fill.sd,
      load_mean: load.mean ?? 0,
      load_sd: load.sd,
      flow_mean: flow.mean,
      flow_sd: flow.sd,
      flow_n: rs.reduce((s, r) => s + r.n_flow, 0),
    };
  });
}
