import "server-only";
import type { FoundPlace } from "@/server/places/store";

/**
 * Places added to Boston's catalog by hand: ones worth knowing that the weekly searches
 * haven't turned up. Saved on every places refresh (so edits here win), then checked against
 * their own sites like any other.
 */
export const places: FoundPlace[] = [
  {
    name: "Crafts Zone Studio",
    kind: "crafts",
    blurb: "Walk-in DIY studio: tufting, candles, fluid art, jewelry and 30+ crafts, pay by project",
    address: "229 Harvard St, Brookline",
    neighborhood: "Coolidge Corner",
    url: "https://www.crafts.zone/",
    instagram: "craftszone_boston",
    schedule: "Mon–Thu 1–9 PM; projects from about $30",
    sessions: [],
    lat: 42.3406947,
    lon: -71.1206199,
  },
  {
    // The screening kept leaving it out; brought back by the owner.
    name: "Eugene Galleries, Inc.",
    kind: "art",
    blurb: "Tiny Beacon Hill shop of antique maps and prints, especially old Boston",
    address: "76 Charles St, Boston",
    neighborhood: "Beacon Hill",
    url: "http://www.eugenegalleries.com/",
    instagram: null,
    schedule: null,
    sessions: [],
    lat: null,
    lon: null,
  },
];
