import "server-only";
import { city } from "@/cities";
import { bostonServer } from "@/cities/boston/server";
import { nycServer } from "@/cities/nyc/server";
import type { Page } from "@/server/ingest/sources";
import type { TransitProvider, Venue } from "@/server/transit/types";

/** The server-only side of a city: where its events are listed, its big venues, and its transit agency. */
export interface CityServer {
  /** Listing pages covering these dates (YYYY-MM-DD). */
  listingPages(dates: string[]): Page[];
  /** Venues that jam their station when a show lets out; empty is fine. */
  venues: Venue[];
  transit: TransitProvider;
}

const SERVERS: Record<string, CityServer> = { boston: bostonServer, nyc: nycServer };

export const cityServer: CityServer = SERVERS[city.id];
if (!cityServer) throw new Error(`No server settings for city "${city.id}"; add it to src/cities/server.ts`);
