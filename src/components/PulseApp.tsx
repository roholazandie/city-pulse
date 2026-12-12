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

/** Opens Apple Maps on iPhone/iPad and Google Maps elsewhere. */
function mapsUrl(query: string): string {
  const q = encodeURIComponent(query);
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
  return apple ? `https://maps.apple.com/?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`;
}

function eventPlaceQuery(e: PulseEvent): string | null {
  if (!e.venue && !e.address) return e.lat != null && e.lon != null ? `${e.lat},${e.lon}` : null;
  return [e.venue, e.address ?? `${e.neighborhood ?? "Boston"}, MA`].filter(Boolean).join(", ");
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

      {pulse && <StatusLine pulse={pulse} />}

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
          {pulse.surges.length > 0 && <SurgeList surges={pulse.surges} />}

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

function StatusLine({ pulse }: { pulse: Pulse }) {
  const [open, setOpen] = useState(false);
  const weather = pulse.weather[0];
  const learning = pulse.history.days < BASELINE_DAYS;
  const parts = [
    weather && `${weather.temperature}°${weather.unit} ${weather.short.toLowerCase()}`,
    pulse.city && `${pulse.city.trafficAlerts} bus routes delayed`,
    learning && `learning ${Math.max(1, pulse.history.days)}/${BASELINE_DAYS}`,
  ].filter(Boolean);

  return (
    <section className="mt-3 text-sm">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 text-left text-muted">
        <span className="truncate">{parts.join(" · ")}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-border bg-surface p-3 text-muted">
          {weather && <p>{weather.detail}</p>}
          {pulse.city && (
            <p>
              {pulse.city.trafficAlerts} bus routes delayed, {pulse.city.delayMinutes} min in total
              {pulse.city.delayZ != null && ` (${describeZ(pulse.city.delayZ)})`}.
            </p>
          )}
          {learning && (
            <div>
              <p>
                Learning Boston&apos;s rhythm: day {Math.max(1, pulse.history.days)} of {BASELINE_DAYS},{" "}
                {pulse.history.collections} snapshots. Until a neighborhood has a few days of history for this time
                slot, only obvious hotspots and MBTA event alerts show up.
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                <div className="h-full bg-accent" style={{ width: `${Math.min(100, (pulse.history.days / BASELINE_DAYS) * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

const SURGES_SHOWN = 5;

function SurgeList({ surges }: { surges: Surge[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? surges : surges.slice(0, SURGES_SHOWN);
  return (
    <>
      <ul className="rounded-xl border border-border bg-surface divide-y divide-border">
        {shown.map((s) => (
          <SurgeRow key={s.id} surge={s} />
        ))}
      </ul>
      {surges.length > SURGES_SHOWN && (
        <button onClick={() => setAll(!all)} className="text-sm text-muted">
          {all ? "Show fewer" : `Show ${surges.length - SURGES_SHOWN} more`}
        </button>
      )}
    </>
  );
}

function SurgeRow({ surge }: { surge: Surge }) {
  const [open, setOpen] = useState(false);
  const kind = KIND[surge.kind];
  return (
    <li>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-3 text-left">
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ background: kind.color, opacity: surge.confidence === "learning" ? 0.5 : 1 }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{surge.place}</span>
          <span className="block truncate text-xs text-muted">
            {surge.events[0]?.name ?? surge.alerts[0]?.label ?? kind.label}
          </span>
        </span>
        {surge.distanceKm != null && <span className="shrink-0 text-xs text-muted">{surge.distanceKm.toFixed(1)} km</span>}
        <Chevron open={open} />
      </button>
      {open && (
        <div className="px-3 pb-3 pl-8 text-sm">
          <p className="text-xs font-medium" style={{ color: kind.color }}>
            {kind.label}
            {surge.confidence === "learning" && <span className="font-normal text-muted"> · no baseline yet</span>}
            {surge.distanceKm != null && <span className="font-normal text-muted"> · {walk(surge.distanceKm)}</span>}
          </p>
          <ul className="mt-1.5 space-y-1">
            {surge.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {surge.alerts.map((a) => (
            <p key={a.header} className="mt-2 rounded-lg bg-background p-2 text-xs text-muted">
              {a.header}
            </p>
          ))}
          {surge.events.length > 0 && (
            <ul className="mt-2 space-y-1">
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
            href={mapsUrl(`${surge.lat},${surge.lon}`)}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-block text-accent"
          >
            Open in Maps →
          </a>
        </div>
      )}
    </li>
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
  const place = eventPlaceQuery(e);
  return (
    <div className={`p-3 text-sm ${featured ? "rounded-xl border border-border bg-surface p-4" : ""}`}>
      <div className="flex justify-between gap-3">
        <a
          href={e.url ?? e.sources[0]?.url}
          target="_blank"
          rel="noreferrer"
          className={featured ? "text-base font-semibold leading-tight" : "font-medium"}
        >
          {e.name}
        </a>
        <span className="shrink-0 text-right text-muted">
          {when}
          {e.distanceKm != null && <span className="block text-xs">{e.distanceKm.toFixed(1)} km</span>}
        </span>
      </div>
      {where &&
        (place ? (
          <a
            href={mapsUrl(place)}
            target="_blank"
            rel="noreferrer"
            className="mt-0.5 inline-flex items-center gap-1 text-muted underline decoration-border underline-offset-2"
          >
            <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            {where}
          </a>
        ) : (
          <p className="mt-0.5 text-muted">{where}</p>
        ))}
      {e.why && <p className={`mt-1.5 ${featured ? "" : "text-muted"}`}>{e.why}</p>}
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {e.category && <span>{CATEGORY_LABEL[e.category] ?? e.category}</span>}
        {e.price === "free" && <span className="text-accent">Free</span>}
        <span title={sites.join(", ")}>{sites.length > 1 ? `✓ ${sites.length} sources` : sites[0]}</span>
      </p>
    </div>
  );
}
