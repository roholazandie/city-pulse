"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Directions } from "@/lib/directions";
import type { PulseEvent } from "@/lib/events";
import type { Plan } from "@/lib/plan";
import type { Pulse, Surge } from "@/lib/surge";
import Alerts from "./Alerts";
import { deviceId } from "./device";
import { KIND } from "./kinds";
import { LogoMark } from "./Logo";

const PulseMap = dynamic(() => import("./PulseMap"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading map…</div>,
});

const REFRESH_MS = 3 * 60_000;
const BASELINE_DAYS = 14;

type Here = { lat: number; lon: number } | null;
type Tab = "surges" | "events" | "map";

// The open tab lives in the URL hash (#events, #map) so notifications and links can open it.
function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function useTab(): [Tab, (t: Tab) => void] {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const tab: Tab = hash === "events" || hash === "map" ? hash : "surges";
  const setTab = (t: Tab) => {
    history.replaceState(null, "", t === "surges" ? window.location.pathname : `#${t}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  return [tab, setTab];
}

/** Asks the service worker for its last copy, to paint before the network answers. */
const CACHED = { headers: { "x-bp-cache": "only" } };

async function fetchPulse(loc: Here, init?: RequestInit): Promise<Pulse> {
  const qs = loc ? `?lat=${loc.lat}&lon=${loc.lon}` : "";
  const res = await fetch(`/api/pulse${qs}`, { cache: "no-store", ...init });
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

function transitUrl(from: { lat: number; lon: number }, to: { lat: number; lon: number }): string {
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
  return apple
    ? `https://maps.apple.com/?saddr=${from.lat},${from.lon}&daddr=${to.lat},${to.lon}&dirflg=r`
    : `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}&travelmode=transit`;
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
  return km < 0.1 ? "right here" : min < 60 ? `${min} min walk` : `${(min / 60).toFixed(1)} h walk`;
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
}

export default function PulseApp() {
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [here, setHere] = useState<Here>(null);
  const [tab, setTab] = useTab();
  const [alertsOpen, setAlertsOpen] = useState(false);

  // Paint the last cached pulse at once on launch, then replace it when fresh data arrives.
  const fresh = useRef(false);
  const load = useCallback((loc: Here) => {
    if (!fresh.current) fetchPulse(loc, CACHED).then((p) => !fresh.current && setPulse(p), () => {});
    return fetchPulse(loc).then(
      (p) => {
        fresh.current = true;
        setPulse(p);
        setError(null);
      },
      (err) => setError(String(err)),
    );
  }, []);

  useEffect(() => {
    navigator.serviceWorker?.register("/sw.js").catch(() => {});
  }, []);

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
    <>
      <header className="sticky top-0 z-[1000] border-b border-border/70 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-2.5">
          <LogoMark size={46} />
          <div className="min-w-0 flex-1 leading-none">
            <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-accent">Boston</div>
            <div className="mt-0.5 font-display text-[27px] font-bold tracking-tight [font-stretch:80%]">Pulse</div>
          </div>
          <IconButton label="Alerts" active={alertsOpen} onClick={() => setAlertsOpen(!alertsOpen)}>
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </IconButton>
          <IconButton label="Refresh" onClick={refresh} disabled={loading} spin={loading}>
            <path d="M21 12a9 9 0 1 1-2.6-6.4" />
            <path d="M21 4v5h-5" />
          </IconButton>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-3">
        <Alerts here={here} open={alertsOpen} />
        {pulse && <StatusLine pulse={pulse} here={here} />}

        {error && (
          <p className="mb-3 rounded-2xl bg-surface-2 px-4 py-3 text-[13px] text-muted">
            {pulse
              ? `Offline or the server didn't answer, so this is the last saved view (${ago(pulse.collectedAt)}). Tap refresh to try again.`
              : `Couldn't load Boston Pulse: ${error}. Check your connection and tap refresh.`}
          </p>
        )}
        {!pulse && !error && <Loading label="Taking Boston's pulse…" />}

        {pulse && tab === "surges" && <SurgesView surges={pulse.surges} />}
        {pulse && tab === "events" && <EventsView here={here} updatedAt={pulse.eventsAt} />}
        {pulse && tab === "map" && (
          <section className="mt-4 h-[calc(100dvh-13rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-80 overflow-hidden rounded-2xl border border-border">
            <PulseMap pulse={pulse} here={here} />
          </section>
        )}

        {pulse && pulse.errors.length > 0 && (
          <p className="mt-6 text-xs text-muted">Some live sources didn&apos;t respond: {pulse.errors.join(" · ")}</p>
        )}
      </main>

      <TabBar tab={tab} onChange={setTab} />
    </>
  );
}

function IconButton({
  label,
  onClick,
  active = false,
  disabled = false,
  spin = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  spin?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      className={`grid size-9 place-items-center rounded-full transition-colors ${
        active ? "bg-accent text-accent-ink" : "text-foreground hover:bg-surface-2"
      } disabled:opacity-60`}
    >
      <svg
        viewBox="0 0 24 24"
        className={`size-[19px] ${spin ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
    </button>
  );
}

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "surges", label: "Now", icon: <path d="M3 12h4l3-7 4 14 3-7h4" /> },
  {
    id: "events",
    label: "Events",
    icon: (
      <>
        <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
      </>
    ),
  },
  {
    id: "map",
    label: "Map",
    icon: (
      <>
        <path d="m9 4-5.5 2v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
        <path d="M9 4v14M15 6v14" />
      </>
    ),
  },
];

function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-[1000] border-t border-border/70 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
      <div className="mx-auto grid max-w-2xl grid-cols-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            aria-current={tab === t.id ? "page" : undefined}
            className={`flex flex-col items-center gap-1 pb-2 pt-2.5 text-[11px] font-medium transition-colors ${
              tab === t.id ? "text-accent" : "text-muted"
            }`}
          >
            <svg viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              {t.icon}
            </svg>
            {t.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div className="mt-16 flex flex-col items-center gap-3 text-sm text-muted">
      <span className="animate-pulse">
        <LogoMark size={40} />
      </span>
      {label}
    </div>
  );
}

function SectionLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-5 flex items-baseline justify-between gap-3">
      <h2 className="font-display text-[13px] font-semibold uppercase tracking-[0.12em] text-muted [font-stretch:85%]">
        {children}
      </h2>
      {aside && <span className="text-xs text-muted">{aside}</span>}
    </div>
  );
}

function describeZ(z: number): string {
  if (z >= 2) return "much worse than usual";
  if (z >= 1) return "worse than usual";
  if (z <= -1) return "better than usual";
  return "typical for this time";
}

function StatusLine({ pulse, here }: { pulse: Pulse; here: Here }) {
  const [open, setOpen] = useState(false);
  const weather = pulse.weather[0];
  const learning = pulse.history.days < BASELINE_DAYS;
  const parts = [
    weather && `${weather.temperature}° ${weather.short.toLowerCase()}`,
    pulse.city && `${pulse.city.trafficAlerts} buses delayed`,
    pulse.city?.roadJams != null && `${pulse.city.roadJams} road jams`,
    `updated ${ago(pulse.collectedAt)}`,
  ].filter(Boolean);

  return (
    <section className="text-[13px]">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1.5 text-left text-muted">
        <span className="truncate">{parts.join("  ·  ")}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mt-2 grid gap-3 rounded-2xl bg-surface-2 p-4 text-muted">
          {weather && <p>{weather.detail}</p>}
          {pulse.city && (
            <p>
              {pulse.city.trafficAlerts} bus routes are running late, {pulse.city.delayMinutes} minutes in total
              {pulse.city.delayZ != null && `, ${describeZ(pulse.city.delayZ)}`}.
            </p>
          )}
          {pulse.city?.roadJams != null && (
            <p>
              {pulse.city.roadJams} traffic jams on Boston roads, adding about {pulse.city.roadDelayMinutes} minutes of
              delay in total.
            </p>
          )}
          <p>{here ? "Places are sorted by how close they are to you." : "Turn on location to sort places by distance."}</p>
          {learning && (
            <div>
              <p>
                Learning Boston&apos;s rhythm: day {Math.max(1, pulse.history.days)} of {BASELINE_DAYS} (
                {pulse.history.collections.toLocaleString()} snapshots). Until each neighborhood has a few days of
                history, only obvious hotspots and MBTA event alerts show up.
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (pulse.history.days / BASELINE_DAYS) * 100)}%` }} />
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

/** Surges drawn as stops on a T line: each place is a station ringed in its surge kind's line color. */
function SurgesView({ surges }: { surges: Surge[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? surges : surges.slice(0, SURGES_SHOWN);
  if (!surges.length) {
    return (
      <>
        <SectionLabel>Right now</SectionLabel>
        <p className="rounded-2xl bg-surface p-6 text-center text-muted">Nothing unusual right now. Boston is running normal.</p>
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

function KindLegend({ surges }: { surges: Surge[] }) {
  const kinds = [...new Set(surges.map((s) => s.kind))];
  return (
    <span className="flex gap-2.5">
      {kinds.map((k) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full" style={{ background: KIND[k].color }} />
          {KIND[k].label.split(" ")[0]}
        </span>
      ))}
    </span>
  );
}

function SurgeStop({ surge, first, last }: { surge: Surge; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const kind = KIND[surge.kind];
  const learning = surge.confidence === "learning";
  return (
    <li className="relative">
      {/* The line between stations. */}
      <span
        aria-hidden="true"
        className={`absolute left-[25px] w-[3px] bg-border ${first ? "top-[26px]" : "top-0"} ${last ? "h-[26px]" : "bottom-0"} ${first && last ? "hidden" : ""}`}
      />
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="relative flex w-full items-center gap-3.5 px-4 py-3 text-left">
        <span
          className="relative size-[15px] shrink-0 rounded-full border-[3.5px] bg-surface"
          style={{ borderColor: kind.color, opacity: learning ? 0.55 : 1 }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[17px] font-semibold leading-tight [font-stretch:92%]">{surge.place}</span>
          <span className="mt-0.5 block truncate text-[13px] text-muted">
            {surge.events[0]?.name ?? surge.alerts[0]?.label ?? kind.label}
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
          {surge.alerts.map((a) => (
            <p key={a.header} className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-muted">
              {a.header}
            </p>
          ))}
          {surge.events.length > 0 && (
            <ul className="grid gap-1">
              {surge.events.map((e) => (
                <li key={e.id}>
                  <a href={e.url ?? e.sources[0]?.url} target="_blank" rel="noreferrer" className="font-medium underline decoration-border underline-offset-4">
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
          <a href={mapsUrl(`${surge.lat},${surge.lon}`)} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1.5 font-medium text-accent">
            <PinIcon /> Open in Maps
          </a>
        </div>
      )}
    </li>
  );
}

function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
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

/** The next few Boston-local dates as YYYY-MM-DD with weekday and day-of-month labels. */
function upcomingDays(): { date: string; weekday: string; day: string; long: string }[] {
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...opts }).format(d);
  return Array.from({ length: EVENT_DAYS }, (_, i) => {
    const d = new Date(Date.now() + i * 24 * 3600_000);
    return {
      date: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d),
      weekday: i === 0 ? "Today" : fmt(d, { weekday: "short" }),
      day: fmt(d, { day: "numeric" }),
      long: i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmt(d, { weekday: "long", month: "short", day: "numeric" }),
    };
  });
}

async function fetchEvents(date: string, here: Here, init?: RequestInit): Promise<PulseEvent[]> {
  const qs = new URLSearchParams({ date });
  if (here) {
    qs.set("lat", here.lat.toFixed(3));
    qs.set("lon", here.lon.toFixed(3));
  }
  const res = await fetch(`/api/events?${qs}`, { cache: "no-store", ...init });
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
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [votes, setVotes] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState<string[]>([]);
  const [tuning, setTuning] = useState(false);

  useEffect(() => {
    fetch(`/api/saved?device=${deviceId()}`)
      .then((r) => r.json())
      .then((j: { ids?: string[] }) => setSaved(new Set(j.ids ?? [])), () => {});
    fetch(`/api/taste?device=${deviceId()}`)
      .then((r) => r.json())
      .then((j: { votes?: Record<string, number>; muted?: string[] }) => {
        setVotes(j.votes ?? {});
        setMuted(j.muted ?? []);
      }, () => {});
  }, []);

  const postTaste = (body: object) =>
    fetch("/api/taste", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device: deviceId(), ...body }),
    }).catch(() => {});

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
    fetch("/api/saved", {
      method: on ? "POST" : "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device: deviceId(), eventId: id }),
    }).catch(() => {});
  };
  const actions = { here, saved, toggleSave, votes, castVote };

  const key = `${date}|${here?.lat.toFixed(3)}|${here?.lon.toFixed(3)}`;
  useEffect(() => {
    let live = true;
    let gotFresh = false;
    // Cached day first for an instant list, then the network copy replaces it.
    fetchEvents(date, here, CACHED).then((events) => live && !gotFresh && setLoaded({ key, events }), () => {});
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
            <span className={`text-[10px] font-semibold uppercase tracking-[0.1em] ${on ? "opacity-80" : "text-muted"}`}>{d.weekday}</span>
            <span className="font-display text-[22px] font-bold leading-tight tabular-nums [font-stretch:85%]">{d.day}</span>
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
          <Chip key={c} active={category === c} onClick={() => setCategory(category === c ? null : c)}>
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
        <>
          <SectionLabel aside={<RemindHint />}>Your plans</SectionLabel>
          <ul className="divide-y divide-border rounded-2xl bg-surface">
            {plans.map((e) => (
              <BoardRow key={e.id} event={e} {...actions} />
            ))}
          </ul>
        </>
      )}

      {picks.length > 0 && (
        <>
          <SectionLabel aside={selected.long}>Top picks</SectionLabel>
          <ol className="divide-y divide-border rounded-2xl bg-surface">
            {picks.map((e, i) => (
              <PickRow key={e.id} event={e} rank={i + 1} {...actions} />
            ))}
          </ol>
        </>
      )}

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
      {!picks.length && !rest.length && <p className="mt-6 text-center text-sm text-muted">Nothing matches these filters.</p>}
      {updatedAt && <p className="mt-4 text-center text-xs text-muted">Listings updated {ago(updatedAt)}</p>}
    </>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full px-3 py-1.5 font-medium transition-colors ${
        active ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted"
      }`}
    >
      {children}
    </button>
  );
}

function EventTitle({ event: e, className }: { event: PulseEvent; className: string }) {
  return (
    <a href={e.url ?? e.sources[0]?.url} target="_blank" rel="noreferrer" className={className}>
      {e.name}
    </a>
  );
}

function EventPlace({ event: e }: { event: PulseEvent }) {
  const where = [e.venue, e.neighborhood].filter(Boolean).join(" · ");
  const place = eventPlaceQuery(e);
  if (!where) return null;
  if (!place) return <span className="truncate">{where}</span>;
  return (
    <a href={mapsUrl(place)} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 hover:text-foreground">
      <PinIcon />
      <span className="truncate">{where}</span>
    </a>
  );
}

function EventMeta({ event: e }: { event: PulseEvent }) {
  const sites = [...new Set(e.sources.map((s) => s.source))];
  return (
    <p className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
      {e.category && <span>{CATEGORY_LABEL[e.category] ?? e.category}</span>}
      {e.price === "free" && <span className="text-accent">Free</span>}
      <span title={sites.join(", ")}>{sites.length > 1 ? `✓ ${sites.length} sources` : sites[0]}</span>
      {e.distanceKm != null && <span className="font-mono normal-case tracking-normal">{e.distanceKm.toFixed(1)} km</span>}
    </p>
  );
}

type RowActions = {
  here: Here;
  saved: Set<string>;
  toggleSave: (id: string) => void;
  votes: Record<string, number>;
  castVote: (id: string, value: 1 | -1) => void;
};

/** A top pick: the rank in State House gold, then the reason it made the list. */
function PickRow({ event: e, rank, ...actions }: { event: PulseEvent; rank: number } & RowActions) {
  return (
    <li className="flex gap-3.5 px-4 py-4">
      <span className="w-5 shrink-0 text-center font-display text-[26px] font-bold leading-none text-gold tabular-nums [font-stretch:80%]">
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
function BoardRow({ event: e, ...actions }: { event: PulseEvent } & RowActions) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className="w-[58px] shrink-0 pt-px font-mono text-xs tabular-nums text-muted">{e.allDay ? "All day" : time(e.start)}</span>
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

function RemindHint() {
  const on = typeof Notification !== "undefined" && Notification.permission === "granted";
  return <>{on ? "Reminder about an hour before" : "Turn on alerts for reminders"}</>;
}

/** Save (star) and Get there, under each event. */
function EventActions({ event: e, here, saved, toggleSave, votes, castVote }: { event: PulseEvent } & RowActions) {
  const [open, setOpen] = useState(false);
  const isSaved = saved.has(e.id);
  const to = e.lat != null && e.lon != null ? { lat: e.lat, lon: e.lon } : null;
  return (
    <div className="grid gap-2">
      <div className="flex gap-4 text-[13px] font-medium">
        <button
          onClick={() => toggleSave(e.id)}
          aria-pressed={isSaved}
          className={`inline-flex items-center gap-1.5 ${isSaved ? "text-gold" : "text-muted hover:text-foreground"}`}
        >
          <svg viewBox="0 0 24 24" className="size-4" fill={isSaved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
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
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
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

const MOOD_LABEL = { lively: "Lively", "low-key": "Low-key", free: "Free" } as const;
type MoodId = keyof typeof MOOD_LABEL;

async function fetchPlan(date: string, here: Here, mood: MoodId | null): Promise<Plan> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ device: deviceId(), date, mood, ...(here ?? {}) }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

/** One tap: Claude strings two or three of the day's evening events into a night out. */
function PlanCard({ date, label, ...actions }: { date: string; label: string } & RowActions) {
  const [mood, setMood] = useState<MoodId | null>(null);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "loading" } | { kind: "plan"; plan: Plan } | { kind: "error"; message: string }>({
    kind: "idle",
  });

  const go = () => {
    setState({ kind: "loading" });
    fetchPlan(date, actions.here, mood).then(
      (plan) => setState({ kind: "plan", plan }),
      (err) => setState({ kind: "error", message: String(err instanceof Error ? err.message : err) }),
    );
  };

  const evening = label === "Today" ? "tonight" : label === "Tomorrow" ? "tomorrow night" : `${label.split(",")[0]} night`;
  if (state.kind !== "plan") {
    return (
      <section className="mt-4 rounded-2xl bg-harbor p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-[20px] font-bold leading-tight [font-stretch:88%]">Plan {evening}</h2>
            <p className="mt-0.5 text-[13px] text-white/70">Two or three of the best events, in an order that works.</p>
          </div>
          <span className="shrink-0">
            <LogoMark size={30} tile={false} />
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[13px]">
          {(Object.keys(MOOD_LABEL) as MoodId[]).map((m) => (
            <button
              key={m}
              onClick={() => setMood(mood === m ? null : m)}
              aria-pressed={mood === m}
              className={`rounded-full px-3 py-1.5 font-medium ${mood === m ? "bg-white text-harbor" : "bg-white/10 text-white/85"}`}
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

  const { plan } = state;
  const allSaved = plan.stops.every((s) => actions.saved.has(s.event.id));
  return (
    <section className="mt-4 rounded-2xl bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Your night</p>
          <h2 className="font-display text-[20px] font-bold leading-tight [font-stretch:88%]">{plan.title}</h2>
        </div>
        <button onClick={() => setState({ kind: "idle" })} className="shrink-0 text-[13px] font-medium text-muted">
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
                <EventTitle event={s.event} className="font-display text-[16px] font-semibold leading-snug [font-stretch:92%]" />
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
        <button onClick={go} className="text-muted">
          Try another
        </button>
      </div>
    </section>
  );
}

function Leg({ leg, first }: { leg: Plan["stops"][number]["leg"]; first: boolean }) {
  if (leg.walkMin == null && !leg.transit.length) return first ? null : <span className="ml-5 h-3 w-px bg-border" />;
  const ride = leg.transit[0];
  return (
    <div className="flex items-center gap-2 py-1 pl-3 text-[12px] text-muted">
      <span className="h-4 w-px bg-border" />
      {ride ? (
        <>
          <span className="rounded px-1.5 py-0.5 text-[11px] font-bold text-white" style={{ background: `#${ride.color}` }}>
            {ride.name}
          </span>
          <span>
            {ride.fromStop} → {ride.toStop}, leave by {time(ride.leaveAt)}
            {leg.walkMin != null && ` (or ${leg.walkMin} min walk)`}
          </span>
        </>
      ) : (
        <span>{leg.walkMin} min walk{first ? " from you" : ""}</span>
      )}
    </div>
  );
}

function Thumb({ up, active, onClick }: { up: boolean; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={up ? "More like this" : "Less like this"}
      className={`grid size-7 place-items-center rounded-full ${active ? (up ? "bg-accent text-accent-ink" : "bg-foreground text-background") : "text-muted hover:text-foreground"}`}
    >
      <svg
        viewBox="0 0 24 24"
        className={`size-[15px] ${up ? "" : "rotate-180"}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M7 10v11M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 18.6 21H7V10l4-8a3 3 0 0 1 4 3.9Z" />
      </svg>
    </button>
  );
}

async function fetchDirections(from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<Directions> {
  const res = await fetch(`/api/directions?from=${from.lat},${from.lon}&to=${to.lat},${to.lon}`, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

function minutesUntil(iso: string): number {
  return Math.round((Date.parse(iso) - Date.now()) / 60_000);
}

/** Live single-seat T and bus options from where you are, with a Maps fallback for anything more complex. */
function GetThere({ from, to }: { from: { lat: number; lon: number }; to: { lat: number; lon: number } }) {
  const [result, setResult] = useState<{ ok: Directions } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetchDirections(from, to).then(
      (ok) => live && setResult({ ok }),
      (err) => live && setResult({ error: String(err instanceof Error ? err.message : err) }),
    );
    return () => {
      live = false;
    };
    // Directions are for where you were when you asked; don't refetch on every GPS update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid gap-2.5 rounded-xl bg-surface-2 p-3 text-[13px]">
      {!result && <p className="text-muted">Checking live departures…</p>}
      {result && "error" in result && <p className="text-muted">Couldn&apos;t get departures: {result.error}</p>}
      {result && "ok" in result && (
        <>
          {result.ok.options.length === 0 && <p className="text-muted">No direct T or bus in the next 45 minutes.</p>}
          {result.ok.options.map((o) => {
            const leave = minutesUntil(o.leaveAt);
            return (
              <div key={o.route} className="grid gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white" style={{ background: `#${o.color}` }}>
                    {o.name}
                  </span>
                  <span className="font-medium">{leave <= 0 ? "Leave now" : `Leave in ${leave} min`}</span>
                  <span className="ml-auto font-mono text-xs text-muted">arrive {time(o.arriveAt)}</span>
                </div>
                <p className="text-muted">
                  {o.fromStop} → {o.toStop} · {o.walkToStopMin} min walk, {o.rideMin} min ride, {o.walkFromStopMin} min walk
                </p>
              </div>
            );
          })}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-2 text-muted">
            <span>Walking: {result.ok.walkMin} min</span>
            <a href={transitUrl(from, to)} target="_blank" rel="noreferrer" className="font-medium text-accent">
              Directions in Maps
            </a>
          </div>
        </>
      )}
    </div>
  );
}
