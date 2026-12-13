import { city } from "@/cities";
import { pointFromQuery, serverError } from "@/server/http";
import { getPulse } from "@/server/pulse/surge";

export const maxDuration = 60;

/** GET /api/pulse?lat=&lon= → surges ranked by distance when a location is given. */
export async function GET(request: Request) {
  const here = pointFromQuery(new URL(request.url).searchParams) ?? undefined;
  try {
    return Response.json(await getPulse(here));
  } catch (err) {
    return serverError("pulse", err, `Couldn't load ${city.name}'s pulse right now. Try again in a minute.`);
  }
}
