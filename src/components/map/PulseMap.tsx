"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { cityAt } from "@/cities";
import { useCity } from "@/client/cityStore";
import { time } from "@/client/format";
import { KIND } from "@/client/kinds";
import { showPlanOnMap, usePlan } from "@/client/planStore";
import type { Pulse } from "@/server/pulse/surge";

// OpenFreeMap's vector "liberty" style: full color, no API key, and sharp at any zoom or
// screen density. Night mode dims the map canvas in globals.css; markers are HTML on top,
// so their colors stay exact.
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ROUTE_SOURCE = "plan-route";

// Served from public/ (copied at build time); bundlers don't emit MapLibre's worker reliably.
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

type Point = { lat: number; lon: number };

/** One marker the map should show. `look` changes when its appearance does. */
interface Wanted {
  key: string;
  at: Point;
  look: string;
  build: () => { el: HTMLElement; popup?: HTMLElement };
}

/** Markers are HTML, but colors still come from the theme tokens. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function dot(size: number, fill: string, opacity = 1): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${fill};border:2px solid #fff;opacity:${opacity};box-shadow:0 1px 3px rgb(0 0 0/.35);cursor:pointer`;
  return el;
}

function numbered(n: number, fill: string): HTMLElement {
  const el = dot(26, fill);
  el.style.cssText += ";display:grid;place-items:center;color:#fff;font:700 13px/1 system-ui,sans-serif";
  el.textContent = String(n);
  return el;
}

/** Popup content built with textContent: event names come from scraped sites. */
function card(title: string, lines: string[]): HTMLElement {
  const el = document.createElement("div");
  const h = document.createElement("strong");
  h.textContent = title;
  el.append(h);
  for (const l of lines.filter(Boolean)) {
    const p = document.createElement("div");
    p.textContent = l;
    el.append(p);
  }
  return el;
}

/** Re-renders when the phone switches between light and dark, so marker colors follow. */
function useColorScheme(): string {
  const [scheme, setScheme] = useState("light");
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setScheme(mq.matches ? "dark" : "light");
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return scheme;
}

