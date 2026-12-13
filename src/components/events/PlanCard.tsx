"use client";

import { useState } from "react";
import { fetchPlan } from "@/client/api";
import { useCity } from "@/client/cityStore";
import { setPlan, showPlanOnMap, usePlan } from "@/client/planStore";
import { useTab } from "@/client/useTab";
import { time } from "@/client/format";
import { LogoMark } from "@/components/Logo";
import { EventPlace, EventTitle, type RowActions } from "@/components/events/EventRows";
import type { Plan } from "@/server/events/plan";

export const MOOD_LABEL = { lively: "Lively", "low-key": "Low-key", free: "Free" } as const;

export type MoodId = keyof typeof MOOD_LABEL;

/** One tap: Claude strings two or three of the day's evening events into a night out. */
export function PlanCard({ date, label, ...actions }: { date: string; label: string } & RowActions) {
  const city = useCity();
  const [, setTab] = useTab();
  const [mood, setMood] = useState<MoodId | null>(null);
  // The plan itself lives in the shared store, so this card and the map always agree.
  const stored = usePlan().plan;
  const current = stored?.date === date ? stored : null;
  const [state, setState] = useState<{ kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string }>({
    kind: "idle",
  });

  const go = () => {
    setState({ kind: "loading" });
    fetchPlan(date, actions.here, mood).then(
      (plan) => {
        setState({ kind: "idle" });
        setPlan(plan);
      },
      (err) => setState({ kind: "error", message: err instanceof Error ? err.message : String(err) }),
    );
  };

  const evening =
    label === "Today" ? "tonight" : label === "Tomorrow" ? "tomorrow night" : `${label.split(",")[0]} night`;
  if (!current || state.kind === "loading") {
    return (
      <section className="mt-4 rounded-2xl bg-brand p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-[20px] font-bold leading-tight [font-stretch:88%]">Plan {evening}</h2>
            <p className="mt-0.5 text-[13px] text-white/70">Two or three of the best events, in an order that works.</p>
          </div>
          <span className="shrink-0">
            <LogoMark size={30} tile={false} cityId={city.id} />
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[13px]">
          {(Object.keys(MOOD_LABEL) as MoodId[]).map((m) => (
            <button
              key={m}
              onClick={() => setMood(mood === m ? null : m)}
              aria-pressed={mood === m}
              className={`rounded-full px-3 py-1.5 font-medium ${mood === m ? "bg-white text-brand" : "bg-white/10 text-white/85"}`}
            >
              {MOOD_LABEL[m]}
            </button>
          ))}
          <button
            onClick={go}
            disabled={state.kind === "loading"}
            className="ml-auto rounded-full bg-accent px-4 py-1.5 font-semibold text-accent-ink disabled:opacity-60"
          >
            {state.kind === "loading" ? "Planning…" : "Plan it"}
          </button>
        </div>
        {state.kind === "error" && <p className="mt-3 text-[13px] text-white/80">{state.message}</p>}
      </section>
    );
  }

  const plan: Plan = current;
  const allSaved = plan.stops.every((s) => actions.saved.has(s.event.id));
  return (
    <section className="mt-4 rounded-2xl bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Your night</p>
          <h2 className="font-display text-[20px] font-bold leading-tight [font-stretch:88%]">{plan.title}</h2>
        </div>
        <button
          onClick={() => {
            setPlan(null);
          }}
          className="shrink-0 text-[13px] font-medium text-muted"
        >
          Close
        </button>
      </div>
      <p className="mt-1 text-[14px] text-muted">{plan.summary}</p>
      <ol className="mt-3 grid gap-0">
        {plan.stops.map((s, i) => (
          <li key={s.event.id} className="grid gap-2">
            <Leg leg={s.leg} first={i === 0} />
            <div className="grid gap-1 rounded-xl bg-surface-2 p-3">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xs text-muted">{time(s.event.start)}</span>
                <EventTitle
                  event={s.event}
                  className="font-display text-[16px] font-semibold leading-snug [font-stretch:92%]"
                />
              </div>
              <div className="flex min-w-0 text-[13px] text-muted">
                <EventPlace event={s.event} />
              </div>
              <p className="text-[14px]">{s.note}</p>
            </div>
            {s.after && <p className="pl-3 text-[13px] italic text-muted">{s.after}</p>}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex gap-4 border-t border-border pt-3 text-[13px] font-medium">
        <button
          onClick={() => plan.stops.forEach((s) => !actions.saved.has(s.event.id) && actions.toggleSave(s.event.id))}
          disabled={allSaved}
          className="text-accent disabled:text-muted"
        >
          {allSaved ? "Saved to your plans" : "Save these"}
        </button>
        <button
          onClick={() => {
            showPlanOnMap(true);
            setTab("map");
          }}
          className="text-accent"
        >
          Show on map
        </button>
        <button onClick={go} className="text-muted">
          Try another
        </button>
      </div>
    </section>
  );
}

export function Leg({ leg, first }: { leg: Plan["stops"][number]["leg"]; first: boolean }) {
  if (leg.walkMin == null && !leg.transit.length) return first ? null : <span className="ml-5 h-3 w-px bg-border" />;
  const ride = leg.transit[0];
  return (
    <div className="flex items-center gap-2 py-1 pl-3 text-[12px] text-muted">
      <span className="h-4 w-px bg-border" />
      {ride ? (
        <>
          <span
            className="rounded px-1.5 py-0.5 text-[11px] font-bold text-white"
            style={{ background: `#${ride.color}` }}
          >
            {ride.name}
          </span>
          <span>
            {ride.fromStop} → {ride.toStop}, leave by {time(ride.leaveAt)}
            {leg.walkMin != null && ` (or ${leg.walkMin} min walk)`}
          </span>
        </>
      ) : (
        <span>
          {leg.walkMin} min walk{first ? " from you" : ""}
        </span>
      )}
    </div>
  );
}
