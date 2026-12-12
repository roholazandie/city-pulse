import { getDb } from "@/lib/db";
import { ingestEvents } from "@/lib/ingest";
import { notifyDigest } from "@/lib/notify";

export const maxDuration = 300;

// Called once a day by the GitHub Action with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const summary = await ingestEvents({ fresh: new URL(request.url).searchParams.has("fresh") });
    const digests = await notifyDigest(await getDb()).catch((err) => {
      summary.errors.push(`digest: ${err}`);
      return 0;
    });
    return Response.json({ ...summary, digests });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
