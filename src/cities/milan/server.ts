import "server-only";
// Built by scripts/milan-metro.ts from the city's open GTFS; refreshed weekly by a workflow.
import metro from "@/cities/milan/metro.json";
import { listingPages } from "@/cities/milan/sources";
import { venues } from "@/cities/milan/venues";
import type { CityServer } from "@/cities/server";
import { timetableProvider, type Timetable } from "@/server/transit/timetable";

/** ATM's metro lines in their own colors, with dark text on M3's yellow. */
const LINES: Record<string, { color: string; textColor?: string }> = {
  M1: { color: "E3001B" },
  M2: { color: "00A04F" },
  M3: { color: "FFC700", textColor: "000000" },
  M4: { color: "0055A4" },
  M5: { color: "A05EAA" },
};
const style = (route: string) => ({ name: route, ...(LINES[route] ?? { color: "808080" }) });

export const milanServer: CityServer = { listingPages, venues, transit: timetableProvider(metro as unknown as Timetable, style) };
