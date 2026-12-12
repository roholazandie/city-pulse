import "server-only";
import { env } from "@/server/env";
import { BOSTON } from "@/shared/geo";
import { decode, htmlToText, jsonLdEvents } from "@/server/ingest/html";

const LOCALIST_MAX_PAGES = 5;

export const USER_AGENT = "BostonPulse/1.0 (personal event digest; +https://boston-pulse.vercel.app)";

export interface Page {
  source: string;
  url: string;
  /** Dates (YYYY-MM-DD) this page is expected to cover. */
  dates: string[];
  /** How to read it: a web page (default) or a structured calendar feed. */
  kind?: "html" | "localist" | "bibliocommons";
}

/** Listing pages to read. Add a site here and the LLM handles its format. */
export function listingPages(dates: string[]): Page[] {
  const days = dates.length;
  const feeds: Page[] = [
    // Localist calendars return a week of structured events in one request.
    { source: "MIT", url: `https://calendar.mit.edu/api/2/events?days=${days}&pp=100`, dates, kind: "localist" },
    {
      source: "Northeastern",
      url: `https://calendar.northeastern.edu/api/2/events?days=${days}&pp=100`,
      dates,
      kind: "localist",
    },
    { source: "City of Boston", url: "https://www.boston.gov/events", dates },
  ];
  return feeds.concat(
    dates.flatMap((d) => {
      const [y, m, day] = d.split("-").map(Number);
      return [
        {
          source: "The Boston Calendar",
          url: `https://www.thebostoncalendar.com/events?date=${d}&day=${day}&month=${m}&year=${y}`,
          dates: [d],
        },
        {
          source: "Eventbrite",
          url: `https://www.eventbrite.com/d/ma--boston/all-events/?start_date=${d}&end_date=${d}`,
          dates: [d],
        },
        {
          source: "Boston Public Library",
          url: `https://gateway.bibliocommons.com/v2/libraries/bpl/events?startDate=${d}&endDate=${d}&limit=200`,
          dates: [d],
          kind: "bibliocommons" as const,
        },
      ];
    }),
  );
}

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

/** Localist (MIT, Northeastern): one line per occurrence. */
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
  return { text: lines.join("\n"), links: [] };
}

/** Bibliocommons (Boston Public Library): one line per program, with its branch. */
async function readBibliocommons(page: Page): Promise<PageContent> {
  const json = await getJson(page.url);
  const locations = json.entities?.locations ?? {};
  const lines = Object.values(json.entities?.events ?? {}).map((e) => {
    const d = (e as { id: string; definition: Record<string, string> }).definition;
    const id = (e as { id: string }).id;
    const branch = locations[d.branchLocationId]?.name;
    return line([
      d.title,
      d.start,
      d.end,
      !branch
        ? "Boston Public Library"
        : /library/i.test(branch)
          ? `${branch}, Boston Public Library`
          : `${branch} branch, Boston Public Library`,
      `https://bpl.bibliocommons.com/events/${id}`,
      (d.description ?? "").replace(/<[^>]+>/g, " ").slice(0, 160),
    ]);
  });
  return { text: lines.join("\n"), links: [] };
}

export interface PageContent {
  text: string;
  /** Targets for `[L<n>]` link ids in `text`. */
  links: string[];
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
  return records.length >= 3 ? { text: records.join("\n"), links: [] } : htmlToText(html, page.url);
}

/** Ticketmaster's API, flattened to the same line format. Optional: needs TICKETMASTER_API_KEY. */
export async function readTicketmaster(): Promise<PageContent | null> {
  const key = env.ticketmasterKey();
  if (!key) return null;
  const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const params = new URLSearchParams({
    apikey: key,
    latlong: `${BOSTON.lat},${BOSTON.lon}`,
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
  const text = ((json._embedded?.events ?? []) as TmEvent[])
    .map((e) => {
      const venue = e._embedded?.venues?.[0];
      const start = e.dates?.start;
      return [e.name, start?.dateTime ?? start?.localDate, venue?.name, venue?.address?.line1, e.url].join(" | ");
    })
    .join("\n");
  return { text, links: [] };
}
