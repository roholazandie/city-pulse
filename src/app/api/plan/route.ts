import { getDb } from "@/server/db/client";
import { makePlan, MOODS, PlanError, type Mood } from "@/server/events/plan";
import { badRequest, forCity, isDevice, pointFromBody, readJson, serverError } from "@/server/http";
import { isIsoDate } from "@/shared/time";

export const maxDuration = 60;

/** POST { device, date?, lat?, lon?, mood? } → a 2-3 stop evening plan. */
async function handlePost(request: Request) {
  const b = await readJson<{ device: string; date: string; lat: number; lon: number; mood: string }>(request);
  if (!isDevice(b.device)) return badRequest("invalid device");
  if (b.date != null && !isIsoDate(b.date)) return badRequest("date must be a real date as YYYY-MM-DD");
  const mood = (MOODS as readonly unknown[]).includes(b.mood) ? (b.mood as Mood) : null;
  try {
    return Response.json(
      await makePlan(await getDb(), { device: b.device, date: b.date, here: pointFromBody(b), mood }),
    );
  } catch (err) {
    if (err instanceof PlanError) return Response.json({ error: err.message }, { status: err.status });
    return serverError("plan", err, "Couldn't plan the night right now. Try again in a minute.");
  }
}

export const POST = forCity(handlePost);
