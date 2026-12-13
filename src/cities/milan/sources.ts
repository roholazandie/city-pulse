import "server-only";
import type { Page } from "@/server/ingest/sources";

/**
 * Milan's listing pages, in Italian; the model reads them as they are, keeps titles as
 * listed and writes its notes in English. (The city's own culture calendar and YesMilano
 * refuse scripts.)
 */
export function listingPages(dates: string[]): Page[] {
  const feeds: Page[] = [
    { source: "MilanoToday", url: "https://www.milanotoday.it/eventi/", dates },
    { source: "Zero", url: "https://zero.eu/it/milano/", dates },
    { source: "AllEvents", url: "https://allevents.in/milan/all", dates },
  ];
  return feeds.concat(
    dates.map((d) => ({
      source: "Eventbrite",
      url: `https://www.eventbrite.it/d/italy--milano/all-events/?start_date=${d}&end_date=${d}`,
      dates: [d],
    })),
  );
}
