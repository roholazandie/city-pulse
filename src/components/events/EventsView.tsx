"use client";

import { localDate } from "@/shared/geo";
import { addDays } from "@/shared/time";

import { useEffect, useState } from "react";
import { CACHED, fetchEvents, getJson, postJson } from "@/client/api";
import { CATEGORY_LABEL } from "@/client/categories";
import { categoryHue, hue } from "@/client/hues";
import { deviceId } from "@/client/device";
import { ago } from "@/client/format";
import type { Here } from "@/client/types";
import { BoardRow, PickRow, RemindHint } from "@/components/events/EventRows";
import { PlanCard } from "@/components/events/PlanCard";
import { RegularsSection } from "@/components/places/PlacesView";
import { Chip, CollapsibleSection, Loading, SectionLabel } from "@/components/ui";
import type { PulseEvent } from "@/server/events/store";

export const EVENT_DAYS = 7;

/** The next few city-local dates as YYYY-MM-DD with weekday and day-of-month labels. */
export function upcomingDays(): { date: string; weekday: string; day: string; long: string }[] {
  // Noon UTC on each calendar date formats as that same date in any US time zone.
  const fmt = (date: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${date}T12:00:00Z`));
  const today = localDate(new Date());
  return Array.from({ length: EVENT_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return {
      date,
      weekday: i === 0 ? "Today" : fmt(date, { weekday: "short" }),
      day: fmt(date, { day: "numeric" }),
      long: i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmt(date, { weekday: "long", month: "short", day: "numeric" }),
    };
  });
}

export function EventsView({ here, updatedAt }: { here: Here; updatedAt: string | null }) {
  const days = upcomingDays();
  const [chosen, setDate] = useState(days[0].date);
  // An app left open past midnight would otherwise keep showing yesterday.
  const date = days.some((d) => d.date === chosen) ? chosen : days[0].date;
  const [loaded, setLoaded] = useState<{ key: string; events: PulseEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(false);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [votes, setVotes] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState<string[]>([]);
  const [tuning, setTuning] = useState(false);

  useEffect(() => {
    getJson<{ ids: string[] }>(`/api/saved?device=${deviceId()}`).then(
      (j) => setSaved(new Set(j.ids)),
      () => {},
    );
    getJson<{ votes: Record<string, number>; muted: string[] }>(`/api/taste?device=${deviceId()}`).then(
      (j) => {
        setVotes(j.votes);
        setMuted(j.muted);
      },
      () => {},
    );
  }, []);

  const postTaste = (body: object) => postJson("/api/taste", { device: deviceId(), ...body }).catch(() => {});

  const castVote = (id: string, value: 1 | -1) => {
    const next = votes[id] === value ? 0 : value;
    setVotes((prev) => ({ ...prev, [id]: next }));
    postTaste({ eventId: id, vote: next });
  };

  const toggleMuted = (c: string) => {
    const next = muted.includes(c) ? muted.filter((m) => m !== c) : [...muted, c];
    setMuted(next);
    postTaste({ muted: next });
  };

  const toggleSave = (id: string) => {
    const on = !saved.has(id);
    setSaved((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    postJson("/api/saved", { device: deviceId(), eventId: id }, on ? "POST" : "DELETE").catch(() => {});
  };
  const actions = { here, saved, toggleSave, votes, castVote };

  const key = `${date}|${here?.lat.toFixed(3)}|${here?.lon.toFixed(3)}`;
  useEffect(() => {
    let live = true;
    let gotFresh = false;
    // Cached day first for an instant list, then the network copy replaces it.
    fetchEvents(date, here, CACHED).then(
      (events) => live && !gotFresh && setLoaded({ key, events }),
      () => {},
    );
    fetchEvents(date, here).then(
      (events) => {
        gotFresh = true;
        if (live) {
          setLoaded({ key, events });
          setError(null);
        }
      },
      (err) => live && setError(String(err)),
    );
    return () => {
      live = false;
    };
    // `key` covers date and rounded location; refetching on every GPS jitter isn't worth it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const selected = days.find((d) => d.date === date) ?? days[0];
  const dayPicker = (
    <div className="-mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      {days.map((d) => {
        const on = d.date === date;
        return (
          <button
            key={d.date}
            onClick={() => setDate(d.date)}
            aria-pressed={on}
            className={`flex w-[54px] shrink-0 flex-col items-center rounded-2xl py-2 transition-colors ${
              on ? "bg-foreground text-background" : "bg-surface text-foreground"
            }`}
          >
            <span
              className={`text-[10px] font-semibold uppercase tracking-[0.1em] ${on ? "opacity-80" : "text-muted"}`}
            >
              {d.weekday}
            </span>
            <span className="font-display text-[22px] font-bold leading-tight tabular-nums [font-stretch:85%]">
              {d.day}
            </span>
          </button>
        );
      })}
    </div>
  );

  const events = loaded?.key === key ? loaded.events : null;
  if (!events) {
    return (
      <>
        {dayPicker}
        {error ? (
          <p className="mt-4 rounded-2xl bg-surface p-4 text-sm">Couldn&apos;t load events: {error}</p>
        ) : (
          <Loading label="Loading events…" />
        )}
      </>
    );
  }
  if (!events.length) {
    return (
      <>
        {dayPicker}
        <p className="mt-4 rounded-2xl bg-surface p-6 text-center text-muted">
          {updatedAt ? "No events listed for this day yet." : "Event listings haven't been gathered yet."}
        </p>
      </>
    );
  }

  const categories = [...new Set(events.map((e) => e.category ?? "other"))].sort();
  const shown = events.filter((e) => {
    const c = e.category ?? "other";
    if (category ? c !== category : muted.includes(c)) return false;
    return !freeOnly || e.price === "free";
  });
  const plans = events.filter((e) => saved.has(e.id)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const picks = shown.filter((e) => e.pickRank != null).sort((a, b) => (a.pickRank ?? 0) - (b.pickRank ?? 0));
  const rest = shown.filter((e) => e.pickRank == null).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return (
    <>
      {dayPicker}
      <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 pb-1 text-[13px] [scrollbar-width:none]">
        <Chip active={tuning} onClick={() => setTuning(!tuning)}>
          Tune{muted.length ? ` · ${muted.length} hidden` : ""}
        </Chip>
        <Chip active={freeOnly} onClick={() => setFreeOnly(!freeOnly)}>
          Free
        </Chip>
        {categories.map((c) => (
          <Chip key={c} active={category === c} dot={hue(categoryHue(c))} onClick={() => setCategory(category === c ? null : c)}>
            {CATEGORY_LABEL[c] ?? c}
          </Chip>
        ))}
      </div>

      <PlanCard key={date} date={date} label={selected.long} {...actions} />

      {tuning && (
        <section className="mt-3 rounded-2xl bg-surface p-4 text-sm">
          <h2 className="font-display text-[17px] font-semibold [font-stretch:92%]">Tune your picks</h2>
          <p className="mt-1 text-muted">
            Tap a category to hide it. Thumbs up or down on any event teaches tomorrow&apos;s picks what you like.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5 text-[13px]">
            {Object.entries(CATEGORY_LABEL).map(([c, label]) => {
              const hidden = muted.includes(c);
              return (
                <button
                  key={c}
                  onClick={() => toggleMuted(c)}
                  aria-pressed={hidden}
                  className={`rounded-full px-3 py-1.5 font-medium ${hidden ? "bg-surface-2 text-muted line-through" : "bg-surface-2 text-foreground"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {plans.length > 0 && (
        <CollapsibleSection id="plans" title="Your plans" aside={<RemindHint />} count={`${plans.length} saved`}>
          <ul className="divide-y divide-border rounded-2xl bg-surface">
            {plans.map((e) => (
              <BoardRow key={e.id} event={e} {...actions} />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      {picks.length > 0 && (
        <CollapsibleSection id="picks" title="Top picks" aside={selected.long} count={`${picks.length} picks`}>
          <ol className="divide-y divide-border rounded-2xl bg-surface">
            {picks.map((e, i) => (
              <PickRow key={e.id} event={e} rank={i + 1} {...actions} />
            ))}
          </ol>
        </CollapsibleSection>
      )}

      <RegularsSection date={date} label={selected.long} />

      {rest.length > 0 && (
        <>
          <SectionLabel aside={`${rest.length} more`}>Also on</SectionLabel>
          <ul className="divide-y divide-border rounded-2xl bg-surface">
            {rest.map((e) => (
              <BoardRow key={e.id} event={e} {...actions} />
            ))}
          </ul>
        </>
      )}
      {!picks.length && !rest.length && (
        <p className="mt-6 text-center text-sm text-muted">Nothing matches these filters.</p>
      )}
      {updatedAt && <p className="mt-4 text-center text-xs text-muted">Listings updated {ago(updatedAt)}</p>}
    </>
  );
}
