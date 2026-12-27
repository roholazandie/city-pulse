import "server-only";
import { createHash } from "node:crypto";
import { getDb, insertMany, type Db } from "@/server/db/client";
import { env } from "@/server/env";
import { localDate } from "@/shared/geo";
import { addDays, cityDateTime, cityInstant, cityTime, longDay, tz } from "@/shared/time";
import { fetchWeather } from "@/server/feeds/weather";
import { BY_OWNER } from "@/server/events/owners";
import { tasteSummary } from "@/server/events/taste";
import { geocodeEvents, saveSuggestion, venuesNeedingAddress } from "@/server/ingest/geocode";
import { chunk } from "@/server/ingest/html";
import {
  curateEvents,
  extractEvents,
  suggestVenueAddresses,
  type ExtractedEvent,
  type Usage,
} from "@/server/ingest/llm";
import { nearlySame, similar, titleTokens } from "@/server/ingest/match";
import { listingPages, readPage, readTicketmaster, type Page, type PageContent } from "@/server/ingest/sources";

// Long lists make the model skip entries; ~12k characters (about 60 listings) keeps it thorough.
const CHUNK_CHARS = 12_000;
const LLM_CONCURRENCY = 12;
// Of the route's 300 s: extraction first, the rest for curation, addresses and geocoding.
const EXTRACT_BUDGET_MS = 170_000;
// Venue lookups mostly happen during collections; the daily run adds a longer pass.
const GEOCODE_BUDGET_MS = 40_000;
const ADDRESS_BATCH = 60;
// Today's page is re-read whenever its events change; later days are re-read at
// most every few days, which keeps the daily run to about one or two pages.
const TODAY_MAX_AGE_HOURS = 12;
const FUTURE_MAX_AGE_HOURS = 72;

interface SourceRef {
  source: string;
  url: string;
}

interface EventRow {
  id: string;
  title: string;
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  venue: string | null;
  address: string | null;
  neighborhood: string | null;
  url: string | null;
  price: string | null;
  category: string | null;
  interest: number | null;
  why: string | null;
  sources: SourceRef[];
}

export interface IngestSummary {
  ts: string;
  /** `events` is what this run extracted; `kept` includes earlier runs' finds for the same page. */
  pages: { source: string; url: string; events: number; kept?: number; cached: boolean; error?: string }[];
  extracted: number;
  upserted: number;
  merged: number;
  picks: number;
  geocoded: number;
  addressesSuggested: number;
  usage: Usage;
  errors: string[];
}

/**
 * Caps concurrent calls across every page in a run. A finishing call hands its slot straight
 * to the next waiter, so a newcomer can't grab it in between and push past the limit.
 */
export function gate(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active < limit) active++;
    else await new Promise<void>((ok) => queue.push(ok));
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

/**
 * The event's own link: a link id the model gave ([L12] → its URL), a full URL, or (for
 * structured records, when the model gave none) the link of the record with that title.
 */
