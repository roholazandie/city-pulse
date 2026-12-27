"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { CACHED, canUseCache, fetchPulse } from "@/client/api";
import { pickCityFromLocation, useCity } from "@/client/cityStore";
import { ago } from "@/client/format";
import type { Here } from "@/client/types";
import { useTab } from "@/client/useTab";
import Alerts from "@/components/Alerts";
import { CityPicker } from "@/components/CityPicker";
import { LogoMark } from "@/components/Logo";
import { TabBar } from "@/components/TabBar";
import { EventsView } from "@/components/events/EventsView";
import { ExitsView } from "@/components/now/ExitsView";
import { StatusLine } from "@/components/now/StatusLine";
import { SurgesView } from "@/components/now/SurgesView";
import { UnlistedView } from "@/components/now/UnlistedView";
import { PlacesView } from "@/components/places/PlacesView";
import { Chevron, IconButton, Loading } from "@/components/ui";
import type { Pulse } from "@/server/pulse/surge";

export const PulseMap = dynamic(() => import("@/components/map/PulseMap"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading map…</div>,
});

export const REFRESH_MS = 3 * 60_000;

/** The app for the chosen city; switching cities starts it fresh, so nothing carries over. */
export default function PulseApp() {
  const city = useCity();
  return <CityPulse key={city.id} />;
}

function CityPulse() {
  const city = useCity();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [here, setHere] = useState<Here>(null);
  const [tab, setTab] = useTab();
  const [alertsOpen, setAlertsOpen] = useState(false);

  // Paint the last cached pulse at once on launch, then replace it when fresh data arrives.
  const fresh = useRef(false);
  // Responses can arrive out of order (one may have triggered a slow snapshot); only the
  // newest request's answer is shown.
  const latest = useRef(0);
  const load = useCallback((loc: Here) => {
    const id = ++latest.current;
    if (!fresh.current && canUseCache())
      fetchPulse(loc, CACHED).then(
        (p) => !fresh.current && id === latest.current && setPulse(p),
        () => {},
      );
    return fetchPulse(loc).then(
      (p) => {
        if (id !== latest.current) return;
        fresh.current = true;
        setPulse(p);
        setError(null);
      },
      (err) => id === latest.current && setError(err instanceof Error ? err.message : String(err)),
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
      (p) => {
        const loc = { lat: p.coords.latitude, lon: p.coords.longitude };
        setHere(loc);
        pickCityFromLocation(loc);
      },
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
          {/* Tap the mark or the city's name to switch cities. */}
          <button
            onClick={() => setPickerOpen(!pickerOpen)}
            aria-expanded={pickerOpen}
            aria-label={`${city.name}. Switch city`}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <LogoMark size={46} cityId={city.id} />
            <span className="min-w-0 leading-none">
              <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.24em] text-accent">
                <span className="truncate">{city.name}</span>
                <Chevron open={pickerOpen} />
              </span>
              <span className="mt-0.5 block font-display text-[27px] font-bold tracking-tight [font-stretch:80%]">Pulse</span>
            </span>
          </button>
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
        {pickerOpen && <CityPicker onClose={() => setPickerOpen(false)} />}
        <Alerts here={here} open={alertsOpen} />
        {pulse && <StatusLine pulse={pulse} here={here} />}

        {error && (
          <p className="mb-3 rounded-2xl bg-surface-2 px-4 py-3 text-[13px] text-muted">
            {pulse
              ? `Offline or the server didn't answer, so this is the last saved view (${ago(pulse.collectedAt)}). Tap refresh to try again.`
              : `Couldn't load ${city.name}: ${error}. Check your connection and tap refresh.`}
          </p>
        )}
        {!pulse && !error && <Loading label={`Taking ${city.name}'s pulse…`} />}

        {pulse && tab === "surges" && (
          <>
            {/* Older cached pulses predate these fields. */}
            <ExitsView exits={pulse.exits ?? []} asOf={pulse.generatedAt} />
            <SurgesView surges={pulse.surges} />
            {pulse.unlisted && <UnlistedView calendar={pulse.unlisted} />}
          </>
        )}
        {pulse && tab === "events" && <EventsView here={here} updatedAt={pulse.eventsAt} />}
        {tab === "places" && <PlacesView here={here} />}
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
