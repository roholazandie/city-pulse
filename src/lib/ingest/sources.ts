import { BOSTON } from "../geo";
import { htmlToText, jsonLdEvents } from "./html";

export const USER_AGENT = "BostonPulse/1.0 (personal event digest; +https://boston-pulse.vercel.app)";

export interface Page {
  source: string;
  url: string;
  /** Dates (YYYY-MM-DD) this page is expected to cover. */
  dates: string[];
}

/** Listing pages to read. Add a site here and the LLM handles its format. */
export function listingPages(today: string, tomorrow: string): Page[] {
  const bc = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return `https://www.thebostoncalendar.com/events?date=${d}&day=${day}&month=${m}&year=${y}`;
  };
  return [
    { source: "The Boston Calendar", url: bc(today), dates: [today] },
    { source: "The Boston Calendar", url: bc(tomorrow), dates: [tomorrow] },
    { source: "Eventbrite", url: "https://www.eventbrite.com/d/ma--boston/events--today/", dates: [today] },
    { source: "Eventbrite", url: "https://www.eventbrite.com/d/ma--boston/events--tomorrow/", dates: [tomorrow] },
  ];
}

export interface PageContent {
  text: string;
  /** Targets for `[L<n>]` link ids in `text`. */
  links: string[];
}

/** Fetches a page and returns what the model should read: JSON-LD records when the site has them, else page text. */
export async function readPage(page: Page): Promise<PageContent> {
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
  const key = process.env.TICKETMASTER_API_KEY;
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
  const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${params}`, { cache: "no-store" });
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
