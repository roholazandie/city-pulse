import "server-only";
import type { Db } from "@/server/db/client";
import { env } from "@/server/env";
import { htmlToText } from "@/server/ingest/html";
import { readSiteSchedule, type Usage } from "@/server/ingest/llm";
import { USER_AGENT } from "@/server/ingest/sources";
import { clockTime, dayIndex, type Session } from "@/shared/places";

/**
 * Checks places against their own websites. The web search that finds a place sometimes
 * gets its days, times or price wrong; the place's site is the authority. Each place is
 * read again about once a month, so schedules that change get picked up.
 */

const RECHECK_DAYS = 30;
const AT_ONCE = 4;
const PAGE_CHARS = 12_000;
// Subpages likely to hold the schedule.
const SCHEDULE_LINK = /schedul|calendar|hours|drop.?in|classes|sessions|open.?studio|visit|times|events|workshops|meet/i;

/** The page text, plus up to two same-site pages that look like they hold the schedule. */
export async function readSite(url: string): Promise<string | null> {
  const home = await fetchText(url);
  if (!home) return null;
  // Compare against where the site actually lives (it may redirect, e.g. to www.).
  const base = new URL(home.url);
  const site = (h: string) => h.replace(/^www\./, "");
  const lines = home.text.split("\n");
  const sub: string[] = [];
  for (const [i, link] of home.links.entries()) {
    if (sub.length >= 2) break;
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      continue;
    }
    if (site(u.hostname) !== site(base.hostname) || u.pathname === base.pathname) continue;
    const label = lines.find((l) => l.includes(`[L${i}]`)) ?? "";
    if (SCHEDULE_LINK.test(u.pathname) || SCHEDULE_LINK.test(label)) sub.push(u.href);
  }
  const more = await Promise.all(sub.map((u) => fetchText(u)));
  const strip = (t: string) => t.replace(/ \[L\d+\]/g, "").slice(0, PAGE_CHARS);
  return [
    `# ${url}\n${strip(home.text)}`,
    ...more.flatMap((m, i) => (m ? [`# ${sub[i]}\n${strip(m.text)}`] : [])),
  ].join("\n\n");
}

async function fetchText(url: string): Promise<{ text: string; links: string[]; url: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null;
    return { ...htmlToText(await res.text(), res.url || url), url: res.url || url };
  } catch {
    return null;
  }
}

interface Row {
  id: string;
  name: string;
  url: string;
  schedule: string | null;
  sessions: Session[];
}

/**
 * Checks the places most worth checking, a few at a time, until time runs out: web finds
 * with a schedule first (the ones most likely to be wrong), then the best-rated others.
 */
export async function verifyPlaces(
  db: Db,
  budgetMs: number,
  usage: Usage,
): Promise<{ checked: number } & Record<Outcome, number>> {
  const deadline = Date.now() + budgetMs;
  const out = { checked: 0, confirmed: 0, changed: 0, silent: 0, closed: 0, unreachable: 0 };
  if (!env.anthropicKey()) return out;
  const due = await db.query<Row>(
    `select id, name, url, schedule, sessions from places
     where url is not null and not hidden and interest >= 4
       and (checked_at is null or checked_at < now() - make_interval(days => ${RECHECK_DAYS}))
     order by (schedule is not null or sessions <> '[]'::jsonb) desc, (source = 'web') desc,
              checked_at nulls first, interest desc
     limit 60`,
  );
  const queue = [...due];
  const worker = async () => {
    // Leave time for a slow page and the model before the request's limit.
    while (queue.length && Date.now() < deadline - 25_000) {
      const row = queue.shift()!;
      const result = await check(db, row, usage).catch((err) => {
        console.error("[places:verify]", row.name, err);
        return null;
      });
      if (!result) continue;
      out.checked++;
      out[result]++;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return out;
}

/** confirmed: the site agrees; changed: the site's schedule replaced the search's; silent: the site doesn't say. */
type Outcome = "confirmed" | "changed" | "silent" | "closed" | "unreachable";

async function check(db: Db, row: Row, usage: Usage): Promise<Outcome> {
  const pages = await readSite(row.url);
  if (!pages) {
    await db.query("update places set checked_at = now() where id = $1", [row.id]);
    return "unreachable";
  }
  const site = await readSiteSchedule(row.name, row.schedule, pages, usage);
  if (!site.about) {
    await db.query("update places set checked_at = now() where id = $1", [row.id]);
    return "unreachable";
  }
  if (site.closed) {
    await db.query("update places set checked_at = now(), hidden = true where id = $1", [row.id]);
    return "closed";
  }
  const sessions: Session[] = site.sessions.flatMap((s) => {
    const day = dayIndex(s.day);
    const start = clockTime(s.start);
    return day == null || !start ? [] : [{ day, start, end: clockTime(s.end) }];
  });
  if (!site.schedule && !sessions.length) {
    // The site doesn't say; keep what the search found, unconfirmed.
    await db.query("update places set checked_at = now(), blurb = coalesce(blurb, $2) where id = $1", [row.id, site.blurb]);
    return "silent";
  }
  await db.query(
    `update places set checked_at = now(), confirmed = true, schedule = $2, sessions = $3::text::jsonb,
       blurb = coalesce(blurb, $4) where id = $1`,
    [row.id, site.schedule?.slice(0, 140) ?? row.schedule, JSON.stringify(sessions), site.blurb],
  );
  const same = JSON.stringify(sessions) === JSON.stringify(row.sessions ?? []);
  return same && row.schedule ? "confirmed" : "changed";
}
