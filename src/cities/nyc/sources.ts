import "server-only";
import type { Page } from "@/server/ingest/sources";

/**
 * New York's listing pages. Add a site here and the LLM handles its format. (University and
 * library calendars that Boston reads in structured form are closed to scripts here.)
 */
export function listingPages(dates: string[]): Page[] {
  const feeds: Page[] = [
    // The Skint: a daily, hand-picked list of free and cheap things, covering several days per page.
    { source: "The Skint", url: "https://theskint.com/", dates },
    { source: "NYC Tourism", url: "https://www.nyctourism.com/events/", dates },
    { source: "AllEvents", url: "https://allevents.in/new%20york/all", dates },
  ];
  return feeds.concat(
    dates.flatMap((d) => {
      const [y, m, day] = d.split("-").map(Number);
      return [
        { source: "DoNYC", url: `https://donyc.com/events/${y}/${m}/${day}`, dates: [d] },
        {
          source: "Eventbrite",
          url: `https://www.eventbrite.com/d/ny--new-york/all-events/?start_date=${d}&end_date=${d}`,
          dates: [d],
        },
      ];
    }),
  );
}
