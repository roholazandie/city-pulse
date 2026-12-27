import "server-only";
import { currentCity } from "@/cities";
import { env } from "../env";

// Road incidents from TomTom (optional: needs a free TOMTOM_API_KEY, 2,500 requests/day),
// over the current city's area (TomTom allows up to 10,000 km²; each city's is under 2,500).
const FIELDS =
  "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}";
// TomTom's icon categories.
const JAM = 6;
const ROAD_CLOSED = 8;
// Whole words only: "Terrace" isn't a race and "prevent" isn't an event. "March" is left out
// because closures often say "until March 2027".
const EVENT_WORDS =
  /\b(parade|special event|event|festival|marathon|road race|procession|demonstration|protest|concert|game|celebration|fireworks)\b/i;

export interface Traffic {
  jams: number;
  delayMinutes: number;
  /** Closures that look like they're for an event, e.g. "Closed due to parade". */
  eventClosures: { id: string; label: string; header: string; lat: number; lon: number }[];
}

type Incident = {
  geometry: { type: string; coordinates: number[] | number[][] };
  properties: {
    id: string;
    iconCategory: number;
    delay?: number;
    from?: string;
    to?: string;
    events?: { description: string }[];
  };
};

function midpoint(g: Incident["geometry"]): { lat: number; lon: number } {
  const pts = (g.type === "Point" ? [g.coordinates] : g.coordinates) as number[][];
  const [lon, lat] = pts[Math.floor(pts.length / 2)];
  return { lat, lon };
}

/** True when a closure's description reads like it's for an event. */
export const isEventClosure = (description: string) => EVENT_WORDS.test(description);

export async function fetchTraffic(): Promise<Traffic | null> {
  const key = env.tomtomKey();
  if (!key) return null;
  const { west, south, east, north } = currentCity().bbox;
  const params = new URLSearchParams({ key, bbox: `${west},${south},${east},${north}`, fields: FIELDS, language: "en-US", timeValidityFilter: "present" });
  const res = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`TomTom ${res.status}`);
  const incidents: Incident[] = (await res.json()).incidents ?? [];

  const jams = incidents.filter((i) => i.properties.iconCategory === JAM);
  const eventClosures = incidents
    .filter((i) => i.properties.iconCategory === ROAD_CLOSED)
    .map((i) => ({ i, description: i.properties.events?.map((e) => e.description).join("; ") ?? "" }))
    .filter(({ description }) => isEventClosure(description))
    .map(({ i, description }) => ({
      id: `tomtom:${i.properties.id}`,
      label: description.replace(/^(road )?closed( due to)?\s*/i, "") || "road closure",
      header: `Road closed${i.properties.from ? ` on ${i.properties.from}` : ""}${i.properties.to ? ` to ${i.properties.to}` : ""}: ${description}`,
      ...midpoint(i.geometry),
    }));
  return {
    jams: jams.length,
    delayMinutes: Math.round(jams.reduce((n, i) => n + (i.properties.delay ?? 0), 0) / 60),
    eventClosures,
  };
}
