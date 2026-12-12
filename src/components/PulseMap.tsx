"use client";

import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from "react-leaflet";
import { BOSTON } from "@/lib/geo";
import type { Pulse } from "@/lib/surge";
import { KIND } from "./kinds";

const DARK = typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
// Esri's canvas basemaps don't need an API key (CARTO's now do).
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas";
const SHADE = DARK ? "Dark" : "Light";
const BASE_TILES = `${ESRI}/World_${SHADE}_Gray_Base/MapServer/tile/{z}/{y}/{x}`;
const LABEL_TILES = `${ESRI}/World_${SHADE}_Gray_Reference/MapServer/tile/{z}/{y}/{x}`;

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
      <TileLayer url={BASE_TILES} maxZoom={16} attribution="Esri, HERE, Garmin, &copy; OpenStreetMap contributors" />
      <TileLayer url={LABEL_TILES} maxZoom={16} />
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
      {pulse.events.map((e) =>
        e.lat == null || e.lon == null ? null : (
          <CircleMarker
            key={e.id}
            center={[e.lat, e.lon]}
            radius={e.pickRank != null ? 7 : 4}
            pathOptions={{ color: "var(--event)", fillColor: "var(--event)", fillOpacity: 0.8, weight: 1 }}
          >
            <Popup>
              <strong>{e.name}</strong>
              <br />
              {e.venue} · {new Date(e.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
              {e.why && <div>{e.why}</div>}
            </Popup>
          </CircleMarker>
        ),
      )}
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
