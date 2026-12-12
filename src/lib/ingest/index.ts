import { createHash } from "node:crypto";
import { getDb, type Db } from "../db";
import { localDate } from "../geo";
import { fetchWeather } from "../sources/weather";
import { tasteSummary } from "../taste";
import { geocodeEvents, saveSuggestion, venuesNeedingAddress } from "./geocode";
import { chunk } from "./html";
import { curateEvents, extractEvents, suggestVenueAddresses, type ExtractedEvent, type Usage } from "./llm";
import { listingPages, readPage, readTicketmaster, type Page, type PageContent } from "./sources";

// Long lists make the model skip entries; ~12k characters (about 60 listings) keeps it thorough.
const CHUNK_CHARS = 12_000;
const LLM_CONCURRENCY = 12;
// Venue lookups mostly happen during collections; the daily run adds a longer pass.
const GEOCODE_BUDGET_MS = 40_000;
const ADDRESS_BATCH = 60;
const DAYS = Number(process.env.EVENTS_DAYS ?? 7);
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

/** Caps concurrent calls across every page in a run. */
function gate(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((ok) => queue.push(ok));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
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

const STOPWORDS = new Set("the a an at in of and with for on to by from live presents featuring feat ft vs".split(" "));

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1 && !STOPWORDS.has(t) && !/^20\d\d$/.test(t)),
  );
}

function similar(a: Set<string>, b: Set<string>): boolean {
  let both = 0;
  for (const t of a) if (b.has(t)) both++;
  const union = a.size + b.size - both;
  const small = Math.min(a.size, b.size);
  return (union > 0 && both / union >= 0.6) || (small >= 3 && both === small);
}

function nearlySame(prev: string[] | null, next: string[]): boolean {
  if (!prev || prev.length < 20 || next.length < 20) return false;
  const before = new Set(prev);
  const changed = next.filter((l) => !before.has(l)).length + prev.length - next.filter((l) => before.has(l)).length;
  return changed <= Math.max(3, prev.length * 0.02);
}

/** Extract events from one page, reusing the last extraction when the page hasn't changed. */
async function extractPage(
  db: Db,
  page: Page,
  content: PageContent,
  isToday: boolean,
  fresh: boolean,
  run: <T>(fn: () => Promise<T>) => Promise<T>,
  usage: Usage,
): Promise<{ events: ExtractedEvent[]; extracted: number; cached: boolean }> {
  // Listing pages rotate promo slots on every load, so a page counts as unchanged when
  // its set of linked events is nearly the same; a max age still catches edits.
  const linkSet = [...new Set(content.links)].sort();
  const hash = createHash("sha256").update(linkSet.length >= 20 ? linkSet.join("\n") : content.text).digest("hex");
  const [prev] = await db.query<{ hash: string; links: string[] | null; events: ExtractedEvent[] }>(
    `select hash, links, events from source_pages where url = $1 and fetched_at > now() - interval '${isToday ? TODAY_MAX_AGE_HOURS : FUTURE_MAX_AGE_HOURS} hours'`,
    [page.url],
  );
  const unchanged = prev && (!isToday || prev.hash === hash || nearlySame(prev.links, linkSet));
  if (unchanged && !(fresh && isToday)) return { events: prev.events, extracted: 0, cached: true };

  const parts = chunk(content.text, CHUNK_CHARS);
  const results = await Promise.all(
    parts.map((part) => run(() => extractEvents(page.source, page.url, page.dates, part, usage))),
  );
  const resolve = (url: string | null) => {
    const id = url?.match(/^\[?L(\d+)\]?$/)?.[1];
    if (id) return content.links[Number(id)] ?? null;
    return url && /^https?:\/\//.test(url) ? url : null;
  };
  const found = results.flat().map((e) => ({ ...e, url: resolve(e.url) }));

  // Keep what earlier runs found on this page too: one pass can miss listings that another catches.
  const [earlier] = await db.query<{ events: ExtractedEvent[] }>("select events from source_pages where url = $1", [page.url]);
  const foundTokens = found.map((e) => titleTokens(e.title));
  const events = [
    ...found,
    ...(earlier?.events ?? []).filter((old) => {
      const t = titleTokens(old.title);
      return !foundTokens.some((f) => similar(f, t));
    }),
  ];
  await db.query(
    `insert into source_pages (url, source, hash, events, links, fetched_at) values ($1,$2,$3,$4::text::jsonb,$5::text::jsonb,now())
     on conflict (url) do update set hash = $3, events = $4::text::jsonb, links = $5::text::jsonb, fetched_at = now()`,
    [page.url, page.source, hash, JSON.stringify(events), JSON.stringify(linkSet)],
  );
  return { events, extracted: found.length, cached: false };
}

