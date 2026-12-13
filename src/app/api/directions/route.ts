import { currentCity } from "@/cities";
import { badRequest, forCity, pointFromString, serverError } from "@/server/http";
import { cityServer } from "@/cities/server";

/** GET /api/directions?from=lat,lon&to=lat,lon → one-seat T and bus options. */
async function handleGet(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = pointFromString(params.get("from"));
  const to = pointFromString(params.get("to"));
  if (!from || !to) return badRequest("from and to must be lat,lon");
  try {
    return Response.json(await cityServer().transit.directions(from, to));
  } catch (err) {
    return serverError("directions", err, `Couldn't reach the ${currentCity().transit.agency} for live departures.`);
  }
}

export const GET = forCity(handleGet);
