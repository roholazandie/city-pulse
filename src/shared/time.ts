/** Boston-local formatting shared by the server, notifications and the app. */
export const TZ = "America/New_York";

/** "7:30 PM" */
export function bostonTime(when: string | Date): string {
  return new Date(when).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

/** "Saturday, December 12, 2026 at 2:38 PM" */
export function bostonDateTime(when: string | Date): string {
  return new Date(when).toLocaleString("en-US", { timeZone: TZ, dateStyle: "full", timeStyle: "short" });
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

/** Hour of the day (0-23) in Boston. */
export function bostonHour(when: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(when));
}
