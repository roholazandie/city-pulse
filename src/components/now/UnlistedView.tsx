"use client";

import { time } from "@/client/format";
import { mapsUrl } from "@/client/maps";
import { CollapsibleSection } from "@/components/ui";
import type { UnlistedCalendar, UnlistedEntry } from "@/server/pulse/unlisted";
import { localDate } from "@/shared/geo";
import { longDay } from "@/shared/time";

/** The app's own calendar: places that got busy with nothing listed, what it found out, and what repeats. */
export function UnlistedView({ calendar }: { calendar: UnlistedCalendar }) {
  const { recent, patterns } = calendar;
  if (!recent.length && !patterns.length) return null;
  return (
    <CollapsibleSection
      id="unlisted"
      title="Not on any calendar"
      count={`${recent.length} lately`}
      aside={patterns.length ? `${patterns.length} regular` : undefined}
    >
      <div className="grid gap-3 rounded-2xl bg-surface p-4 text-sm">
        {patterns.length > 0 && (
          <ul className="grid gap-1.5">
            {patterns.map((p) => (
              <li key={`${p.place}|${p.when}`}>
                <span className="font-semibold">{p.place}</span>, {p.when.toLowerCase()}
                <span className="text-muted">
                  {" "}
                  · {p.dates} times{p.cause ? ` · last time: ${p.cause}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        <ul className={`grid gap-2.5 ${patterns.length ? "border-t border-border pt-3" : ""}`}>
          {recent.map((e) => (
            <Entry key={e.id} entry={e} />
          ))}
        </ul>
      </div>
    </CollapsibleSection>
  );
}

function Entry({ entry: e }: { entry: UnlistedEntry }) {
  const day = longDay(localDate(new Date(e.firstSeen)));
  return (
    <li className="grid gap-0.5">
      <p>
        <a href={mapsUrl(`${e.lat},${e.lon}`)} target="_blank" rel="noreferrer" className="font-semibold">
          {e.place}
        </a>
        <span className="text-muted">
          {" "}
          · {day}, {time(e.firstSeen)}–{time(e.lastSeen)}
        </span>
      </p>
      <p className="text-[13px] text-muted">
        {e.status === "explained" && e.sourceUrl ? (
          <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="text-foreground underline decoration-border underline-offset-4">
            {e.cause}
          </a>
        ) : e.status === "explained" ? (
          <span className="text-foreground">{e.cause}</span>
        ) : e.status === "unknown" ? (
          "Couldn't find a cause"
        ) : (
          "Not looked into yet"
        )}
        {e.detail && e.status === "explained" ? ` · ${e.detail}` : ""}
        {e.repeats > 0 ? ` · also ${e.repeats} earlier ${e.repeats === 1 ? "week" : "weeks"} at this time` : ""}
      </p>
    </li>
  );
}
