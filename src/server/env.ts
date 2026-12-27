import "server-only";
import { APP } from "@/cities";

/**
 * Every setting the server reads, in one place. Read lazily (functions, not constants) so
 * tests can set variables before calling in.
 */
const read = (name: string) => process.env[name] || undefined;

export const env = {
  /** Postgres (Neon). Unset locally to use an embedded PGlite database. */
  databaseUrl: () => read("DATABASE_URL"),
  pgliteDir: () => read("PGLITE_DIR") ?? ".data/pglite",
  onVercel: () => !!read("VERCEL"),
  /** Shared secret the schedulers send as `Authorization: Bearer …`. */
  cronSecret: () => read("CRON_SECRET"),
  anthropicKey: () => read("ANTHROPIC_API_KEY"),
  eventsModel: () => read("EVENTS_MODEL") ?? "claude-haiku-4-5",
  /** Days of events to gather (1-14; anything else falls back to 7). */
  eventsDays: () => {
    const n = Number(read("EVENTS_DAYS") ?? 7);
    return Number.isInteger(n) && n >= 1 && n <= 14 ? n : 7;
  },
  mbtaKey: () => read("MBTA_API_KEY"),
  /** NYC: MTA Bus Time key (register.developer.obanyc.com), for bus positions and crowding. Optional. */
  mtaBusTimeKey: () => read("MTA_BUSTIME_KEY"),
  tomtomKey: () => read("TOMTOM_API_KEY"),
  /** The owner's device ids, comma-separated, whose taste shapes picks for everyone. Optional. */
  ownerDevices: () =>
    (read("OWNER_DEVICES") ?? "")
      .split(",")
      .map((d) => d.trim())
      .filter((d) => /^[0-9a-f-]{36}$/.test(d)),
  ticketmasterKey: () => read("TICKETMASTER_API_KEY"),
  vapidPublicKey: () => read("VAPID_PUBLIC_KEY"),
  vapidPrivateKey: () => read("VAPID_PRIVATE_KEY"),
  vapidSubject: () => read("VAPID_SUBJECT") ?? APP.siteUrl,
};

/** Settings the deployed app needs to do its whole job; reported by the health check. */
export function missingProductionSettings(): string[] {
  const required: [string, string | undefined][] = [
    ["DATABASE_URL", env.databaseUrl()],
    ["CRON_SECRET", env.cronSecret()],
    ["ANTHROPIC_API_KEY", env.anthropicKey()],
    ["VAPID_PUBLIC_KEY", env.vapidPublicKey()],
    ["VAPID_PRIVATE_KEY", env.vapidPrivateKey()],
  ];
  return required.filter(([, v]) => !v).map(([k]) => k);
}
