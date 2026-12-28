"use client";

import { useState } from "react";
import { CATEGORY_LABEL } from "@/client/categories";
import { time } from "@/client/format";
import { eventPlaceQuery, mapsUrl } from "@/client/maps";
import type { Here } from "@/client/types";
import { GetThere } from "@/components/events/GetThere";
import { categoryHue, hue, tint } from "@/client/hues";
import { PinIcon, Tag, Thumb } from "@/components/ui";
import type { PulseEvent } from "@/server/events/store";

export type RowActions = {
  here: Here;
  saved: Set<string>;
  toggleSave: (id: string) => void;
  votes: Record<string, number>;
  castVote: (id: string, value: 1 | -1) => void;
};

export function EventTitle({ event: e, className }: { event: PulseEvent; className: string }) {
  return (
    <a href={e.url ?? e.sources[0]?.url} target="_blank" rel="noreferrer" className={className}>
      {e.name}
    </a>
  );
}

export function EventPlace({ event: e }: { event: PulseEvent }) {
  const where = [e.venue, e.neighborhood].filter(Boolean).join(" · ");
  const place = eventPlaceQuery(e);
  if (!where) return null;
  if (!place) return <span className="truncate">{where}</span>;
  return (
    <a
      href={mapsUrl(place)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-w-0 items-center gap-1 hover:text-foreground"
    >
      <PinIcon />
      <span className="truncate">{where}</span>
    </a>
  );
}

/** The category in its color, Free, then quieter facts: distance and where it was listed. */
export function EventMeta({ event: e }: { event: PulseEvent }) {
  const sites = [...new Set(e.sources.map((s) => s.source))];
  const h = categoryHue(e.category);
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted">
      {e.category && (
        <Tag color={hue(h)} background={tint(h)}>
          {CATEGORY_LABEL[e.category] ?? e.category}
        </Tag>
      )}
      {e.price === "free" && (
        <Tag color={hue("green")} background={tint("green")}>
          Free
        </Tag>
      )}
      {e.distanceKm != null && <span className="font-mono tabular-nums">{e.distanceKm.toFixed(1)} km</span>}
      <span className="min-w-0 truncate" title={sites.join(", ")}>
        {sites.length > 1 ? `${sites.length} sources` : sites[0]}
      </span>
    </p>
  );
}

/** A top pick: the rank in the pick color, then the reason it made the list. */
export function PickRow({ event: e, rank, ...actions }: { event: PulseEvent; rank: number } & RowActions) {
  return (
    <li className="flex gap-3.5 px-4 py-4">
      <span className="w-5 shrink-0 text-center font-display text-[26px] font-bold leading-none text-pick tabular-nums [font-stretch:80%]">
        {rank}
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <EventTitle event={e} className="font-display text-[18px] font-semibold leading-snug [font-stretch:92%]" />
        <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
          <span className="shrink-0 font-mono text-xs text-foreground">{e.allDay ? "All day" : time(e.start)}</span>
          <EventPlace event={e} />
        </div>
        {e.why && <p className="text-[14px] leading-relaxed">{e.why}</p>}
        <EventMeta event={e} />
        <EventActions event={e} {...actions} />
      </div>
    </li>
  );
}

/** Everything else, laid out like a departure board: time column, then what and where. */
export function BoardRow({ event: e, ...actions }: { event: PulseEvent } & RowActions) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className="w-[58px] shrink-0 pt-px font-mono text-xs tabular-nums text-muted">
        {e.allDay ? "All day" : time(e.start)}
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <EventTitle event={e} className="text-[15px] font-medium leading-snug" />
        <div className="flex min-w-0 text-[13px] text-muted">
          <EventPlace event={e} />
        </div>
        <EventMeta event={e} />
        <EventActions event={e} {...actions} />
      </div>
    </li>
  );
}

export function RemindHint() {
  const on = typeof Notification !== "undefined" && Notification.permission === "granted";
  return <>{on ? "Reminder about an hour before" : "Turn on alerts for reminders"}</>;
}

/** Save (star) and Get there, under each event. */
export function EventActions({
  event: e,
  here,
  saved,
  toggleSave,
  votes,
  castVote,
}: { event: PulseEvent } & RowActions) {
  const [open, setOpen] = useState(false);
  const isSaved = saved.has(e.id);
  const to = e.lat != null && e.lon != null ? { lat: e.lat, lon: e.lon } : null;
  return (
    <div className="grid gap-2">
      <div className="flex gap-4 text-[13px] font-medium">
        <button
          onClick={() => toggleSave(e.id)}
          aria-pressed={isSaved}
          className={`inline-flex items-center gap-1.5 ${isSaved ? "text-pick" : "text-muted hover:text-foreground"}`}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-4"
            fill={isSaved ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          >
            <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z" />
          </svg>
          {isSaved ? "Saved" : "Save"}
        </button>
        {to && here && (
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className={`inline-flex items-center gap-1.5 ${open ? "text-accent" : "text-muted hover:text-foreground"}`}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="5" y="3" width="14" height="14" rx="3" />
              <path d="M5 11h14M9 21l-2-4M15 21l2-4" />
              <circle cx="9" cy="14" r=".6" fill="currentColor" />
              <circle cx="15" cy="14" r=".6" fill="currentColor" />
            </svg>
            Get there
          </button>
        )}
        <span className="ml-auto flex gap-1">
          <Thumb up active={votes[e.id] === 1} onClick={() => castVote(e.id, 1)} />
          <Thumb up={false} active={votes[e.id] === -1} onClick={() => castVote(e.id, -1)} />
        </span>
      </div>
      {open && to && here && <GetThere from={here} to={to} />}
    </div>
  );
}
