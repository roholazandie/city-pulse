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
];
