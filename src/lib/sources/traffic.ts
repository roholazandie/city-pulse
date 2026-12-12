// Road incidents from TomTom (optional: needs a free TOMTOM_API_KEY, 2,500 requests/day).
const BBOX = "-71.20,42.28,-70.98,42.42";
const FIELDS =
  "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}";
// TomTom's icon categories.
const JAM = 6;
const ROAD_CLOSED = 8;
const EVENT_WORDS = /parade|event|festival|marathon|procession|demonstration|march|race|concert|game|celebration/i;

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

export async function fetchTraffic(): Promise<Traffic | null> {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return null;
  const params = new URLSearchParams({ key, bbox: BBOX, fields: FIELDS, language: "en-US", timeValidityFilter: "present" });
  const res = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`TomTom ${res.status}`);
  const incidents: Incident[] = (await res.json()).incidents ?? [];

  const jams = incidents.filter((i) => i.properties.iconCategory === JAM);
  const eventClosures = incidents
    .filter((i) => i.properties.iconCategory === ROAD_CLOSED)
    .map((i) => ({ i, description: i.properties.events?.map((e) => e.description).join("; ") ?? "" }))
    .filter(({ description }) => EVENT_WORDS.test(description))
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
