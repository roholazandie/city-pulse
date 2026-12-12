import { collect } from "@/lib/collect";

export const maxDuration = 60;

// Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const force = new URL(request.url).searchParams.has("force");
  try {
    return Response.json(await collect({ force }));
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
