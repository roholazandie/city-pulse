/**
 * Net bike arrivals, as a crowd signal.
 *
 * Dock fullness alone is skewed by rebalancing trucks, which drop or collect 10-20 bikes at
 * one station in one go. People arrive a few at a time, so each station's change between
 * snapshots is clipped to a few bikes before it's added to its cell. A truck then counts
 * like a busy few minutes at that one station, however many other stations share the cell.
 */

/** Most bikes one station can gain or lose in one step and still count as people. */
export const STATION_STEP_CAP = 5;
/** A station's previous count older than this is too stale to compare against. */
export const MAX_STEP_GAP_MIN = 45;
/** Flow is the steps of the snapshots in this window, about the last hour at a half-hourly schedule... */
export const FLOW_WINDOW_MIN = 50;
/** ...and only when the snapshots in it span at least this long. */
export const MIN_FLOW_SPAN_MIN = 20;

const clip = (n: number, cap: number) => Math.max(-cap, Math.min(cap, n));

export interface StationNow {
  id: string;
  cell: string;
  bikes: number;
}

/**
 * Clipped net change per cell since each station's previous count. Cells where no station
 * has a recent previous count get null.
 */
export function cellSteps(
  stations: StationNow[],
  previous: Map<string, { bikes: number; ts: Date }>,
  now: Date,
): Map<string, number | null> {
  const steps = new Map<string, number | null>();
  for (const s of stations) {
    const prev = previous.get(s.id);
    const fresh = prev && now.getTime() - prev.ts.getTime() <= MAX_STEP_GAP_MIN * 60_000;
    const before = steps.get(s.cell) ?? null;
    if (!fresh) {
      if (!steps.has(s.cell)) steps.set(s.cell, null);
      continue;
    }
    steps.set(s.cell, (before ?? 0) + clip(s.bikes - prev.bikes, STATION_STEP_CAP));
  }
  return steps;
}

/**
 * Sum of a cell's steps over the last FLOW_WINDOW_MIN minutes, or null when the snapshots
 * cover too little time to say (a late scheduler, or a fresh start).
 */
export function windowFlow(steps: { ts: Date; step: number | null }[], now: Date): number | null {
  const inWindow = steps.filter(
    (s) => s.step != null && now.getTime() - s.ts.getTime() < FLOW_WINDOW_MIN * 60_000 && s.ts <= now,
  );
  if (inWindow.length < 2) return null;
  const earliest = Math.min(...inWindow.map((s) => s.ts.getTime()));
  if (now.getTime() - earliest < MIN_FLOW_SPAN_MIN * 60_000) return null;
  return inWindow.reduce((n, s) => n + s.step!, 0);
}
