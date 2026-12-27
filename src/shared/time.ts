import { currentCity } from "@/cities";

/** City-local formatting shared by the server, notifications and the app. */

/** The current city's time zone. */
export const tz = () => currentCity().tz;

/** "7:30 PM" */
export function cityTime(when: string | Date): string {
  return new Date(when).toLocaleTimeString("en-US", { timeZone: tz(), hour: "numeric", minute: "2-digit" });
}

/** "Saturday, December 12, 2026 at 2:38 PM" */
export function cityDateTime(when: string | Date): string {
  return new Date(when).toLocaleString("en-US", { timeZone: tz(), dateStyle: "full", timeStyle: "short" });
}

/** "Sunday, December 13" for a YYYY-MM-DD date. */
export function longDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** A YYYY-MM-DD date `n` calendar days later (never skips or repeats a day across DST). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** True for a real calendar date in YYYY-MM-DD form (so 2026-02-31 is rejected). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return addDays(value, 0) === value;
}

/** Hour of the day (0-23) in the city. */
export function cityHour(when: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz(), hour: "numeric", hourCycle: "h23" }).format(when));
}

/** The UTC instant of a wall-clock time in a time zone, across DST changes. */
export function zonedInstant(y: number, mo: number, d: number, h: number, mi: number, timeZone = tz()): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const shownAt = (t: number) => {
    const parts = fmt.formatToParts(new Date(t));
    const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  };
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The zone's offset at a first guess, then again at the corrected instant (they differ
  // only when the guess lands on the other side of a DST change).
  const first = wall - (shownAt(wall) - wall);
  return wall - (shownAt(first) - first);
}

/**
 * A listed start or end as an instant in the city. Listings give local wall time, so the
 * date and time are read in the city's zone and any ±HH:MM offset is ignored (the model
 * writes it by guess, and gets it wrong across DST changes); a trailing Z is taken as UTC.
 * A bare date is local midnight. Null when it isn't a date.
 */
export function cityInstant(value: string | null | undefined): Date | null {
  const m = value?.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", zone] = m;
  if (zone?.toUpperCase() === "Z") return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
  const t = zonedInstant(+y, +mo, +d, +h, +mi);
  return Number.isFinite(t) ? new Date(t) : null;
}
