"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { PulseEvent } from "@/lib/events";
import type { Pulse, Surge } from "@/lib/surge";
import Alerts from "./Alerts";
import { KIND } from "./kinds";

const PulseMap = dynamic(() => import("./PulseMap"), {
  ssr: false,
  loading: () => <div className="h-full grid place-items-center text-muted text-sm">Loading map…</div>,
});

const REFRESH_MS = 3 * 60_000;
const BASELINE_DAYS = 14;

type Here = { lat: number; lon: number } | null;

async function fetchPulse(loc: Here): Promise<Pulse> {
  const qs = loc ? `?lat=${loc.lat}&lon=${loc.lon}` : "";
  const res = await fetch(`/api/pulse${qs}`, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

function ago(iso: string | null): string {
  if (!iso) return "never";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

function walk(km: number): string {
  const min = Math.round((km / 5) * 60);
  return km < 0.1 ? "here" : `${km.toFixed(1)} km · ${min < 60 ? `${min} min walk` : `${(min / 60).toFixed(1)} h walk`}`;
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function PulseApp() {
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [here, setHere] = useState<Here>(null);
  const [tab, setTab] = useState<"list" | "events" | "map">("list");
  const [alertsOpen, setAlertsOpen] = useState(false);

  const load = useCallback(
    (loc: Here) =>
      fetchPulse(loc).then(
        (p) => {
          setPulse(p);
          setError(null);
        },
        (err) => setError(String(err)),
      ),
    [],
  );

  const refresh = () => {
    setLoading(true);
    load(here).finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => setHere({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => {},
      { enableHighAccuracy: false, maximumAge: 5 * 60_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Re-rank whenever the location moves; without it, rank by surge strength alone.
  const lat = here && here.lat.toFixed(3);
  const lon = here && here.lon.toFixed(3);
  useEffect(() => {
    const loc = lat && lon ? { lat: Number(lat), lon: Number(lon) } : null;
    load(loc);
    const timer = setInterval(() => load(loc), REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && load(loc);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [lat, lon, load]);

  const weather = pulse?.weather[0];
  const learning = pulse && pulse.history.days < BASELINE_DAYS;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 flex flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <span className="relative flex size-3">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative inline-flex size-3 rounded-full bg-accent" />
            </span>
            Boston Pulse
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Updated {ago(pulse?.collectedAt ?? null)}
            {here ? " · near you" : " · location off"}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setAlertsOpen(!alertsOpen)}
            aria-label="Alerts"
            aria-expanded={alertsOpen}
            className={`grid size-8 place-items-center rounded-full border bg-surface ${alertsOpen ? "border-accent text-accent" : "border-border"}`}
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
          </button>
          <button
            onClick={refresh}
            disabled={loading}
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      <Alerts here={here} open={alertsOpen} />

      {pulse && (
        <section className="mt-4 grid grid-cols-2 gap-2 text-sm">
          {weather && (
            <Stat label={weather.name} value={`${weather.temperature}°${weather.unit}`} sub={weather.short} />
          )}
          {pulse.city && (
            <Stat
              label="Bus delays"
              value={`${pulse.city.trafficAlerts} routes`}
              sub={
                pulse.city.delayZ == null
                  ? `${pulse.city.delayMinutes} min total`
                  : `${pulse.city.delayMinutes} min total · ${describeZ(pulse.city.delayZ)}`
              }
            />
          )}
        </section>
      )}

      {learning && (
        <section className="mt-3 rounded-xl border border-border bg-surface p-3 text-sm">
          <div className="flex justify-between">
            <span className="font-medium">Learning Boston&apos;s rhythm</span>
            <span className="text-muted">
              day {Math.max(1, pulse.history.days)} of {BASELINE_DAYS} · {pulse.history.collections} snapshots
            </span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-border overflow-hidden">
            <div
              className="h-full bg-accent"
              style={{ width: `${Math.min(100, (pulse.history.days / BASELINE_DAYS) * 100)}%` }}
            />
          </div>
          <p className="mt-2 text-muted">
            Until a neighborhood has a few days of history for this time slot, only obvious hotspots and MBTA
            event alerts show up.
          </p>
        </section>
      )}

      <nav className="mt-4 grid grid-cols-3 rounded-xl border border-border bg-surface p-1 text-sm">
        {(["list", "events", "map"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-lg py-1.5 capitalize ${tab === t ? "bg-background font-medium" : "text-muted"}`}
          >
            {t === "list" ? "Surges" : t === "events" ? "Events" : "Map"}
          </button>
        ))}
      </nav>

      {error && <p className="mt-4 rounded-xl border border-border bg-surface p-3 text-sm">⚠ {error}</p>}
      {!pulse && !error && <p className="mt-8 text-center text-muted">Taking Boston&apos;s pulse…</p>}

      {pulse && tab === "list" && (
        <section className="mt-4 flex flex-col gap-3">
          {pulse.surges.length === 0 && (
            <p className="rounded-xl border border-border bg-surface p-6 text-center text-muted">
              Nothing unusual right now. Boston is running normal.
            </p>
          )}
          {pulse.surges.map((s) => (
            <SurgeCard key={s.id} surge={s} />
          ))}

        </section>
      )}

      {pulse && tab === "events" && <EventsView here={here} updatedAt={pulse.eventsAt} />}

      {pulse && tab === "map" && (
        <section className="mt-4 h-[65vh] min-h-80 overflow-hidden rounded-xl border border-border">
          <PulseMap pulse={pulse} here={here} />
        </section>
      )}

      {pulse && pulse.errors.length > 0 && (
        <p className="mt-6 text-xs text-muted">Some sources failed: {pulse.errors.join(" · ")}</p>
      )}
    </main>
  );
}

function describeZ(z: number): string {
  if (z >= 2) return "much worse than usual";
  if (z >= 1) return "worse than usual";
  if (z <= -1) return "better than usual";
  return "typical";
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3">
      <div className="text-muted text-xs">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-muted text-xs truncate">{sub}</div>
    </div>
  );
}

function SurgeCard({ surge }: { surge: Surge }) {
  const kind = KIND[surge.kind];
  return (
    <article className="rounded-xl border border-border bg-surface p-4" style={{ borderLeft: `4px solid ${kind.color}` }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide" style={{ color: kind.color }}>
            {kind.label}
            {surge.confidence === "learning" && <span className="text-muted normal-case"> · no baseline yet</span>}
          </div>
          <h3 className="text-lg font-semibold leading-tight mt-0.5">{surge.place}</h3>
          {surge.distanceKm != null && <p className="text-sm text-muted">{walk(surge.distanceKm)}</p>}
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl font-semibold tabular-nums">{surge.score.toFixed(1)}</div>
          <div className="text-xs text-muted">signal</div>
        </div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {surge.reasons.map((r) => (
          <li key={r} className="flex gap-2">
            <span className="text-muted">•</span>
            {r}
          </li>
        ))}
      </ul>
      {surge.alerts.map((a) => (
        <p key={a.header} className="mt-2 rounded-lg bg-background p-2 text-xs text-muted">
          {a.header}
        </p>
      ))}
      {surge.events.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {surge.events.map((e) => (
            <li key={e.id}>
              <a href={e.url ?? e.sources[0]?.url} target="_blank" rel="noreferrer" className="underline decoration-border underline-offset-2">
                {e.name}
              </a>{" "}
              <span className="text-muted">
                · {e.venue} · {time(e.start)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <a
        href={`https://www.google.com/maps/search/?api=1&query=${surge.lat},${surge.lon}`}
        target="_blank"
        rel="noreferrer"
        className="mt-3 inline-block text-sm text-accent"
      >
        Open in Maps →
      </a>
    </article>
  );
}

const CATEGORY_LABEL: Record<string, string> = {
  music: "Music",
  theater: "Theater",
  comedy: "Comedy",
  art: "Art",
  film: "Film",
  food_drink: "Food & drink",
  market: "Markets",
  sports: "Sports",
  family: "Family",
  nightlife: "Nightlife",
  talk: "Talks",
  outdoors: "Outdoors",
  festival: "Festivals",
  community: "Community",
  class: "Classes",
  other: "Other",
};

const EVENT_DAYS = 7;

/** The next few Boston-local dates as YYYY-MM-DD with short labels. */
function upcomingDays(): { date: string; label: string }[] {
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...opts }).format(d);
  return Array.from({ length: EVENT_DAYS }, (_, i) => {
    const d = new Date(Date.now() + i * 24 * 3600_000);
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : `${fmt(d, { weekday: "short" })} ${fmt(d, { day: "numeric" })}`;
    return { date, label };
  });
}

async function fetchEvents(date: string, here: Here): Promise<PulseEvent[]> {
  const qs = new URLSearchParams({ date });
  if (here) {
    qs.set("lat", here.lat.toFixed(3));
    qs.set("lon", here.lon.toFixed(3));
  }
  const res = await fetch(`/api/events?${qs}`, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json.events;
}

function EventsView({ here, updatedAt }: { here: Here; updatedAt: string | null }) {
  const days = upcomingDays();
  const [date, setDate] = useState(days[0].date);
  const [loaded, setLoaded] = useState<{ key: string; events: PulseEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(false);

  const key = `${date}|${here?.lat.toFixed(3)}|${here?.lon.toFixed(3)}`;
  useEffect(() => {
    let live = true;
    fetchEvents(date, here).then(
      (events) => live && (setLoaded({ key, events }), setError(null)),
      (err) => live && setError(String(err)),
    );
    return () => {
      live = false;
    };
    // `key` covers date and rounded location; refetching on every GPS jitter isn't worth it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const dayPicker = (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 text-sm">
      {days.map((d) => (
        <button
          key={d.date}
          onClick={() => setDate(d.date)}
          className={`shrink-0 rounded-lg px-3 py-1.5 ${d.date === date ? "bg-foreground text-background font-medium" : "bg-surface border border-border text-muted"}`}
        >
          {d.label}
        </button>
      ))}
    </div>
  );

  const events = loaded?.key === key ? loaded.events : null;
  if (!events) {
    return (
      <section className="mt-4 flex flex-col gap-3">
        {dayPicker}
        <p className="p-6 text-center text-muted">{error ? `⚠ ${error}` : "Loading events…"}</p>
      </section>
    );
  }
  if (!events.length) {
    return (
      <section className="mt-4 flex flex-col gap-3">
        {dayPicker}
        <p className="rounded-xl border border-border bg-surface p-6 text-center text-muted">
          {updatedAt ? "No events found for this day yet." : "Event listings haven't been gathered yet."}
        </p>
      </section>
    );
  }

  const categories = [...new Set(events.map((e) => e.category ?? "other"))].sort();
  const shown = events.filter((e) => (!category || (e.category ?? "other") === category) && (!freeOnly || e.price === "free"));
  const picks = shown.filter((e) => e.pickRank != null);
  const rest = shown.filter((e) => e.pickRank == null).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return (
    <section className="mt-4 flex flex-col gap-3">
      {dayPicker}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 text-sm">
        <Chip active={freeOnly} onClick={() => setFreeOnly(!freeOnly)}>
          Free
        </Chip>
        {categories.map((c) => (
          <Chip key={c} active={category === c} onClick={() => setCategory(category === c ? null : c)}>
            {CATEGORY_LABEL[c] ?? c}
          </Chip>
        ))}
      </div>

      {picks.length > 0 && <h2 className="text-sm font-medium text-muted uppercase tracking-wide">Top picks</h2>}
      {picks.map((e) => (
        <EventCard key={e.id} event={e} featured />
      ))}

      {rest.length > 0 && <h2 className="mt-2 text-sm font-medium text-muted uppercase tracking-wide">Everything else</h2>}
      {rest.length > 0 && (
        <ul className="rounded-xl border border-border bg-surface divide-y divide-border">
          {rest.map((e) => (
            <li key={e.id}>
              <EventCard event={e} />
            </li>
          ))}
        </ul>
      )}
      {updatedAt && <p className="text-xs text-muted">Listings updated {ago(updatedAt)}</p>}
    </section>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3 py-1 ${active ? "border-accent text-accent" : "border-border text-muted"}`}
    >
      {children}
    </button>
  );
}

function EventCard({ event: e, featured = false }: { event: PulseEvent; featured?: boolean }) {
  const sites = [...new Set(e.sources.map((s) => s.source))];
  const when = e.allDay ? "All day" : time(e.start);
  const where = [e.venue, e.neighborhood].filter(Boolean).join(" · ");
  return (
    <a
      href={e.url ?? e.sources[0]?.url}
      target="_blank"
      rel="noreferrer"
      className={`block p-3 text-sm ${featured ? "rounded-xl border border-border bg-surface p-4" : ""}`}
    >
      <div className="flex justify-between gap-3">
        <span className={featured ? "text-base font-semibold leading-tight" : "font-medium"}>{e.name}</span>
        <span className="shrink-0 text-right text-muted">
          {when}
          {e.distanceKm != null && <span className="block text-xs">{e.distanceKm.toFixed(1)} km</span>}
        </span>
      </div>
      {where && <p className="mt-0.5 text-muted">{where}</p>}
      {e.why && <p className={`mt-1.5 ${featured ? "" : "text-muted"}`}>{e.why}</p>}
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {e.category && <span>{CATEGORY_LABEL[e.category] ?? e.category}</span>}
        {e.price === "free" && <span className="text-accent">Free</span>}
        <span title={sites.join(", ")}>{sites.length > 1 ? `✓ ${sites.length} sources` : sites[0]}</span>
      </p>
    </a>
  );
}
