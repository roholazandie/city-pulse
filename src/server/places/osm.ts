import "server-only";
import { currentCity } from "@/cities";
import { instagramHandle, type PlaceKind } from "@/shared/places";

/**
 * The broad, free base of the places catalog: everything OpenStreetMap knows in the city
 * that you can go and do something at. It's noisy (outdoor boulders, community garden
 * plots, chain bowling alleys); the model screens each new one once.
 */

const OVERPASS = "https://overpass-api.de/api/interpreter";
// Overpass refuses (406) user agents that carry a URL, like the one the listing fetches use.
const USER_AGENT = "CityPulse/1.0 (personal places catalog)";

// Each selector, with the kind a place gets until the model says otherwise.
const SELECTORS: [selector: string, kind: PlaceKind][] = [
  ['["amenity"="arts_centre"]', "art"],
  ['["tourism"="gallery"]', "art"],
  ['["amenity"="studio"]', "art"],
  ['["shop"~"^(art|craft)$"]', "crafts"],
  ['["craft"~"^(pottery|ceramics|glass|jeweller|woodworker|blacksmith|printmaker|sculptor)$"]', "crafts"],
  ['["leisure"="hackerspace"]', "making"],
  ['["leisure"~"^(escape_game|amusement_arcade|miniature_golf|bowling_alley)$"]', "games"],
  ['["shop"="games"]', "games"],
  ['["sport"~"climbing|bouldering|fencing|archery|circus"]["leisure"]', "movement"],
  ['["leisure"~"^(dance|trampoline_park)$"]', "movement"],
  ['["amenity"="dancing_school"]', "movement"],
  ['["amenity"="music_school"]', "music"],
  ['["tourism"="museum"]', "curious"],
  ['["amenity"="planetarium"]', "curious"],
  ['["tourism"="attraction"]', "curious"],
  ['["leisure"="garden"]["website"]', "outdoors"],
  ['["leisure"="garden"]["garden:type"="botanical"]', "outdoors"],
];

export interface OsmPlace {
  id: string;
  name: string;
  kind: PlaceKind;
  lat: number;
  lon: number;
  url: string | null;
  instagram: string | null;
  address: string | null;
  /** The tags that tell the model what the place is. */
  tags: Record<string, string>;
}

const KEPT_TAGS = /^(amenity|leisure|tourism|shop|craft|sport|club|description|opening_hours|operator|brand|fee|garden:type|museum|attraction|artwork_type)$/;

function query(): string {
  const { south, west, north, east } = currentCity().bbox;
  const box = `(${south},${west},${north},${east})`;
  return `[out:json][timeout:120];(${SELECTORS.map(([s]) => `nwr${s}["name"]${box};`).join("")});out center tags;`;
}

/** Which selector an element came from, for its starting kind. */
function kindOf(tags: Record<string, string>): PlaceKind {
  for (const [selector, kind] of SELECTORS) {
    const pairs = [...selector.matchAll(/\["([^"]+)"(?:(=|~)"([^"]+)")?\]/g)];
    const ok = pairs.every(([, k, op, v]) => {
      const t = tags[k];
      if (t == null) return false;
      if (!op) return true;
      return op === "=" ? t === v : new RegExp(v).test(t);
    });
    if (ok) return kind;
  }
  return "curious";
}

export function parseOverpass(json: {
  elements?: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[];
}): OsmPlace[] {
  const out: OsmPlace[] = [];
  for (const e of json.elements ?? []) {
    const tags = e.tags ?? {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (!tags.name || lat == null || lon == null) continue;
    // Natural crags and boulders tagged with a sport aren't places you walk into.
    if (tags.natural || tags.climbing) continue;
    const listed = (tags.website ?? tags["contact:website"] ?? "").split(";")[0].trim();
    // "www.example.org" without a scheme would be a relative link and an unfetchable page.
    const website = !listed ? null : /^https?:\/\//i.test(listed) ? listed : `https://${listed}`;
    // Some list their Instagram as their website.
    const websiteIsInstagram = !!website && /instagram\.com/i.test(website);
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    out.push({
      id: `osm:${e.type}/${e.id}`,
      name: tags.name,
      kind: kindOf(tags),
      lat,
      lon,
      url: websiteIsInstagram ? null : website,
      instagram: instagramHandle(tags["contact:instagram"] ?? tags.instagram) ?? (websiteIsInstagram ? instagramHandle(website) : null),
      address: street ? [street, tags["addr:city"]].filter(Boolean).join(", ") : null,
      tags: Object.fromEntries(Object.entries(tags).filter(([k]) => KEPT_TAGS.test(k))),
    });
  }
  return out;
}

export async function fetchOsmPlaces(): Promise<OsmPlace[]> {
  const res = await fetch(OVERPASS, {
    method: "POST",
    headers: { "user-agent": USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query() }),
    cache: "no-store",
    signal: AbortSignal.timeout(150_000),
  });
  if (!res.ok) throw new Error(`Overpass ${res.status}`);
  return parseOverpass(await res.json());
}
