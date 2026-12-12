/**
 * Net bike arrivals in a cell over its recent snapshots (oldest first), as a crowd signal.
 *
 * Dock fullness alone is skewed by rebalancing trucks, which drop or collect 10-20 bikes
 * at a station in one go. People arrive a few at a time, so each step between snapshots is
 * clipped to a few bikes per station before summing: a truck counts like a busy few
 * minutes, not like a stadium letting out.
 */
export const BIKES_PER_STATION_STEP = 3;

export function netFlow(series: number[], stations: number): number | null {
  if (series.length < 2 || stations < 1) return null;
  const cap = Math.max(BIKES_PER_STATION_STEP, BIKES_PER_STATION_STEP * stations);
  let flow = 0;
  for (let i = 1; i < series.length; i++) {
    const step = series[i] - series[i - 1];
    flow += Math.max(-cap, Math.min(cap, step));
  }
  return flow;
}
