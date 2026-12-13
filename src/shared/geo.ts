import { currentCity } from "@/cities";
import { tz } from "./time";

// ~670m x ~660m cells at Boston's latitude (narrower further north, wider further south).
const LAT_STEP = 0.006;
const LON_STEP = 0.008;

export function cellOf(lat: number, lon: number): string {
  return `${Math.floor(lat / LAT_STEP)}:${Math.floor(lon / LON_STEP)}`;
}

export function cellCenter(cell: string): { lat: number; lon: number } {
  const [i, j] = cell.split(":").map(Number);
  return { lat: (i + 0.5) * LAT_STEP, lon: (j + 0.5) * LON_STEP };
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}


const WALK_KMH = 4.8;
// Streets aren't straight lines; scale the crow-flies distance to a rough walking distance.
const DETOUR = 1.3;

/** Estimated walking minutes for a straight-line distance (at least 1). */
export function walkMinutesForKm(km: number): number {
  return Math.max(1, Math.round(((km * DETOUR) / WALK_KMH) * 60));
}

/** Estimated walking minutes between two points (at least 1). */
export function walkMinutes(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return walkMinutesForKm(distanceKm(a, b));
}

export function placeName(p: { lat: number; lon: number }): string {
  const { places } = currentCity();
  let best = places[0][0];
  let bestD = Infinity;
  for (const [name, lat, lon] of places) {
    const d = distanceKm(p, { lat, lon });
    if (d < bestD) [best, bestD] = [name, d];
  }
  return bestD < 1.5 ? best : `near ${best}`;
}

/** Half-hour slot of the day (0-47) and weekday (0=Sun) in the city's time. */
export function localSlot(date: Date): { slot: number; dow: number; weekend: boolean } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz(),
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const slot = Number(get("hour")) * 2 + (Number(get("minute")) >= 30 ? 1 : 0);
  return { slot, dow, weekend: dow === 0 || dow === 6 };
}

/** YYYY-MM-DD in the city's time. */
export function localDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz(), year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
