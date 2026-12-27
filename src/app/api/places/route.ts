import { currentCity } from "@/cities";
import { getDb } from "@/server/db/client";
import { noteVoter } from "@/server/events/owners";
import { badRequest, forCity, isDevice, pointFromQuery, readJson, serverError } from "@/server/http";
import { listPlaces, placeVotes, regularsOn, votePlace } from "@/server/places/store";
import { distanceKm } from "@/shared/geo";
import { isIsoDate } from "@/shared/time";

/**
 * GET /api/places?device=&lat=&lon= → the catalog, best first, with this device's votes.
 * GET /api/places?date=YYYY-MM-DD → the regular sessions on that day ("Life drawing, 6:30 PM").
 */
async function handleGet(request: Request) {
  if (!currentCity().placesCatalog) return Response.json({ places: [], votes: {}, regulars: [] });
  const params = new URL(request.url).searchParams;
  const device = params.get("device");
  const here = pointFromQuery(params);
  const date = params.get("date");
  if (date !== null && !isIsoDate(date)) return badRequest("date must be a real date as YYYY-MM-DD");
  try {
    const db = await getDb();
    const who = isDevice(device) ? device : null;
    if (date) {
      const day = new Date(`${date}T12:00:00Z`).getUTCDay();
      return Response.json({ regulars: await regularsOn(db, day, who) });
    }
    const places = await listPlaces(db, who);
    return Response.json({
      places: here
        ? places.map((p) => (p.lat != null && p.lon != null ? { ...p, distanceKm: distanceKm(here, { lat: p.lat, lon: p.lon }) } : p))
        : places,
      votes: who ? await placeVotes(db, who) : {},
    });
  } catch (err) {
    return serverError("places", err, "Couldn't load places right now.");
  }
}

/** POST { device, placeId, vote: 1 | -1 | 0 }: more like this, not for me (hides it), or clear. */
async function handlePost(request: Request) {
  const b = await readJson<{ device: string; placeId: string; vote: number }>(request);
  if (!isDevice(b.device)) return badRequest("invalid device");
  if (typeof b.placeId !== "string" || b.placeId.length > 120 || !(b.vote === 1 || b.vote === -1 || b.vote === 0))
    return badRequest("send placeId and vote");
  try {
    const db = await getDb();
    await noteVoter(db, b.device);
    await votePlace(db, b.device, b.placeId, b.vote);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("places", err);
  }
}

export const GET = forCity(handleGet);
export const POST = forCity(handlePost);
