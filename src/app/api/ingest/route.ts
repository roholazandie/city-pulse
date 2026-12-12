import { ingestEvents } from "@/lib/ingest";

export const maxDuration = 300;

// Called every few hours by the GitHub Action with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    return Response.json(await ingestEvents());
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
