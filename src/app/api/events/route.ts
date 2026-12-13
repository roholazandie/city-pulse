import { getDb } from "@/server/db/client";
import { eventsOn } from "@/server/events/store";
import { badRequest, forCity, pointFromQuery, serverError } from "@/server/http";
import { distanceKm, localDate } from "@/shared/geo";
import { isIsoDate } from "@/shared/time";

/** GET /api/events?date=YYYY-MM-DD&lat=&lon= → that local day's events, picks first. */
async function handleGet(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? localDate(new Date());
  if (!isIsoDate(date)) return badRequest("date must be a real date as YYYY-MM-DD");
  const here = pointFromQuery(params);
  try {
    const events = await eventsOn(await getDb(), date, new Date());
    return Response.json({
      date,
      events: here
        ? events.map((e) =>
            e.lat != null && e.lon != null ? { ...e, distanceKm: distanceKm(here, { lat: e.lat, lon: e.lon }) } : e,
          )
        : events,
    });
  } catch (err) {
    return serverError("events", err, "Couldn't load events right now.");
  }
}

export const GET = forCity(handleGet);
