import { getDb } from "@/server/db/client";
import { badRequest, forCity, isDevice, readJson, serverError } from "@/server/http";

/** GET /api/saved?device=… → the ids of events starred on this device. */
async function handleGet(request: Request) {
  const device = new URL(request.url).searchParams.get("device");
  if (!isDevice(device)) return badRequest("invalid device");
  try {
    const rows = await (
      await getDb()
    ).query<{ event_id: string }>("select event_id from saved_events where device = $1", [device]);
    return Response.json({ ids: rows.map((r) => r.event_id) });
  } catch (err) {
    return serverError("saved", err);
  }
}

async function parse(request: Request) {
  const b = await readJson<{ device: string; eventId: string }>(request);
  return isDevice(b.device) && typeof b.eventId === "string" && b.eventId.length > 0 && b.eventId.length <= 64
    ? { device: b.device, eventId: b.eventId }
    : null;
}

async function handlePost(request: Request) {
  const b = await parse(request);
  if (!b) return badRequest("device and eventId required");
  try {
    await (
      await getDb()
    ).query("insert into saved_events (device, event_id) values ($1, $2) on conflict do nothing", [
      b.device,
      b.eventId,
    ]);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("saved", err);
  }
}

async function handleDelete(request: Request) {
  const b = await parse(request);
  if (!b) return badRequest("device and eventId required");
  try {
    await (await getDb()).query("delete from saved_events where device = $1 and event_id = $2", [b.device, b.eventId]);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("saved", err);
  }
}

export const GET = forCity(handleGet);
export const POST = forCity(handlePost);
export const DELETE = forCity(handleDelete);
