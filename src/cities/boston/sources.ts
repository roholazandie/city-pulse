import "server-only";
import type { Page } from "@/server/ingest/sources";

/** Boston's listing pages. Add a site here and the LLM handles its format. */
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
