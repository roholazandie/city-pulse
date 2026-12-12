import { directions } from "@/lib/directions";

function point(v: string | null) {
  const [lat, lon] = (v ?? "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** GET /api/directions?from=lat,lon&to=lat,lon */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = point(params.get("from"));
  const to = point(params.get("to"));
  if (!from || !to) return Response.json({ error: "from and to must be lat,lon" }, { status: 400 });
  try {
    return Response.json(await directions(from, to));
  } catch (err) {
    return Response.json({ error: String(err instanceof Error ? err.message : err) }, { status: 502 });
  }
}