/** `fresh` re-reads today's pages even when they look unchanged, e.g. to check extraction quality. */
export async function ingestEvents({ fresh = false } = {}): Promise<IngestSummary> {
  const db = await getDb();
  const now = new Date();
  const dates = Array.from({ length: DAYS }, (_, i) => localDate(new Date(now.getTime() + i * 24 * 3600_000)));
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

  // Pages run concurrently; every chunk from every page shares one limit on model calls.
  const run = gate(LLM_CONCURRENCY);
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
    [now, DAYS + 1],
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
    const id = createHash("sha1").update(`${date}|${[...tokens].sort().join(" ")}`).digest("hex").slice(0, 16);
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

  for (const { row: r } of pool.filter((p) => p.dirty)) {
    const sourceCount = new Set(r.sources.map((s) => s.source)).size;
    await db.query(
      `insert into events (id, title, start_at, end_at, all_day, venue, address, neighborhood, url, price, category,
                           interest, why, sources, source_count, first_seen, last_seen)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::text::jsonb,$15,now(),now())
       on conflict (id) do update set title = $2, start_at = $3, end_at = $4, all_day = $5, venue = $6, address = $7,
         neighborhood = $8, url = $9, price = $10, category = $11, interest = $12, why = $13, sources = $14::text::jsonb,
         source_count = $15, last_seen = now()`,
      [r.id, r.title, r.start_at, r.end_at, r.all_day, r.venue, r.address, r.neighborhood, r.url, r.price, r.category,
        r.interest, r.why, JSON.stringify(r.sources), sourceCount],
    );
    summary.upserted++;
  }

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
  const nowLine = `Now: ${now.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "full", timeStyle: "short" })}`;
  const fmt = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  // Muted categories and thumbed-down events are never offered; likes and dislikes steer the rest.
  const taste = await tasteSummary(db);
  const disliked = new Set(
    (await db.query<{ event_id: string }>("select event_id from event_feedback where vote < 0")).map((r) => r.event_id),
  );

  const results = await mapLimit(dates, 4, async (date) => {
    // Today's events that have already started can't be recommended, so they aren't offered.
    const rows = await db.query<EventRow & { source_count: number }>(
      `select id, title, start_at, end_at, all_day, venue, price, category, interest, why, sources, source_count
       from events
       where merged_into is null
         and start_at >= ($1::date)::timestamp at time zone 'America/New_York'
         and start_at < ($1::date + 1)::timestamp at time zone 'America/New_York'
         and (all_day or start_at > $2)
       order by interest desc nulls last limit 250`,
      [date, now],
    ).then((all) => all.filter((r) => !disliked.has(r.id) && !taste.muted.has(r.category ?? "other")));
    if (!rows.length) return { rows, result: null };
    const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
    const context = [nowLine, `Day to curate: ${day}${date === dates[0] ? " (today)" : ""}`, weatherLine, taste.text]
      .filter(Boolean)
      .join("\n");
    const lines = rows.map((r) =>
      [r.id, r.all_day ? "all day" : fmt(r.start_at), r.title, r.venue ?? "?", r.category, r.price, r.source_count, r.interest].join(" | "),
    );
    try {
      return { rows, result: await curateEvents(lines, context, summary.usage) };
    } catch (err) {
      summary.errors.push(`curate ${date}: ${err}`);
      return { rows, result: null };
    }
  });

  await db.query("update events set pick_rank = null, pick_why = null where pick_rank is not null");
  for (const { rows, result } of results) {
    if (!result) continue;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const group of result.duplicates) {
      const keep = byId.get(group.keep);
      if (!keep) continue;
      for (const id of group.drop) {
        const drop = byId.get(id);
        if (!drop || id === keep.id) continue;
        for (const s of drop.sources) if (!keep.sources.some((k) => k.url === s.url)) keep.sources.push(s);
        await db.query("update events set merged_into = $2 where id = $1", [id, keep.id]);
        summary.merged++;
      }
      await db.query("update events set sources = $2::text::jsonb, source_count = $3 where id = $1", [
        keep.id,
        JSON.stringify(keep.sources),
        new Set(keep.sources.map((s) => s.source)).size,
      ]);
    }
    let rank = 0;
    for (const p of result.picks.slice(0, 5)) {
      if (!byId.has(p.id)) continue;
      await db.query("update events set pick_rank = $2, pick_why = $3 where id = $1", [p.id, ++rank, p.why]);
      summary.picks++;
    }
  }
}
