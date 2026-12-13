"use client";

import { useState } from "react";
import { ago, describeZ } from "@/client/format";
import type { Here } from "@/client/types";
import { Chevron } from "@/components/ui";
import type { Pulse } from "@/server/pulse/surge";
import { useCity } from "@/client/cityStore";

export const BASELINE_DAYS = 14;

export function StatusLine({ pulse, here }: { pulse: Pulse; here: Here }) {
  const city = useCity();
  const [open, setOpen] = useState(false);
  const weather = pulse.weather[0];
  const learning = pulse.history.days < BASELINE_DAYS;
  const parts = [
    weather && `${weather.temperature}° ${weather.short.toLowerCase()}`,
    pulse.city && city.transit.alerts && `${pulse.city.trafficAlerts} traffic delays`,
    pulse.city?.roadJams != null && `${pulse.city.roadJams} road jams`,
    `updated ${ago(pulse.collectedAt)}`,
  ].filter(Boolean);

  return (
    <section className="text-[13px]">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 text-left text-muted"
      >
        <span className="truncate">{parts.join("  ·  ")}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mt-2 grid gap-3 rounded-2xl bg-surface-2 p-4 text-muted">
          {weather && <p>{weather.detail}</p>}
          {pulse.city && city.transit.alerts && (
            <p>
              The {city.transit.agency} reports {pulse.city.trafficAlerts} {pulse.city.trafficAlerts === 1 ? "delay" : "delays"} caused by
              traffic. Across all its delay alerts, riders are losing about {pulse.city.delayMinutes} minutes
              {pulse.city.delayZ != null && ` (${describeZ(pulse.city.delayZ)})`}.
            </p>
          )}
          {pulse.city?.roadJams != null && (
            <p>
              {pulse.city.roadJams} traffic jams on {city.name} roads, adding about {pulse.city.roadDelayMinutes} minutes of
              delay in total.
            </p>
          )}
          <p>
            {here ? "Places are sorted by how close they are to you." : "Turn on location to sort places by distance."}
          </p>
          {learning && (
            <div>
              <p>
                Learning {city.name}&apos;s rhythm: day {Math.max(1, pulse.history.days)} of {BASELINE_DAYS} (
                {pulse.history.collections.toLocaleString()} snapshots). Until each neighborhood has a few days of
                history, only obvious hotspots{city.transit.alerts ? ` and ${city.transit.agency} event alerts` : ""} show up.
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.min(100, (pulse.history.days / BASELINE_DAYS) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
