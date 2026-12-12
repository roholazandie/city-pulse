import { collect } from "@/lib/collect";
import { getDb } from "@/lib/db";
import { notifyReminders, notifySurges } from "@/lib/notify";
import { getPulse } from "@/lib/surge";

export const maxDuration = 60;

// Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const force = new URL(request.url).searchParams.has("force");
  try {
    const result = await collect({ force });
    let alerts = 0;
    let reminders = 0;
    if (!result.skipped) {
      // A failed alert shouldn't fail the snapshot that was already saved.
      const db = await getDb();
      alerts = await (async () => notifySurges(db, await getPulse()))().catch((err) => {
        result.errors.push(`notify: ${err}`);
        return 0;
      });
      reminders = await notifyReminders(db).catch((err) => {
        result.errors.push(`reminders: ${err}`);
        return 0;
      });
    }
    return Response.json({ ...result, alerts, reminders });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
