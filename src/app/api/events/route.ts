import { getDb } from "@/lib/db";
import { eventsOn } from "@/lib/events";
import { distanceKm, localDate } from "@/lib/geo";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? localDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  const here = params.has("lat") && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  try {
    const db = await getDb();
    const events = await eventsOn(db, date, new Date());
    return Response.json({
      date,
      events: here
        ? events.map((e) => (e.lat != null && e.lon != null ? { ...e, distanceKm: distanceKm(here, { lat: e.lat, lon: e.lon }) } : e))
        : events,
    });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
