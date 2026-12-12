import { getDb } from "@/lib/db";
import { checkHealth, reportProblems } from "@/lib/health";

// Called hourly by the GitHub Action. Answers 200 even when something is wrong, so a
// problem produces one push per day instead of a failed workflow (and email) every hour;
// the workflow only fails when the app itself is unreachable.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const db = await getDb();
    const problems = await checkHealth(db);
    const notified = await reportProblems(db, problems);
    return Response.json({ ok: problems.length === 0, problems, notified });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
