"use client";

import { useEffect, useState } from "react";
import { getJson } from "@/client/api";
import { time } from "@/client/format";
import { mapsUrl } from "@/client/maps";
import { Chevron, SectionLabel, Tag } from "@/components/ui";
import type { ExitDetail, ExitPlan } from "@/server/transit/exits";
import { useCity } from "@/client/cityStore";

/** Big games and shows letting out today: when the station jams, and the quieter way home. */
export function ExitsView({ exits, asOf }: { exits: ExitPlan[]; asOf: string }) {
  if (!exits.length) return null;
  return (
    <>
      <SectionLabel>Getting out</SectionLabel>
      {/* min-w-0 children: a long event name truncates instead of widening the card past the screen. */}
      <div className="grid grid-cols-1 gap-2">
        {exits.map((x) => (
          <ExitCard key={x.eventId} exit={x} now={Date.parse(asOf)} />
        ))}
      </div>
    </>
  );
}

function ExitCard({ exit: x, now }: { exit: ExitPlan; now: number }) {
  const [open, setOpen] = useState(false);
  const alt = x.alternatives[0];
  const started = Date.parse(x.start) <= now;
  const over = Date.parse(x.endsAt) <= now;
  return (
    <article className="min-w-0 overflow-hidden rounded-2xl bg-surface">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full min-w-0 items-start gap-3 p-4 text-left">
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-display text-[17px] font-semibold leading-tight [font-stretch:92%]">
            {x.eventName}
          </span>
          <span className="mt-0.5 block truncate text-[13px] text-muted">
            {x.venue} · {over ? "letting out now" : `${started ? "ends" : `${time(x.start)}, ends`} ${x.estimated ? "about " : ""}${time(x.endsAt)}`}
          </span>
          {/* The jam and the way around it, as two stops. */}
          <span className="mt-3 grid gap-2 text-[13.5px]">
            <span className="flex min-w-0 items-start gap-2.5">
              <span className="mt-[5px] size-2.5 shrink-0 rounded-full" style={{ background: "var(--kind-crowding)" }} />
              <span className="min-w-0 flex-1">
                <strong className="font-semibold">{x.main.name}</strong>
                <span className="text-muted"> packed until ~{time(x.clearsAt)}</span>
                {x.busyNow && (
                  <>
                    {" "}
                    <Tag color="var(--kind-crowding)" background="color-mix(in srgb, var(--kind-crowding) 15%, transparent)">
                      Busy now
                    </Tag>
                  </>
                )}
              </span>
            </span>
            <span className="flex min-w-0 items-start gap-2.5">
              <span className="mt-[5px] size-2.5 shrink-0 rounded-full" style={{ background: "var(--hue-green)" }} />
              <span className="min-w-0 flex-1">
                <strong className="font-semibold">{alt.name}</strong>
                <span className="text-muted">
                  {" "}
                  is quieter: {alt.walkMin} min walk · {alt.lines}
                </span>
              </span>
            </span>
          </span>
        </span>
        <span className="mt-1 text-muted">
          <Chevron open={open} />
        </span>
      </button>
      {open && <ExitMore exit={x} />}
    </article>
  );
}

function ExitMore({ exit: x }: { exit: ExitPlan }) {
  const city = useCity();
  const [result, setResult] = useState<{ ok: ExitDetail } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    getJson<{ detail: ExitDetail }>(`/api/exit?event=${encodeURIComponent(x.eventId)}`).then(
      (r) => live && setResult({ ok: r.detail }),
      (err) => live && setResult({ error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [x.eventId]);

  return (
    <div className="grid gap-3 border-t border-border px-4 pb-4 pt-3 text-[13px]">
      {!result && <p className="text-muted">Checking the schedule…</p>}
      {result && "error" in result && <p className="text-muted">{result.error}</p>}
      {result && "ok" in result && (
        <>
          <p className="text-muted">
            {city.transit.data === "live" ? "Departures" : "Scheduled departures"} {time(result.ok.from)}–{time(result.ok.until)}
          </p>
          {!result.ok.stations && (
            <p className="text-muted">
              Live departures appear about an hour before it lets out. Lines at each station:{" "}
              {[x.main, ...x.alternatives].map((st) => `${st.name} (${st.lines})`).join(", ")}.
            </p>
          )}
          {result.ok.stations?.map((st, i) => (
            <div key={st.station} className="grid gap-1">
              <p className="font-medium">
                {st.station}
                <span className="font-normal text-muted">
                  {" "}
                  · {st.walkMin} min walk{i === 0 ? " · the crowded one" : ""}
                </span>
              </p>
              {st.routes.length === 0 && <p className="text-muted">No departures scheduled then.</p>}
              {st.routes.map((r) => (
                <p key={`${r.name}|${r.headsign}`} className="flex items-center gap-2">
                  <span
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold"
                    style={{ background: `#${r.color}`, color: `#${r.textColor ?? "FFFFFF"}` }}
                  >
                    {r.name}
                  </span>
                  <span className="min-w-0 truncate text-muted">to {r.headsign}</span>
                  <span className="ml-auto shrink-0 font-mono text-xs">{r.times.map(time).join(", ")}</span>
                </p>
              ))}
            </div>
          ))}
          {result.ok.bikes.length > 0 && (
            <div className="grid gap-1">
              <p className="font-medium">{city.bikeShare.name} nearby <span className="font-normal text-muted">· right now</span></p>
              {result.ok.bikes.map((b) => (
                <p key={b.name} className="flex gap-2">
                  <span className="min-w-0 truncate">{b.name}</span>
                  <span className="ml-auto shrink-0 text-muted">
                    {b.bikes} bikes · {b.walkMin} min
                  </span>
                </p>
              ))}
            </div>
          )}
          <a
            href={mapsUrl(`${x.alternatives[0].lat},${x.alternatives[0].lon}`)}
            target="_blank"
            rel="noreferrer"
            className="w-fit font-medium text-accent"
          >
            Walk to {x.alternatives[0].name} in Maps
          </a>
        </>
      )}
    </div>
  );
}
