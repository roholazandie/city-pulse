import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { CITIES, currentCity, DEFAULT_CITY, isCityId, setCityResolver, type City } from "@/cities";
import { bostonServer } from "@/cities/boston/server";
import { milanServer } from "@/cities/milan/server";
import { nycServer } from "@/cities/nyc/server";
import type { Page } from "@/server/ingest/sources";
import type { FoundPlace } from "@/server/places/store";
import type { TransitProvider, Venue } from "@/server/transit/types";

/** The server-only side of a city: where its events are listed, its big venues, and its transit agency. */
export interface CityServer {
  /** Listing pages covering these dates (YYYY-MM-DD). */
  listingPages(dates: string[]): Page[];
  /** Venues that jam their station when a show lets out; empty is fine. */
  venues: Venue[];
  transit: TransitProvider;
  /** Places added by hand to the Places catalog (ones the searches haven't found). */
  places?: FoundPlace[];
}

const SERVERS: Record<string, CityServer> = { boston: bostonServer, nyc: nycServer, milan: milanServer };

for (const id of Object.keys(CITIES)) {
  if (!SERVERS[id]) throw new Error(`No server settings for city "${id}"; add it to src/cities/server.ts`);
}

// Each request runs inside its city; code anywhere below reads it with currentCity().
const requestCity = new AsyncLocalStorage<City>();
setCityResolver(() => requestCity.getStore() ?? CITIES[DEFAULT_CITY]);

/** Runs `fn` as the given city: its database, time zone, feeds and transit. */
export function withCity<T>(id: string, fn: () => T): T {
  if (!isCityId(id)) throw new Error(`Unknown city "${id}"`);
  return requestCity.run(CITIES[id], fn);
}

/** The city of a request: `?city=` (default Boston), or null when it names an unknown city. */
export function cityOf(request: Request): string | null {
  const id = new URL(request.url).searchParams.get("city") ?? DEFAULT_CITY;
  return isCityId(id) ? id : null;
}

/** The server-only settings of the current city. */
export const cityServer = (): CityServer => SERVERS[currentCity().id];
