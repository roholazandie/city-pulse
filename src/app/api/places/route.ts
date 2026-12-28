import { currentCity } from "@/cities";
import { getDb } from "@/server/db/client";
import { isOwner, noteVoter } from "@/server/events/owners";
import { badRequest, forCity, isDevice, pointFromQuery, readJson, serverError } from "@/server/http";
import { leftOut, listPlaces, placeVotes, regularsOn, restorePlace, votePlace } from "@/server/places/store";
import { distanceKm } from "@/shared/geo";
import { isIsoDate } from "@/shared/time";

/**
 * GET /api/places?device=&lat=&lon= → the catalog, best first, with this device's votes.
 * GET /api/places?date=YYYY-MM-DD → the regular sessions on that day ("Life drawing, 6:30 PM").
 * GET /api/places?left → what the screening left out, and why.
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
    if (params.has("left")) return Response.json({ left: await leftOut(db) });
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

/**
 * POST { device, placeId, vote: 1 | -1 | 0 }: more like this, not for me (hides it), or clear.
 * POST { device, placeId, restore: true }: bring back a place the screening left out (the
 * owner's devices only, since it changes the catalog for everyone).
 */
async function handlePost(request: Request) {
  const b = await readJson<{ device: string; placeId: string; vote: number; restore: boolean }>(request);
  if (!isDevice(b.device)) return badRequest("invalid device");
  if (b.restore === true) {
    if (typeof b.placeId !== "string" || b.placeId.length > 120) return badRequest("send placeId");
    try {
      const db = await getDb();
      await noteVoter(db, b.device);
      if (!(await isOwner(db, b.device))) return Response.json({ error: "Only the app's owner can bring places back." }, { status: 403 });
      return (await restorePlace(db, b.placeId)) ? Response.json({ ok: true }) : Response.json({ error: "unknown place" }, { status: 404 });
    } catch (err) {
      return serverError("places", err);
    }
  }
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
