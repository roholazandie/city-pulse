import { getDb } from "@/server/db/client";
import { forCity, requireCron, serverError } from "@/server/http";
import { refreshPlaces } from "@/server/places/discover";
import { verifyPlaces } from "@/server/places/verify";
import { saveHandAdded } from "@/server/places/store";
import type { Usage } from "@/server/ingest/llm";
import { currentCity } from "@/cities";

export const maxDuration = 300;

/**
 * Refreshes the city's places: OpenStreetMap, the model's screening, and a few web searches.
 * ?step=verify instead checks places against their own websites. Both called weekly.
 * ?step=screen only re-screens (no searches).
 */
async function handleGet(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  try {
    const db = await getDb();
    if (currentCity().placesCatalog) await saveHandAdded(db);
    if (new URL(request.url).searchParams.get("step") === "verify") {
      const usage: Usage = { calls: 0, input: 0, output: 0 };
      if (!currentCity().placesCatalog) return Response.json({ checked: 0, usage });
      return Response.json({ ...(await verifyPlaces(db, 250_000, usage)), usage });
    }
    // ?step=screen re-screens places without new searches (after the screening rules change).
    return Response.json(await refreshPlaces(db, { search: new URL(request.url).searchParams.get("step") !== "screen" }));
  } catch (err) {
    return serverError("discover", err, "The places refresh failed; see the server logs.");
  }
}

export const GET = forCity(handleGet);
