"use client";

import { useEffect, useState } from "react";
import { fetchDirections } from "@/client/api";
import { minutesUntil, time } from "@/client/format";
import { useCity } from "@/client/cityStore";
import { transitUrl } from "@/client/maps";
import type { Directions } from "@/server/transit/types";

/** Live single-seat T and bus options from where you are, with a Maps fallback for anything more complex. */
export function GetThere({ from, to }: { from: { lat: number; lon: number }; to: { lat: number; lon: number } }) {
  const live = useCity().transit.data === "live";
  const [result, setResult] = useState<{ ok: Directions } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetchDirections(from, to).then(
      (ok) => live && setResult({ ok }),
      (err) => live && setResult({ error: String(err instanceof Error ? err.message : err) }),
    );
    return () => {
      live = false;
    };
    // Directions are for where you were when you asked; don't refetch on every GPS update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid gap-2.5 rounded-xl bg-surface-2 p-3 text-[13px]">
      {!result && <p className="text-muted">{live ? "Checking live departures…" : "Checking the timetable…"}</p>}
      {result && "error" in result && <p className="text-muted">Couldn&apos;t get departures: {result.error}</p>}
      {result && "ok" in result && (
        <>
          {result.ok.options.length === 0 && <p className="text-muted">No single-seat ride in the next 45 minutes.</p>}
          {result.ok.options.map((o) => {
            const leave = minutesUntil(o.leaveAt);
            return (
              <div key={o.route} className="grid gap-0.5">
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[11px] font-bold"
                    style={{ background: `#${o.color}`, color: `#${o.textColor ?? "FFFFFF"}` }}
                  >
                    {o.name}
                  </span>
                  <span className="font-medium">{leave <= 0 ? "Leave now" : `Leave in ${leave} min`}</span>
                  <span className="ml-auto font-mono text-xs text-muted">arrive {time(o.arriveAt)}</span>
                </div>
                <p className="text-muted">
                  {o.fromStop} → {o.toStop} · {o.walkToStopMin} min walk, {o.rideMin} min ride, {o.walkFromStopMin} min
                  walk
                </p>
              </div>
            );
          })}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-2 text-muted">
            <span>Walking: {result.ok.walkMin} min</span>
            <a href={transitUrl(from, to)} target="_blank" rel="noreferrer" className="font-medium text-accent">
              Directions in Maps
            </a>
          </div>
        </>
      )}
    </div>
  );
}
