import { getDb } from "@/lib/db";
import { DEVICE } from "@/lib/push";

/** GET /api/saved?device=… → the ids of events starred on this device. */
export async function GET(request: Request) {
  const device = new URL(request.url).searchParams.get("device") ?? "";
  if (!DEVICE.test(device)) return Response.json({ error: "invalid device" }, { status: 400 });
  const db = await getDb();
  const rows = await db.query<{ event_id: string }>("select event_id from saved_events where device = $1", [device]);
  return Response.json({ ids: rows.map((r) => r.event_id) });
}

async function body(request: Request) {
  const { device, eventId } = (await request.json().catch(() => ({}))) as { device?: string; eventId?: string };
  return typeof device === "string" && DEVICE.test(device) && typeof eventId === "string" && eventId.length <= 64
    ? { device, eventId }
    : null;
}

export async function POST(request: Request) {
  const b = await body(request);
  if (!b) return Response.json({ error: "device and eventId required" }, { status: 400 });
  const db = await getDb();
  await db.query("insert into saved_events (device, event_id) values ($1, $2) on conflict do nothing", [b.device, b.eventId]);
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const b = await body(request);
  if (!b) return Response.json({ error: "device and eventId required" }, { status: 400 });
  const db = await getDb();
  await db.query("delete from saved_events where device = $1 and event_id = $2", [b.device, b.eventId]);
  return Response.json({ ok: true });
}
