import { getDb } from "@/lib/db";
import { makePlan, MOODS, PlanLimitError, type Mood } from "@/lib/plan";
import { DEVICE } from "@/lib/push";

export const maxDuration = 60;

/** POST { device, date?, lat?, lon?, mood? } → a 2-3 stop evening plan. */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as {
    device?: string;
    date?: string;
    lat?: number;
    lon?: number;
    mood?: string;
  };
  if (typeof b.device !== "string" || !DEVICE.test(b.device)) return Response.json({ error: "invalid device" }, { status: 400 });
  if (b.date != null && !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return Response.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  const here = typeof b.lat === "number" && typeof b.lon === "number" ? { lat: b.lat, lon: b.lon } : null;
  const mood = (MOODS as readonly string[]).includes(b.mood ?? "") ? (b.mood as Mood) : null;
  try {
    return Response.json(await makePlan(await getDb(), { device: b.device, date: b.date, here, mood }));
  } catch (err) {
    const status = err instanceof PlanLimitError ? 429 : 500;
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status });
  }
}
