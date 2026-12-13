import { currentCity } from "@/cities";
import { getDb } from "@/server/db/client";
import { eventsByIds } from "@/server/events/store";
import { badRequest, forCity, serverError } from "@/server/http";
import { exitDetail, findExits } from "@/server/transit/exits";

/** GET /api/exit?event=<id> → departures from each nearby station as the crowd leaves, and bikes nearby. */
async function handleGet(request: Request) {
  const id = new URL(request.url).searchParams.get("event");
  if (!id || id.length > 200) return badRequest("event is required");
  try {
    const [plan] = findExits(await eventsByIds(await getDb(), [id]), new Date());
    if (!plan) return Response.json({ error: "No exit advice for that event right now." }, { status: 404 });
    return Response.json({ plan, detail: await exitDetail(plan) });
  } catch (err) {
    return serverError("exit", err, `Couldn't reach the ${currentCity().transit.agency} for departures.`);
  }
}

export const GET = forCity(handleGet);
