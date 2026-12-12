"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { BOSTON } from "@/lib/geo";
import type { Pulse } from "@/lib/surge";
import { KIND } from "./kinds";

// OpenFreeMap's vector "liberty" style: full color, no API key, and sharp at any zoom or
// screen density. Night mode dims the map canvas in globals.css; markers are HTML on top,
// so their colors stay exact.
const STYLE = "https://tiles.openfreemap.org/styles/liberty";

// Served from public/ (copied at build time); bundlers don't emit MapLibre's worker reliably.
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

type Point = { lat: number; lon: number };

/** Markers are HTML, but colors still come from the theme tokens. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function dot(size: number, fill: string, ring: string, opacity = 1): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${fill};border:2px solid ${ring};opacity:${opacity};box-shadow:0 1px 3px rgb(0 0 0/.35);cursor:pointer`;
  return el;
}

/** Popup content built with textContent: event names come from scraped sites. */
function card(title: string, lines: string[]): HTMLElement {
  const el = document.createElement("div");
  const h = document.createElement("strong");
  h.textContent = title;
  el.append(h);
  for (const l of lines) {
    const p = document.createElement("div");
    p.textContent = l;
    el.append(p);
  }
  return el;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

export default function PulseMap({ pulse, here }: { pulse: Pulse; here: Point | null }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const firstCenter = useRef<Point>(here ?? BOSTON);
  const [failed, setFailed] = useState<string | null>(null);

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
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const mk of markers.current) mk.remove();
    markers.current = [];
    const add = (p: Point, el: HTMLElement, popup?: HTMLElement) => {
      const mk = new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]);
      if (popup) mk.setPopup(new maplibregl.Popup({ offset: 12, closeButton: false }).setDOMContent(popup));
      markers.current.push(mk.addTo(m));
    };

    // Areas noticeably busier (orange) or quieter (blue) than usual; typical ones are left off.
    for (const c of pulse.cells) {
      if (c.z == null || Math.abs(c.z) < 1) continue;
      add(
        c,
        dot(8 + Math.min(10, Math.abs(c.z) * 3), token(c.z > 0 ? "--t-orange" : "--t-blue"), "#ffffff", 0.75),
        card(c.z > 0 ? "Busier than usual" : "Quieter than usual", [
          c.fill != null ? `Bike docks ${Math.round(c.fill * 100)}% full` : "No bike docks here",
        ]),
      );
    }
    for (const e of pulse.events) {
      if (e.lat == null || e.lon == null) continue;
      const pick = e.pickRank != null;
      add(
        { lat: e.lat, lon: e.lon },
        dot(pick ? 13 : 8, token(pick ? "--gold" : "--muted"), "#ffffff"),
        card(e.name, [[e.venue, e.allDay ? "All day" : time(e.start)].filter(Boolean).join(" · "), e.why ?? ""].filter(Boolean)),
      );
    }
    for (const s of pulse.surges) {
      add(
        s,
        dot(18 + Math.min(14, s.score * 3), token(KIND[s.kind].line), "#ffffff", 0.85),
        card(s.place, [KIND[s.kind].label, ...s.reasons]),
      );
    }
    if (here) add(here, dot(16, token("--accent"), "#ffffff"));
  }, [pulse, here]);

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
  return <div ref={container} className="h-full w-full" />;
}
