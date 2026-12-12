"use client";

import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from "react-leaflet";
import { BOSTON } from "@/lib/geo";
import type { Pulse } from "@/lib/surge";
import { KIND } from "./kinds";

const DARK = typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
const TILES = `https://{s}.basemaps.cartocdn.com/${DARK ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png`;

/** Blue when emptier than usual, orange when fuller; grey when there's no baseline. */
function cellColor(z: number | null): string {
  if (z == null) return "#8a8f99";
  if (z >= 1) return "#ff7a45";
  if (z <= -1) return "#4dabf7";
  return "#8a8f99";
}

export default function PulseMap({ pulse, here }: { pulse: Pulse; here: { lat: number; lon: number } | null }) {
  const center = here ?? BOSTON;
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={13} className="h-full w-full" scrollWheelZoom>
      <TileLayer
        url={TILES}
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>'
      />
      {pulse.cells.map((c) => (
        <CircleMarker
          key={c.cell}
          center={[c.lat, c.lon]}
          radius={4 + Math.min(6, Math.abs(c.z ?? 0) * 2)}
          pathOptions={{ color: cellColor(c.z), fillOpacity: 0.35, weight: 1 }}
        >
          <Tooltip>
            {c.fill != null ? `Docks ${Math.round(c.fill * 100)}% full` : "No bike docks"}
            {c.z != null && ` (z ${c.z.toFixed(1)})`} · crowding {c.load.toFixed(1)}
          </Tooltip>
        </CircleMarker>
      ))}
      {pulse.surges.map((s) => (
        <CircleMarker
          key={s.id}
          center={[s.lat, s.lon]}
          radius={10 + Math.min(10, s.score * 2)}
          pathOptions={{ color: KIND[s.kind].color, fillColor: KIND[s.kind].color, fillOpacity: 0.55, weight: 2 }}
        >
          <Popup>
            <strong>{s.place}</strong>
            <br />
            {KIND[s.kind].label} · signal {s.score.toFixed(1)}
            {s.reasons.map((r) => (
              <div key={r}>{r}</div>
            ))}
          </Popup>
        </CircleMarker>
      ))}
      {here && (
        <CircleMarker
          center={[here.lat, here.lon]}
          radius={7}
          pathOptions={{ color: "#fff", fillColor: "#1c7ed6", fillOpacity: 1, weight: 3 }}
        >
          <Tooltip>You</Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
