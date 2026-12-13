"use client";

import { useState } from "react";
import { time, walk } from "@/client/format";
import { KIND, kindColor } from "@/client/kinds";
import { mapsUrl } from "@/client/maps";
import { Chevron, PinIcon, SectionLabel } from "@/components/ui";
import type { Surge } from "@/server/pulse/surge";
import type { UnlistedNote } from "@/server/pulse/unlisted";
import { useCity } from "@/client/cityStore";

export const SURGES_SHOWN = 5;

/** Surges drawn as stops on a T line: each place is a station ringed in its surge kind's line color. */
export function SurgesView({ surges }: { surges: Surge[] }) {
  const city = useCity();
  const [all, setAll] = useState(false);
  const shown = all ? surges : surges.slice(0, SURGES_SHOWN);
  if (!surges.length) {
    return (
      <>
        <SectionLabel>Right now</SectionLabel>
        <p className="rounded-2xl bg-surface p-6 text-center text-muted">
          Nothing unusual right now. {city.name} is running normal.
        </p>
      </>
    );
  }
  return (
    <>
      <SectionLabel aside={<KindLegend surges={surges} />}>Right now</SectionLabel>
      <ol className="rounded-2xl bg-surface py-1">
        {shown.map((s, i) => (
          <SurgeStop key={s.id} surge={s} first={i === 0} last={i === shown.length - 1} />
        ))}
      </ol>
      {surges.length > SURGES_SHOWN && (
        <button onClick={() => setAll(!all)} className="mt-2 w-full py-2 text-sm font-medium text-muted">
          {all ? "Show fewer" : `Show ${surges.length - SURGES_SHOWN} more places`}
        </button>
      )}
    </>
  );
}

export function KindLegend({ surges }: { surges: Surge[] }) {
  const kinds = [...new Set(surges.map((s) => s.kind))];
  return (
    <span className="flex gap-2.5">
      {kinds.map((k) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full" style={{ background: kindColor(k) }} />
          {KIND[k].label.split(" ")[0]}
        </span>
      ))}
    </span>
  );
}

export function SurgeStop({ surge, first, last }: { surge: Surge; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const kind = { ...KIND[surge.kind], color: kindColor(surge.kind) };
  const learning = surge.confidence === "learning";
  return (
    <li className="relative">
      {/* The line between stations. */}
      <span
        aria-hidden="true"
        className={`absolute left-[25px] w-[3px] bg-border ${first ? "top-[26px]" : "top-0"} ${last ? "h-[26px]" : "bottom-0"} ${first && last ? "hidden" : ""}`}
      />
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="relative flex w-full items-center gap-3.5 px-4 py-3 text-left"
      >
        <span
          className="relative size-[15px] shrink-0 rounded-full border-[3.5px] bg-surface"
          style={{ borderColor: kind.color, opacity: learning ? 0.55 : 1 }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[17px] font-semibold leading-tight [font-stretch:92%]">
            {surge.place}
          </span>
          <span className="mt-0.5 block truncate text-[13px] text-muted">
            {surge.events[0]?.name ??
              surge.alerts[0]?.label ??
              (surge.unlisted ? `Not on any calendar${surge.unlisted.cause ? `: ${surge.unlisted.cause}` : ""}` : kind.label)}
          </span>
        </span>
        {surge.distanceKm != null && (
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{surge.distanceKm.toFixed(1)} km</span>
        )}
        <span className="text-muted">
          <Chevron open={open} />
        </span>
      </button>
      {open && (
        <div className="relative grid gap-2 pb-4 pl-[50px] pr-4 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: kind.color }}>
            {kind.label}
            <span className="font-normal normal-case tracking-normal text-muted">
              {learning && " · no baseline yet"}
              {surge.distanceKm != null && ` · ${walk(surge.distanceKm)}`}
            </span>
          </p>
          <ul className="grid gap-1">
            {surge.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {surge.unlisted && <UnlistedNoteView note={surge.unlisted} />}
          {surge.alerts.map((a) => (
            <p key={a.header} className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-muted">
              {a.header}
            </p>
          ))}
          {surge.events.length > 0 && (
            <ul className="grid gap-1">
              {surge.events.map((e) => (
                <li key={e.id}>
                  <a
                    href={e.url ?? e.sources[0]?.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium underline decoration-border underline-offset-4"
                  >
                    {e.name}
                  </a>
                  <span className="text-muted">
                    {" "}
                    · {e.venue} · <span className="font-mono text-xs">{time(e.start)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <a
            href={mapsUrl(`${surge.lat},${surge.lon}`)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-fit items-center gap-1.5 font-medium text-accent"
          >
            <PinIcon /> Open in Maps
          </a>
        </div>
      )}
    </li>
  );
}

/** What the app found out about a surge nothing listed explains. */
function UnlistedNoteView({ note }: { note: UnlistedNote }) {
  const repeats = note.repeats > 0 ? ` It happened here at this time on ${note.repeats} earlier ${note.repeats === 1 ? "week" : "weeks"} too.` : "";
  return (
    <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px]">
      <span className="font-semibold">Not on any calendar. </span>
      {note.status === "explained" ? (
        <>
          Likely{" "}
          {note.sourceUrl ? (
            <a href={note.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-border underline-offset-4">
              {note.cause}
            </a>
          ) : (
            note.cause
          )}
          {note.detail ? `: ${note.detail}` : "."}
        </>
      ) : note.status === "unknown" ? (
        "A web search found nothing that explains it."
      ) : (
        "No listing or alert explains it yet; the app is looking into it."
      )}
      <span className="text-muted">{repeats}</span>
    </p>
  );
}
