"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { Pulse, Surge } from "@/lib/surge";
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
  const [tab, setTab] = useState<"list" | "map">("list");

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
        <button
          onClick={refresh}
          disabled={loading}
          className="rounded-full border border-border bg-surface px-3 py-1.5 text-sm disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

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

      <nav className="mt-4 grid grid-cols-2 rounded-xl border border-border bg-surface p-1 text-sm">
        {(["list", "map"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-lg py-1.5 capitalize ${tab === t ? "bg-background font-medium" : "text-muted"}`}
          >
            {t === "list" ? "Surges" : "Map"}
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

          {pulse.events.length > 0 && (
            <>
              <h2 className="mt-4 text-sm font-medium text-muted uppercase tracking-wide">Ticketed events</h2>
              <ul className="rounded-xl border border-border bg-surface divide-y divide-border">
                {pulse.events.map((e) => (
                  <li key={e.url}>
                    <a href={e.url} target="_blank" rel="noreferrer" className="flex justify-between gap-3 p-3 text-sm">
                      <span>
                        <span className="font-medium">{e.name}</span>
                        <span className="block text-muted">{e.venue}</span>
                      </span>
                      <span className="text-right text-muted shrink-0">
                        {time(e.start)}
                        {e.distanceKm != null && <span className="block">{e.distanceKm.toFixed(1)} km</span>}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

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
            <li key={e.url}>
              <a href={e.url} target="_blank" rel="noreferrer" className="underline decoration-border underline-offset-2">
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
