"use client";

import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from "react-leaflet";
import { BOSTON } from "@/lib/geo";
import type { Pulse } from "@/lib/surge";
import { KIND } from "./kinds";

// Esri's full-color street map needs no API key (CARTO's tiles now do). Dark mode dims it with
// a CSS filter in globals.css rather than switching to a gray basemap.
const TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";

/** SVG attributes can't read CSS variables, so resolve theme tokens to literal colors. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

/** Blue when emptier than usual, orange when fuller; silver when typical or no baseline yet. */
function cellColor(z: number | null): string {
  if (z != null && z >= 1) return token("--t-orange");
  if (z != null && z <= -1) return token("--t-blue");
  return token("--t-silver");
}

export default function PulseMap({ pulse, here }: { pulse: Pulse; here: { lat: number; lon: number } | null }) {
  const center = here ?? BOSTON;
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={13} className="h-full w-full" scrollWheelZoom>
      <TileLayer url={TILES} maxZoom={18} attribution="Esri, HERE, Garmin, &copy; OpenStreetMap contributors" />
      {/* Only cells that differ from their usual level; typical ones would just be noise. */}
      {pulse.cells
        .filter((c) => c.z != null && Math.abs(c.z) >= 1)
        .map((c) => (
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
          pathOptions={{
            color: token(KIND[s.kind].line),
            fillColor: token(KIND[s.kind].line),
            fillOpacity: 0.55,
            weight: 2,
          }}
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
            pathOptions={{
              color: token("--gold"),
              fillColor: token(e.pickRank != null ? "--gold" : "--muted"),
              fillOpacity: 0.85,
              weight: 1,
            }}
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
          pathOptions={{ color: "#ffffff", fillColor: token("--accent"), fillOpacity: 1, weight: 3 }}
        >
          <Tooltip>You</Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