export function resolveLink(url: string | null, title: string, content: PageContent): string | null {
  const id = url?.match(/^\[?L(\d+)\]?$/)?.[1];
  if (id) return content.links[Number(id)] ?? null;
  if (url && /^https?:\/\//.test(url)) return url;
  if (!content.titles) return null;
  const want = titleTokens(title);
  const i = content.titles.findIndex((t) => t != null && similar(titleTokens(t), want));
  return i >= 0 ? content.links[i] : null;
}

/**
 * A stable id for a new event: its local date, start time and title words. The time keeps a
 * matinee and an evening show of the same title apart.
 */
export function eventId(date: string, start: Date, allDay: boolean, tokens: Set<string>): string {
  const time = allDay ? "all-day" : cityTime(start);
  return createHash("sha1")
    .update(`${date}|${time}|${[...tokens].sort().join(" ")}`)
    .digest("hex")
    .slice(0, 16);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Extract events from one page, reusing the last extraction when the page hasn't changed. */
async function extractPage(
  db: Db,
  page: Page,
  content: PageContent,
  isToday: boolean,
  fresh: Fresh,
  run: <T>(fn: () => Promise<T>) => Promise<T>,
  usage: Usage,
): Promise<{ events: ExtractedEvent[]; extracted: number; cached: boolean }> {
  // Listing pages rotate promo slots on every load, so a page counts as unchanged when
  // its set of linked events is nearly the same; a max age still catches edits.
  const linkSet = [...new Set(content.links)].sort();
  const hash = createHash("sha256")
    .update(linkSet.length >= 20 ? linkSet.join("\n") : content.text)
    .digest("hex");
  const [prev] = await db.query<{ hash: string; links: string[] | null; events: ExtractedEvent[] }>(
    `select hash, links, events from source_pages where url = $1 and fetched_at > now() - interval '${isToday ? TODAY_MAX_AGE_HOURS : FUTURE_MAX_AGE_HOURS} hours'`,
    [page.url],
  );
  const unchanged = prev && (!isToday || prev.hash === hash || nearlySame(prev.links, linkSet));
  const reread = fresh === "all" || (fresh === "today" && isToday);
  if (unchanged && !reread) return { events: prev.events, extracted: 0, cached: true };

  const parts = chunk(content.text, CHUNK_CHARS);
  const results = await Promise.all(
    parts.map((part) => run(() => extractEvents(page.source, page.url, page.dates, part, usage))),
  );
  const found = results.flat().flatMap((e) => {
    // Absolute instants from here on, read as the city's local time (see cityInstant).
    const start = cityInstant(e.start);
    if (!start) return [];
    const end = cityInstant(e.end);
    return [{ ...e, start: start.toISOString(), end: end && end > start ? end.toISOString() : null, url: resolveLink(e.url, e.title, content) }];
  });

  // Keep what earlier runs found on this page too: one pass can miss listings that another
  // catches. Only for the dates this page still covers, so fixed-URL feeds don't pile up
  // past (or cancelled) events forever.
  const [earlier] = await db.query<{ events: ExtractedEvent[] }>("select events from source_pages where url = $1", [
    page.url,
  ]);
  const covered = new Set(page.dates);
  const foundTokens = found.map((e) => titleTokens(e.title));
  const events = [
    ...found,
    ...(earlier?.events ?? [])
      .filter((old) => {
        const start = Date.parse(old.start);
        if (!Number.isFinite(start) || !covered.has(localDate(new Date(start)))) return false;
        const t = titleTokens(old.title);
        return !foundTokens.some((f) => similar(f, t));
      })
      // Earlier runs may have kept an event without its link; this read may have it.
      .map((old) => (old.url ? old : { ...old, url: resolveLink(null, old.title, content) })),
  ];
  await db.query(
    `insert into source_pages (url, source, hash, events, links, fetched_at) values ($1,$2,$3,$4::text::jsonb,$5::text::jsonb,now())
     on conflict (url) do update set hash = $3, events = $4::text::jsonb, links = $5::text::jsonb, fetched_at = now()`,
    [page.url, page.source, hash, JSON.stringify(events), JSON.stringify(linkSet)],
  );
  return { events, extracted: found.length, cached: false };
}

/**
 * Re-reading pages that look unchanged: "today" for today's pages (e.g. to check extraction
 * quality), "all" for every page (e.g. after an extraction fix).
 */
export type Fresh = false | "today" | "all";

export async function ingestEvents({ fresh = false as Fresh } = {}): Promise<IngestSummary> {
  const db = await getDb();
  const now = new Date();
  const days = env.eventsDays();
  const dates = Array.from({ length: days }, (_, i) => addDays(localDate(now), i));
  const today = dates[0];
  const summary: IngestSummary = {
    ts: now.toISOString(),
    pages: [],
    extracted: 0,
    upserted: 0,
    merged: 0,
    picks: 0,
    geocoded: 0,
    addressesSuggested: 0,
    usage: { calls: 0, input: 0, output: 0 },
    errors: [],
  };

  const pages = listingPages(dates);
  const tm: Page = { source: "Ticketmaster", url: "ticketmaster:discovery", dates };
  const contents = await Promise.allSettled([...pages.map(readPage), readTicketmaster()]);
  const work = [...pages, tm].flatMap((page, i) => {
    const r = contents[i];
    if (r.status === "rejected") {
      summary.pages.push({ source: page.source, url: page.url, events: 0, cached: false, error: String(r.reason) });
      return [];
    }
    return r.value ? [{ page, content: r.value }] : [];
  });

  // Pages run concurrently; every chunk from every page shares one limit on model calls. Past
  // the extraction deadline, chunks still waiting are skipped (their page is read again next
  // run), so curation, geocoding and the digest still fit in the function's time.
  const gated = gate(LLM_CONCURRENCY);
  const extractUntil = Date.now() + EXTRACT_BUDGET_MS;
  const run = <T>(fn: () => Promise<T>) =>
    gated(() => (Date.now() > extractUntil ? Promise.reject(new Error("out of time; read again next run")) : fn()));
  const extracted = await Promise.all(
    work.map(async ({ page, content }) => {
      try {
        const isToday = page.dates[0] === today;
        const { events, extracted, cached } = await extractPage(db, page, content, isToday, fresh, run, summary.usage);
        summary.pages.push({ source: page.source, url: page.url, events: extracted, kept: events.length, cached });
        return events.map((e) => ({ ...e, ref: { source: page.source, url: e.url ?? page.url } }));
      } catch (err) {
        summary.pages.push({ source: page.source, url: page.url, events: 0, cached: false, error: String(err) });
        return [];
      }
    }),
  );

  const wanted = new Set(dates);
  const incoming = extracted.flat().filter((e) => {
    const t = Date.parse(e.start);
    return Number.isFinite(t) && wanted.has(localDate(new Date(t)));
  });
  summary.extracted = incoming.length;

  // Merge with what's already stored for these dates, then with each other.
  const existing = await db.query<EventRow>(
    `select id, title, start_at, end_at, all_day, venue, address, neighborhood, url, price, category, interest, why, sources
     from events where merged_into is null and start_at > $1::timestamptz - interval '1 day' and start_at < $1::timestamptz + make_interval(days => $2)`,
    [now, days + 1],
  );
  const pool = existing.map((row) => ({
    row: { ...row, start_at: new Date(row.start_at).toISOString() },
    tokens: titleTokens(row.title),
    date: localDate(new Date(row.start_at)),
    dirty: false,
  }));

  for (const e of incoming) {
    const start = new Date(Date.parse(e.start));
    const date = localDate(start);
    const tokens = titleTokens(e.title);
    const match = pool.find(
      (p) =>
        p.date === date &&
        similar(p.tokens, tokens) &&
        (e.all_day || p.row.all_day || Math.abs(Date.parse(p.row.start_at) - start.getTime()) <= 2 * 3600_000),
    );
    if (match) {
      const r = match.row;
      if (!r.sources.some((s) => s.source === e.ref.source && s.url === e.ref.url)) r.sources.push(e.ref);
      r.venue ??= e.venue;
      r.address ??= e.address;
      r.neighborhood ??= e.neighborhood;
      r.url ??= e.url;
      r.end_at ??= e.end && Number.isFinite(Date.parse(e.end)) ? new Date(e.end).toISOString() : null;
      if (r.price === "unknown" || !r.price) r.price = e.price;
      r.interest = Math.max(r.interest ?? 0, e.interest);
      r.why ??= e.why;
      r.category ??= e.category;
      match.dirty = true;
      continue;
    }
    const id = eventId(date, start, e.all_day, tokens);
    pool.push({
      row: {
        id,
        title: e.title,
        start_at: start.toISOString(),
        end_at: e.end && Number.isFinite(Date.parse(e.end)) ? new Date(e.end).toISOString() : null,
        all_day: e.all_day,
        venue: e.venue,
        address: e.address,
        neighborhood: e.neighborhood,
        url: e.url,
        price: e.price,
        category: e.category,
        interest: e.interest,
        why: e.why,
        sources: [e.ref],
      },
      tokens,
      date,
      dirty: true,
    });
  }

  // A stored event still without a link takes one from a listing of the same event: the same
  // day at any time (a run of shows, or an earlier misread time), or failing that the same
  // venue on another day (a date an earlier read got wrong; the event's page has the real one).
  // Last, a structured record with exactly that title, even one outside the days read (an
  // event an earlier read put on the wrong dates, whose real date is further out).
  const sameVenue = (a: string | null, b: string | null) => !!a && !!b && similar(titleTokens(a), titleTokens(b));
  const sameTitle = (a: Set<string>, b: Set<string>) => a.size > 0 && a.size === b.size && [...a].every((t) => b.has(t));
  const records = work.flatMap(({ content }) =>
    (content.titles ?? []).flatMap((t, i) => (t ? [{ tokens: titleTokens(t), url: content.links[i] }] : [])),
  );
  for (const p of pool) {
    if (p.row.url) continue;
    const listed = incoming.filter((e) => e.url && similar(titleTokens(e.title), p.tokens));
    const url =
      (listed.find((e) => localDate(new Date(Date.parse(e.start))) === p.date) ?? listed.find((e) => sameVenue(e.venue, p.row.venue)))?.url ??
      records.find((r) => sameTitle(r.tokens, p.tokens))?.url;
    if (url) {
      p.row.url = url;
      p.dirty = true;
    }
  }

  // One batched upsert instead of a query per event. An upsert can't touch a row twice, so
  // two entries that came out with the same id (same day, time and title words) become one.
  const byId = new Map<string, EventRow>();
  for (const { row } of pool.filter((p) => p.dirty)) {
    const seen = byId.get(row.id);
    if (!seen) byId.set(row.id, row);
    else for (const s of row.sources) if (!seen.sources.some((x) => x.source === s.source && x.url === s.url)) seen.sources.push(s);
  }
  const dirty = [...byId.values()];
  await insertMany(
    db,
    `insert into events (id, title, start_at, end_at, all_day, venue, address, neighborhood, url, price, category,
                         interest, why, sources, source_count, first_seen, last_seen)`,
    dirty.map((r) => [
      r.id,
      r.title,
      r.start_at,
      r.end_at,
      r.all_day,
      r.venue,
      r.address,
      r.neighborhood,
      r.url,
      r.price,
      r.category,
      r.interest,
      r.why,
      JSON.stringify(r.sources),
      new Set(r.sources.map((s) => s.source)).size,
      now,
      now,
    ]),
    `on conflict (id) do update set title = excluded.title, start_at = excluded.start_at, end_at = excluded.end_at,
       all_day = excluded.all_day, venue = excluded.venue, address = excluded.address, neighborhood = excluded.neighborhood,
       url = excluded.url, price = excluded.price, category = excluded.category, interest = excluded.interest,
       why = excluded.why, sources = excluded.sources, source_count = excluded.source_count, last_seen = excluded.last_seen`,
    { casts: { 13: "::text::jsonb" } },
  );
  summary.upserted = dirty.length;

  try {
    await curate(db, now, dates, summary);
  } catch (err) {
    summary.errors.push(`curate: ${err}`);
  }
  try {
    // Venues no map search could find: ask the model for street addresses in one batch.
    const missing = await venuesNeedingAddress(db, ADDRESS_BATCH);
    if (missing.length) {
      const addresses = await suggestVenueAddresses(
        missing.map((v) => v.label),
        summary.usage,
      );
      for (const [i, v] of missing.entries()) await saveSuggestion(db, v.key, addresses[i]);
      summary.addressesSuggested = addresses.filter(Boolean).length;
    }
  } catch (err) {
    summary.errors.push(`addresses: ${err}`);
  }
  try {
    summary.geocoded = (await geocodeEvents(db, GEOCODE_BUDGET_MS)).located;
  } catch (err) {
    summary.errors.push(`geocode: ${err}`);
  }

  await db.query("insert into ingest_runs (ts, summary) values ($1,$2::text::jsonb)", [now, JSON.stringify(summary)]);
  return summary;
}

/**
 * Second pass, one call per day: the model merges duplicates the title heuristic
 * missed and picks the day's best events. Small per-day lists keep Haiku on task.
 */
async function curate(db: Db, now: Date, dates: string[], summary: IngestSummary) {
  const weather = await fetchWeather().catch(() => []);
  const weatherLine = `Weather: ${weather.map((w) => `${w.name}: ${w.detail}`).join(" ") || "unknown"}`;
  const nowLine = `Now: ${cityDateTime(now)}`;
  // Muted categories and thumbed-down events are never offered; likes and dislikes steer the rest.
  const taste = await tasteSummary(db);
  const disliked = new Set(
    (await db.query<{ event_id: string }>(`select event_id from event_feedback where vote < 0 and ${BY_OWNER}`)).map((r) => r.event_id),
  );

  const results = await mapLimit(dates, 4, async (date) => {
    // Today's events that have already started can't be recommended, so they aren't offered.
    const rows = await db
      .query<EventRow & { source_count: number }>(
        `select id, title, start_at, end_at, all_day, venue, price, category, interest, why, sources, source_count
       from events
       where merged_into is null
         and start_at >= ($1::date)::timestamp at time zone '${tz()}'
         and start_at < ($1::date + 1)::timestamp at time zone '${tz()}'
         and (all_day or start_at > $2)
       order by interest desc nulls last limit 250`,
        [date, now],
      )
      .then((all) => all.filter((r) => !disliked.has(r.id) && !taste.muted.has(r.category ?? "other")));
    if (!rows.length) return { rows, result: null };
    const day = longDay(date);
    const context = [nowLine, `Day to curate: ${day}${date === dates[0] ? " (today)" : ""}`, weatherLine, taste.text]
      .filter(Boolean)
      .join("\n");
    const lines = rows.map((r) =>
      [
        r.id,
        r.all_day ? "all day" : cityTime(r.start_at),
        r.title,
        r.venue ?? "?",
        r.category,
        r.price,
        r.source_count,
        r.interest,
      ].join(" | "),
    );
    try {
      return { rows, result: await curateEvents(lines, context, summary.usage) };
    } catch (err) {
      summary.errors.push(`curate ${date}: ${err}`);
      return { rows, result: null };
    }
  });

  for (const [i, { rows, result }] of results.entries()) {
    // A day whose curation failed keeps yesterday's picks rather than losing them.
    if (!result) continue;
    await db.query(
      `update events set pick_rank = null, pick_why = null
       where pick_rank is not null
         and start_at >= ($1::date)::timestamp at time zone '${tz()}'
         and start_at < ($1::date + 1)::timestamp at time zone '${tz()}'`,
      [dates[i]],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    // A pick may name a duplicate that was just merged away; follow it to the kept event.
    const mergedInto = new Map<string, string>();
    for (const group of result.duplicates) {
      const keep = byId.get(group.keep);
      if (!keep) continue;
      for (const id of group.drop) {
        const drop = byId.get(id);
        if (!drop || id === keep.id) continue;
        for (const s of drop.sources) if (!keep.sources.some((k) => k.url === s.url)) keep.sources.push(s);
        await db.query("update events set merged_into = $2 where id = $1", [id, keep.id]);
        mergedInto.set(id, keep.id);
        summary.merged++;
      }
      await db.query("update events set sources = $2::text::jsonb, source_count = $3 where id = $1", [
        keep.id,
        JSON.stringify(keep.sources),
        new Set(keep.sources.map((s) => s.source)).size,
      ]);
    }
    let rank = 0;
    const picked = new Set<string>();
    for (const p of result.picks.slice(0, 5)) {
      const id = mergedInto.get(p.id) ?? p.id;
      if (!byId.has(id) || picked.has(id)) continue;
      picked.add(id);
      await db.query("update events set pick_rank = $2, pick_why = $3 where id = $1", [id, ++rank, p.why]);
      summary.picks++;
    }
  }
}
