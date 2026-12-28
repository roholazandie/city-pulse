"use client";

import { useState } from "react";
import { time } from "@/client/format";
import { hue, type Hue } from "@/client/hues";
import { mapsUrl } from "@/client/maps";
import { CollapsibleSection } from "@/components/ui";
import type { UnlistedCalendar, UnlistedEntry } from "@/server/pulse/unlisted";
import { localDate } from "@/shared/geo";
import { addDays, longDay } from "@/shared/time";

const SHOWN = 6;

const STATUS: Record<UnlistedEntry["status"], { hue: Hue; label: string }> = {
  explained: { hue: "green", label: "Found the cause" },
  unknown: { hue: "slate", label: "Nothing found" },
  open: { hue: "amber", label: "Not looked into yet" },
};

/** "2:52–4:51 PM", "11:40 AM–12:10 PM", or one time when it was a single snapshot. */
export function timeRange(from: string, to: string): string {
  const [a, b] = [time(from), time(to)];
  if (a === b) return a;
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}

/** "Today", "Yesterday", or "Friday, December 25". */
function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  return longDay(date);
}

/** The app's own calendar: places that got busy with nothing listed, what it found out, and what repeats. */
export function UnlistedView({ calendar }: { calendar: UnlistedCalendar }) {
  const { recent, patterns } = calendar;
  const [all, setAll] = useState(false);
  if (!recent.length && !patterns.length) return null;
  const today = localDate(new Date());
  const shown = all ? recent : recent.slice(0, SHOWN);
  const days = new Map<string, UnlistedEntry[]>();
  for (const e of shown) {
    const d = localDate(new Date(e.firstSeen));
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  return (
    <CollapsibleSection
      id="unlisted"
      title="Not on any calendar"
      count={`${recent.length} lately`}
      aside={patterns.length ? `${patterns.length} regular` : "Busy with nothing listed"}
    >
      <div className="overflow-hidden rounded-2xl bg-surface">
        {patterns.length > 0 && (
          <ul className="grid gap-2 border-b border-border px-4 py-3 text-[13.5px]">
            {patterns.map((p) => (
              <li key={`${p.place}|${p.when}`} className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: hue("violet"), background: "color-mix(in srgb, var(--hue-violet) 15%, transparent)" }}>
                  {p.dates}×
                </span>
                <span className="min-w-0">
                  <span className="font-semibold">{p.place}</span>
                  <span className="text-muted">
                    , {p.when.toLowerCase()}
                    {p.cause ? ` · ${p.cause}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {[...days].map(([date, entries]) => (
          <section key={date}>
            <h3 className="bg-surface-2/60 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">{dayLabel(date, today)}</h3>
            <ul className="divide-y divide-border">
              {entries.map((e) => (
                <Entry key={e.id} entry={e} />
              ))}
            </ul>
          </section>
        ))}
        <p className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border px-4 py-2 text-[11.5px] text-muted">
          {Object.values(STATUS).map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full" style={{ background: hue(s.hue) }} />
              {s.label}
            </span>
          ))}
        </p>
      </div>
      {recent.length > SHOWN && (
        <button onClick={() => setAll(!all)} className="mt-2 w-full py-2 text-sm font-medium text-muted">
          {all ? "Show fewer" : `Show all ${recent.length}`}
        </button>
      )}
    </CollapsibleSection>
  );
}

function Entry({ entry: e }: { entry: UnlistedEntry }) {
  const status = STATUS[e.status];
  return (
    <li className="flex min-w-0 gap-3 px-4 py-2.5">
      <span className="mt-[7px] size-2 shrink-0 rounded-full" style={{ background: hue(status.hue) }} title={status.label} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-2">
          <a href={mapsUrl(`${e.lat},${e.lon}`)} target="_blank" rel="noreferrer" className="min-w-0 truncate text-[14.5px] font-semibold">
            {e.place}
          </a>
          {e.repeats > 0 && <span className="shrink-0 text-[11.5px] text-muted">{e.repeats + 1}× this time</span>}
          <span className="ml-auto shrink-0 font-mono text-[11.5px] tabular-nums text-muted">{timeRange(e.firstSeen, e.lastSeen)}</span>
        </p>
        {e.status === "explained" && e.cause && (
          <p className="mt-0.5 truncate text-[13px]">
            {e.sourceUrl ? (
              <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-border underline-offset-4">
                {e.cause}
              </a>
            ) : (
              e.cause
            )}
          </p>
        )}
      </div>
    </li>
  );
}
