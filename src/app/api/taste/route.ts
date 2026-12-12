import { getDb } from "@/lib/db";
import { CATEGORIES } from "@/lib/ingest/llm";
import { DEVICE } from "@/lib/push";
import { setMuted, tasteFor, vote } from "@/lib/taste";

/** GET /api/taste?device=… → this device's votes and muted categories. */
export async function GET(request: Request) {
  const device = new URL(request.url).searchParams.get("device") ?? "";
  if (!DEVICE.test(device)) return Response.json({ error: "invalid device" }, { status: 400 });
  return Response.json(await tasteFor(await getDb(), device));
}

/** POST { device, eventId, vote: 1 | -1 | 0 } to rate an event, or { device, muted: [...] } to set muted categories. */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as { device?: string; eventId?: string; vote?: number; muted?: unknown };
  if (typeof b.device !== "string" || !DEVICE.test(b.device)) return Response.json({ error: "invalid device" }, { status: 400 });
  const db = await getDb();
  if (Array.isArray(b.muted)) {
    const known = new Set<string>(CATEGORIES);
    await setMuted(db, b.device, b.muted.filter((c): c is string => typeof c === "string" && known.has(c)));
    return Response.json({ ok: true });
  }
  if (typeof b.eventId === "string" && b.eventId.length <= 64 && (b.vote === 1 || b.vote === -1 || b.vote === 0)) {
    await vote(db, b.device, b.eventId, b.vote);
    return Response.json({ ok: true });
  }
  return Response.json({ error: "send eventId and vote, or muted" }, { status: 400 });
}
