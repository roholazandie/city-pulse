import "server-only";
import { APP, currentCity } from "@/cities";
import { cityServer } from "@/cities/server";
import { env } from "@/server/env";
import { decode, htmlToText, jsonLdEvents } from "@/server/ingest/html";

const LOCALIST_MAX_PAGES = 5;

export const USER_AGENT = `CityPulse/1.0 (personal event digest; +${APP.siteUrl})`;

export interface Page {
  source: string;
  url: string;
  /** Dates (YYYY-MM-DD) this page is expected to cover. */
  dates: string[];
  /** How to read it: a web page (default) or a structured calendar feed. */
  kind?: "html" | "localist" | "bibliocommons";
  /** Who runs the calendar, for feeds whose entries only name a room or branch ("Boston Public Library"). */
  owner?: string;
}

/** Listing pages to read for the city's events (each city lists its own sites). */
export const listingPages = (dates: string[]): Page[] => cityServer().listingPages(dates);

async function getJson(url: string) {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

const line = (parts: unknown[]) =>
  parts.map((v) => (v == null ? "" : decode(String(v)).replace(/\s+/g, " ").trim())).join(" | ");

/** Localist university calendars (MIT, Northeastern): one line per occurrence. */
async function readLocalist(page: Page): Promise<PageContent> {
  const lines: string[] = [];
  // Busy weeks run past one page of 100; follow the pages (a few at most).
  for (let n = 1; n <= LOCALIST_MAX_PAGES; n++) {
    const json = await getJson(`${page.url}&page=${n}`);
    for (const { event: e } of json.events ?? []) {
      for (const { event_instance: i } of e.event_instances ?? []) {
        lines.push(
          line([e.title, i.start, i.end, e.location_name, e.address, e.localist_url, (e.description_text ?? "").slice(0, 160)]),
        );
      }
    }
    if (n >= (json.page?.total ?? 1)) break;
  }
  return recordsContent(lines);
}

/** Bibliocommons public library calendars: one line per program, with its branch. */
async function readBibliocommons(page: Page): Promise<PageContent> {
  const json = await getJson(page.url);
  // gateway.bibliocommons.com/v2/libraries/<code>/events → <code>.bibliocommons.com/events/<id>
  const code = page.url.match(/\/libraries\/([^/]+)\//)?.[1];
  const library = page.owner ?? page.source;
  const locations = json.entities?.locations ?? {};
  const lines = Object.values(json.entities?.events ?? {}).map((e) => {
    const d = (e as { id: string; definition: Record<string, string> }).definition;
    const id = (e as { id: string }).id;
    const branch = locations[d.branchLocationId]?.name;
    return line([
      d.title,
      d.start,
      d.end,
      !branch ? library : /library/i.test(branch) ? `${branch}, ${library}` : `${branch} branch, ${library}`,
      code ? `https://${code}.bibliocommons.com/events/${id}` : null,
      (d.description ?? "").replace(/<[^>]+>/g, " ").slice(0, 160),
    ]);
  });
  return recordsContent(lines);
}

export interface PageContent {
  text: string;
  /** Targets for `[L<n>]` link ids in `text`. */
  links: string[];
  /**
   * For structured records (one event per line): each link's event title, so an event the
   * model returned without a link can be matched back to its record.
   */
  titles?: (string | null)[];
}

/**
 * Structured lines ("title | start | … | https://…") as page content, with each URL swapped
 * for a short link id like [L3], the same as page text. The model copies ids reliably but
 * often drops long URLs from records.
 */
export function recordsContent(lines: string[]): PageContent {
  const links: string[] = [];
  const titles: (string | null)[] = [];
  const text = lines
    .map((line) => {
      const title = line.split(" | ")[0]?.trim() || null;
      return line.replace(/https?:\/\/[^\s|]+/g, (url) => {
        titles.push(title);
        return `[L${links.push(url) - 1}]`;
      });
    })
    .join("\n");
  return { text, links, titles };
}

/** Fetches a page and returns what the model should read: JSON-LD records when the site has them, else page text. */
export async function readPage(page: Page): Promise<PageContent> {
  if (page.kind === "localist") return readLocalist(page);
  if (page.kind === "bibliocommons") return readBibliocommons(page);
  const res = await fetch(page.url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${page.source} ${res.status}`);
  const html = await res.text();
  const records = jsonLdEvents(html);
  return records.length >= 3 ? recordsContent(records) : htmlToText(html, page.url);
}

/** Ticketmaster's API, flattened to the same line format. Optional: needs TICKETMASTER_API_KEY. */
export async function readTicketmaster(): Promise<PageContent | null> {
  const key = env.ticketmasterKey();
  if (!key) return null;
  const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const params = new URLSearchParams({
    apikey: key,
    latlong: `${currentCity().center.lat},${currentCity().center.lon}`,
    radius: "10",
    unit: "miles",
    startDateTime: iso(new Date()),
    endDateTime: iso(new Date(Date.now() + 40 * 3600_000)),
    size: "200",
    sort: "date,asc",
  });
  const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Ticketmaster ${res.status}`);
  const json = await res.json();
  type TmEvent = {
    name: string;
    url: string;
    dates?: { start?: { dateTime?: string; localDate?: string } };
    _embedded?: { venues?: { name?: string; address?: { line1?: string } }[] };
  };
  const lines = ((json._embedded?.events ?? []) as TmEvent[]).map((e) => {
    const venue = e._embedded?.venues?.[0];
    const start = e.dates?.start;
    return [e.name, start?.dateTime ?? start?.localDate, venue?.name, venue?.address?.line1, e.url].join(" | ");
  });
  return recordsContent(lines);
}
