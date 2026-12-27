import { getDb } from "@/server/db/client";
import { forCity, requireCron, serverError } from "@/server/http";
import { refreshPlaces } from "@/server/places/discover";

export const maxDuration = 300;

/** Refreshes the city's places: OpenStreetMap, the model's screening, and a few web searches. Called weekly. */
async function handleGet(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  try {
    return Response.json(await refreshPlaces(await getDb()));
  } catch (err) {
    return serverError("discover", err, "The places refresh failed; see the server logs.");
  }
}

export const GET = forCity(handleGet);
