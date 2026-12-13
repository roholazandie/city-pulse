import { walkMinutesForKm } from "@/shared/geo";
import { cityTime } from "@/shared/time";

export function ago(iso: string | null): string {
  if (!iso) return "never";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** "12 min walk", using the same estimate as directions and plans. */
export function walk(km: number): string {
  const min = walkMinutesForKm(km);
  return km < 0.1 ? "right here" : min < 60 ? `${min} min walk` : `${(min / 60).toFixed(1)} h walk`;
}

/** "7:30 PM" in the city's time. */
export const time = (iso: string) => cityTime(iso);

export function minutesUntil(iso: string): number {
  return Math.round((Date.parse(iso) - Date.now()) / 60_000);
}

export function describeZ(z: number): string {
  if (z >= 2) return "much worse than usual";
  if (z >= 1) return "worse than usual";
  if (z <= -1) return "better than usual";
  return "typical for this time";
}