export default function PulseMap({ pulse, here }: { pulse: Pulse; here: Point | null }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const shown = useRef(new Map<string, { marker: maplibregl.Marker; look: string }>());
  const city = useCity();
  // Open on you when you're in this city, else on the city itself. (The map is remounted per city.)
  const firstCenter = useRef<Point>(here && cityAt(here)?.id === city.id ? here : city.center);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const scheme = useColorScheme();
  const { plan, onMap } = usePlan();

  useEffect(() => {
    if (!container.current) return;
    // A map that can't start (no WebGL, blocked tiles) should only cost this tab, not the app.
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: container.current,
        style: STYLE,
        center: [firstCenter.current.lon, firstCenter.current.lat],
        zoom: 12.6,
        attributionControl: { compact: true },
      });
    } catch (err) {
      queueMicrotask(() => setFailed(err instanceof Error ? err.message : String(err)));
      return;
    }
    m.on("error", (e) => console.warn("map:", e.error?.message ?? e));
    m.on("load", () => setReady(true));
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
    map.current = m;
    const markers = shown.current;
    return () => {
      markers.clear();
      m.remove();
      map.current = null;
    };
  }, []);

  // Markers are matched by key and only rebuilt when their look changes, so an open popup
  // survives the 3-minute refresh and location updates just move the "you" dot.
  const hereKey = here ? `${here.lat.toFixed(5)},${here.lon.toFixed(5)}` : "";
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const wanted: Wanted[] = [];

    for (const c of pulse.cells) {
      if (c.z == null || Math.abs(c.z) < 1) continue;
      const color = token(c.z > 0 ? "--kind-arrivals" : "--kind-exodus");
      const size = 8 + Math.min(10, Math.round(Math.abs(c.z) * 3));
      wanted.push({
        key: `cell:${c.cell}`,
        at: c,
        look: `${color}|${size}|${c.fill}`,
        build: () => ({
          el: dot(size, color, 0.75),
          popup: card(c.z! > 0 ? "Busier than usual" : "Quieter than usual", [
            c.fill != null ? `Bike docks ${Math.round(c.fill * 100)}% full` : "No bike docks here",
          ]),
        }),
      });
    }
    for (const e of pulse.events) {
      if (e.lat == null || e.lon == null) continue;
      const pick = e.pickRank != null;
      const color = token(pick ? "--pick" : "--muted");
      wanted.push({
        key: `event:${e.id}`,
        at: { lat: e.lat, lon: e.lon },
        look: `${color}|${pick}|${e.name}`,
        build: () => ({
          el: dot(pick ? 13 : 8, color),
          popup: card(e.name, [
            [e.venue, e.allDay ? "All day" : time(e.start)].filter(Boolean).join(" · "),
            e.why ?? "",
          ]),
        }),
      });
    }
    for (const s of pulse.surges) {
      const color = token(KIND[s.kind].token);
      const size = 18 + Math.min(14, Math.round(s.score * 3));
      wanted.push({
        key: `surge:${s.id}`,
        at: s,
        look: `${color}|${size}|${s.reasons.join("/")}`,
        build: () => ({ el: dot(size, color, 0.85), popup: card(s.place, [KIND[s.kind].label, ...s.reasons]) }),
      });
    }
    if (plan && onMap) {
      const accent = token("--accent");
      plan.stops.forEach((s, i) => {
        if (s.event.lat == null || s.event.lon == null) return;
        wanted.push({
          key: `plan:${i}:${s.event.id}`,
          at: { lat: s.event.lat, lon: s.event.lon },
          look: `${accent}|${i}`,
          build: () => ({
            el: numbered(i + 1, accent),
            popup: card(`${i + 1}. ${s.event.name}`, [time(s.event.start), s.note]),
          }),
        });
      });
    }
    if (here) {
      const color = token("--accent");
      wanted.push({ key: "you", at: here, look: color, build: () => ({ el: dot(16, color) }) });
    }

    const keep = new Set(wanted.map((w) => w.key));
    for (const [key, { marker }] of shown.current) {
      if (!keep.has(key)) {
        marker.remove();
        shown.current.delete(key);
      }
    }
    for (const w of wanted) {
      const current = shown.current.get(w.key);
      if (current && current.look === w.look) {
        current.marker.setLngLat([w.at.lon, w.at.lat]);
        continue;
      }
      current?.marker.remove();
      const { el, popup } = w.build();
      const marker = new maplibregl.Marker({ element: el }).setLngLat([w.at.lon, w.at.lat]);
      if (popup) marker.setPopup(new maplibregl.Popup({ offset: 12, closeButton: false }).setDOMContent(popup));
      shown.current.set(w.key, { marker: marker.addTo(m), look: w.look });
    }
    // `here` is read through hereKey so GPS jitter with the same position doesn't rerun this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulse, hereKey, plan, onMap, scheme]);

  // The plan's route: from you through each stop, as a dashed line under the markers.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const points = [
      ...(here ? [here] : []),
      ...(plan?.stops ?? []).flatMap((s) =>
        s.event.lat != null && s.event.lon != null ? [{ lat: s.event.lat, lon: s.event.lon }] : [],
      ),
    ];
    const visible = !!plan && onMap && points.length >= 2;
    const data: GeoJSON.Feature = {
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: visible ? points.map((p) => [p.lon, p.lat]) : [] },
    };
    const source = m.getSource(ROUTE_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      m.addSource(ROUTE_SOURCE, { type: "geojson", data });
      m.addLayer({
        id: ROUTE_SOURCE,
        type: "line",
        source: ROUTE_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": token("--accent"), "line-width": 4, "line-dasharray": [1.5, 1.5], "line-opacity": 0.9 },
      });
    }
    if (visible) {
      const bounds = new maplibregl.LngLatBounds();
      for (const p of points) bounds.extend([p.lon, p.lat]);
      m.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 600 });
    }
    // Refit only when the plan or its visibility changes, not on every location update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, plan, onMap]);

  // Markers rebuild on a theme change; the route line is a map layer, so recolor it here.
  useEffect(() => {
    const m = map.current;
    if (m && ready && m.getLayer(ROUTE_SOURCE)) m.setPaintProperty(ROUTE_SOURCE, "line-color", token("--accent"));
  }, [scheme, ready]);

  if (failed) {
    return (
      <div className="grid h-full place-items-center p-6 text-center text-sm text-muted">
        {/webgl/i.test(failed)
          ? "This browser can't draw the map (it needs WebGL 2)."
          : "The map couldn't start on this device."}{" "}
        The Now and Events tabs still work.
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      {plan && (
        <button
          onClick={() => showPlanOnMap(!onMap)}
          aria-pressed={onMap}
          className={`absolute right-3 top-3 rounded-full px-3.5 py-2 text-[13px] font-semibold shadow-md ${
            onMap ? "bg-accent text-accent-ink" : "bg-surface text-foreground"
          }`}
        >
          {onMap ? "Hide plan" : "Show plan"}
        </button>
      )}
    </div>
  );
}
