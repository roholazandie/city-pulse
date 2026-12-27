import { getDb } from "@/server/db/client";
import { badRequest, forCity, requireCron, serverError } from "@/server/http";
import { geocodeEvents } from "@/server/ingest/geocode";
import { notifyExits, notifyReminders, notifySurges } from "@/server/notify/notify";
import { collect } from "@/server/pulse/collect";
import { getPulse } from "@/server/pulse/surge";
import { investigateUnlisted, trackUnlisted } from "@/server/pulse/unlisted";

export const maxDuration = 60;

// Spare seconds after a snapshot go to placing event venues on the map.
const GEOCODE_BUDGET_MS = 15_000;

/** Takes a snapshot, then sends due alerts and reminders. Called every 10 minutes by the scheduler. */
async function handleGet(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((k) => k !== "force" && k !== "city")) return badRequest("unknown parameter");
  try {
    // A skipped snapshot (a page load took one moments ago, or one is running) still gets the
    // follow-ups: alerts are sent once per key, so running them again is harmless, and
    // skipping them would lose a cycle's alerts (exit tips only have a 30-minute window).
    const result = await collect({ force: params.has("force") });

    // Each follow-up is independent: one failing shouldn't lose the snapshot or the others.
    const db = await getDb();
    const step = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (err) {
        console.error(`[collect:${name}]`, err);
        result.errors.push(`${name}: ${err instanceof Error ? err.message : err}`);
        return null;
      }
    };
    const pulse = await step("pulse", () => getPulse(undefined, { refresh: false }));
    const unlisted = pulse
      ? await step("unlisted", async () => {
          const tracked = await trackUnlisted(db, pulse.surges, new Date(pulse.collectedAt ?? result.ts));
          return { tracked, ...(await investigateUnlisted(db)) };
        })
      : null;
    const alerts = pulse ? await step("alerts", () => notifySurges(db, pulse)) : null;
    const exits = pulse ? await step("exits", () => notifyExits(db, pulse)) : null;
    const reminders = await step("reminders", () => notifyReminders(db));
    const geocoded = await step("geocode", () => geocodeEvents(db, GEOCODE_BUDGET_MS));
    return Response.json({ ...result, unlisted, alerts, exits, reminders, geocoded });
  } catch (err) {
    return serverError("collect", err, "The snapshot failed; see the server logs.");
  }
}

export const GET = forCity(handleGet);
