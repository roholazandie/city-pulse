import "server-only";
import { createHash } from "node:crypto";
import type { Db } from "@/server/db/client";
import { missingProductionSettings } from "@/server/env";
import { sendOnce, subscribers } from "@/server/notify/push";
import { localDate } from "@/shared/geo";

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
  const missing = missingProductionSettings();
  if (missing.length) problems.push({ code: "settings-missing", message: `Missing settings: ${missing.join(", ")}.` });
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

/** Pushes each problem to each subscriber, at most once per problem per subscriber per day. */
export async function reportProblems(db: Db, problems: Problem[], now = new Date()): Promise<number> {
  const today = localDate(now);
  const subs = await subscribers(db);
  let sent = 0;
  for (const p of problems) {
    for (const sub of subs) {
      const who = createHash("sha1").update(sub.endpoint).digest("hex").slice(0, 12);
      const ok = await sendOnce(db, `health:${p.code}:${today}:${who}`, sub, {
        title: "Boston Pulse needs attention",
        body: p.message,
        url: "/",
        tag: `health:${p.code}`,
      });
      if (ok) sent++;
    }
  }
  return sent;
}
