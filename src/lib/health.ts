import type { Db } from "./db";
import { localDate } from "./geo";
import { claim, send, subscribers } from "./push";

// GitHub's scheduler can run a few minutes late, so allow some slack.
const SNAPSHOT_STALE_MIN = 40;
const INGEST_STALE_HOURS = 27;
const FOLD_BACKLOG = 50;

export interface Problem {
  /** Stable id, so each kind of problem is pushed at most once a day. */
  code: string;
  message: string;
}

export async function checkHealth(db: Db): Promise<Problem[]> {
  const problems: Problem[] = [];
  const now = Date.now();

  const recent = await db.query<{ ts: Date; sources: { errors?: string[] } }>(
    "select ts, sources from collections order by ts desc limit 3",
  );
  const last = recent[0] ? new Date(recent[0].ts).getTime() : null;
  if (last == null || now - last > SNAPSHOT_STALE_MIN * 60_000) {
    const min = last == null ? null : Math.round((now - last) / 60_000);
    const age = min == null ? "ever" : min < 120 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} hours` : `${Math.round(min / 1440)} days`;
    problems.push({ code: "snapshots-stale", message: `No live snapshot in ${age}. Check the collect workflow on GitHub.` });
  }
  // One flaky response is normal; the same source failing three times in a row isn't.
  const failing = recent.length === 3 ? recent.map((r) => r.sources.errors ?? []).filter((e) => e.length) : [];
  if (failing.length === 3) {
    problems.push({ code: "sources-failing", message: `Live data sources keep failing: ${failing[0].join("; ").slice(0, 160)}` });
  }

  const [ingest] = await db.query<{
    ts: Date;
    summary: { errors?: string[]; pages?: { source: string; error?: string }[] };
  }>("select ts, summary from ingest_runs order by ts desc limit 1");
  if (!ingest || now - new Date(ingest.ts).getTime() > INGEST_STALE_HOURS * 3600_000) {
    problems.push({ code: "ingest-stale", message: "The daily event update hasn't run in over a day. Check the ingest workflow on GitHub." });
  } else {
    const broken = [
      ...(ingest.summary.errors ?? []),
      ...(ingest.summary.pages ?? []).filter((p) => p.error).map((p) => `${p.source}: ${p.error}`),
    ];
    if (broken.length) {
      problems.push({ code: "ingest-errors", message: `The last event update had problems: ${broken.join("; ").slice(0, 160)}` });
    }
  }

  const [{ backlog }] = await db.query<{ backlog: number }>(
    "select count(*)::int as backlog from collections where not folded and ts < now() - interval '3 hours'",
  );
  if (backlog > FOLD_BACKLOG) {
    problems.push({ code: "baselines-behind", message: `${backlog} snapshots are waiting to be folded into the baselines.` });
  }
  return problems;
}

/** Pushes each problem to every subscriber, at most once per problem per day. */
export async function reportProblems(db: Db, problems: Problem[]): Promise<number> {
  const today = localDate(new Date());
  const subs = await subscribers(db);
  let sent = 0;
  for (const p of problems) {
    if (!subs.length || !(await claim(db, `health:${p.code}:${today}`))) continue;
    for (const sub of subs) {
      const ok = await send(db, sub, { title: "Boston Pulse needs attention", body: p.message, url: "/", tag: `health:${p.code}` }).catch(
        () => false,
      );
      if (ok) sent++;
    }
  }
  return sent;
}
