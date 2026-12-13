import { city } from "@/cities";
import { badRequest, pointFromString, serverError } from "@/server/http";
import { cityServer } from "@/cities/server";

/** GET /api/directions?from=lat,lon&to=lat,lon → one-seat T and bus options. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = pointFromString(params.get("from"));
  const to = pointFromString(params.get("to"));
  if (!from || !to) return badRequest("from and to must be lat,lon");
  try {
    return Response.json(await cityServer.transit.directions(from, to));
  } catch (err) {
    return serverError("directions", err, `Couldn't reach the ${city.transit.agency} for live departures.`);
  }
}
