export const BOSTON = { lat: 42.3555, lon: -71.0605 };
import { TZ } from "./time";

// ~670m x ~660m cells at Boston's latitude.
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

const PLACES: [string, number, number][] = [
  ["Back Bay", 42.3503, -71.081],
  ["Copley", 42.3497, -71.0776],
  ["South End", 42.3413, -71.0723],
  ["Fenway / Kenmore", 42.3467, -71.0972],
  ["Longwood", 42.3376, -71.1048],
  ["Mission Hill", 42.333, -71.103],
  ["Downtown Crossing", 42.3555, -71.0605],
  ["Financial District", 42.3559, -71.055],
  ["Chinatown / Theater District", 42.351, -71.0625],
  ["Beacon Hill", 42.3588, -71.0707],
  ["West End / TD Garden", 42.3655, -71.0615],
  ["North End", 42.3647, -71.0542],
  ["Seaport", 42.3505, -71.043],
  ["Fort Point", 42.351, -71.05],
  ["South Boston", 42.3381, -71.0476],
  ["Charlestown", 42.3782, -71.0602],
  ["East Boston", 42.375, -71.039],
  ["Kendall Square", 42.3629, -71.0861],
  ["MIT", 42.3592, -71.0935],
  ["Central Square", 42.3654, -71.1037],
  ["Inman Square", 42.374, -71.101],
  ["Harvard Square", 42.3736, -71.119],
  ["Porter Square", 42.3884, -71.1191],
  ["Davis Square", 42.3967, -71.1223],
  ["Union Square", 42.3796, -71.0935],
  ["East Cambridge / Lechmere", 42.3705, -71.077],
  ["Assembly Row", 42.3925, -71.077],
  ["BU", 42.3505, -71.1054],
  ["Allston", 42.3539, -71.1337],
  ["Brighton", 42.3499, -71.1563],
  ["Coolidge Corner", 42.342, -71.1215],
  ["Jamaica Plain", 42.3097, -71.1151],
  ["Roxbury / Nubian Sq", 42.3292, -71.0839],
  ["Andrew / South Bay", 42.33, -71.057],
  ["Dorchester", 42.3005, -71.0615],
  ["Savin Hill", 42.317, -71.065],
  ["Roslindale", 42.287, -71.129],
  ["Chelsea", 42.3918, -71.0328],
  ["Everett", 42.4084, -71.0537],
  ["Medford / Tufts", 42.4075, -71.119],
  ["Malden", 42.4251, -71.0662],
  ["Watertown", 42.365, -71.183],
];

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
  let best = PLACES[0][0];
  let bestD = Infinity;
  for (const [name, lat, lon] of PLACES) {
    const d = distanceKm(p, { lat, lon });
    if (d < bestD) [best, bestD] = [name, d];
  }
  return bestD < 1.5 ? best : `near ${best}`;
}

/** Half-hour slot of the day (0-47) and weekday (0=Sun) in Boston time. */
export function localSlot(date: Date): { slot: number; dow: number; weekend: boolean } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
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

/** YYYY-MM-DD in Boston time. */
export function localDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
