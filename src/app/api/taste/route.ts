import { getDb } from "@/server/db/client";
import { noteVoter } from "@/server/events/owners";
import { setMuted, tasteFor, vote } from "@/server/events/taste";
import { badRequest, forCity, isDevice, readJson, serverError } from "@/server/http";
import { CATEGORIES } from "@/server/ingest/llm";

/** GET /api/taste?device=… → this device's votes and muted categories. */
async function handleGet(request: Request) {
  const device = new URL(request.url).searchParams.get("device");
  if (!isDevice(device)) return badRequest("invalid device");
  try {
    return Response.json(await tasteFor(await getDb(), device));
  } catch (err) {
    return serverError("taste", err);
  }
}

/** POST { device, eventId, vote: 1 | -1 | 0 } to rate an event, or { device, muted: [...] } to set muted categories. */
async function handlePost(request: Request) {
  const b = await readJson<{ device: string; eventId: string; vote: number; muted: unknown }>(request);
  if (!isDevice(b.device)) return badRequest("invalid device");
  try {
    const db = await getDb();
    await noteVoter(db, b.device);
    if (Array.isArray(b.muted)) {
      const known = new Set<string>(CATEGORIES);
      await setMuted(db, b.device, [
        ...new Set(b.muted.filter((c): c is string => typeof c === "string" && known.has(c))),
      ]);
      return Response.json({ ok: true });
    }
    if (typeof b.eventId === "string" && b.eventId.length <= 64 && (b.vote === 1 || b.vote === -1 || b.vote === 0)) {
      await vote(db, b.device, b.eventId, b.vote);
      return Response.json({ ok: true });
    }
    return badRequest("send eventId and vote, or muted");
  } catch (err) {
    return serverError("taste", err);
  }
}

export const GET = forCity(handleGet);
export const POST = forCity(handlePost);
