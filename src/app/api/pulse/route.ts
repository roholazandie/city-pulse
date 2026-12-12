import { getPulse } from "@/lib/surge";

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  const here = params.has("lat") && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : undefined;
  try {
    return Response.json(await getPulse(here));
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
