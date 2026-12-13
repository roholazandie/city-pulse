import { getDb } from "@/server/db/client";
import { forCity, requireCron, serverError } from "@/server/http";
import { checkHealth, reportProblems } from "@/server/pulse/health";

// Called hourly by the scheduler. Answers 200 even when something is wrong, so a problem
// produces one push per day instead of a failed workflow (and email) every hour; the
// workflow only fails when the app itself is unreachable or broken.
async function handleGet(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  try {
    const db = await getDb();
    const problems = await checkHealth(db);
    const notified = await reportProblems(db, problems);
    return Response.json({ ok: problems.length === 0, problems, notified });
  } catch (err) {
    return serverError("health", err);
  }
}

export const GET = forCity(handleGet);
