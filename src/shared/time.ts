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
