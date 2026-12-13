import "server-only";
import { listingPages } from "@/cities/nyc/sources";
import { venues } from "@/cities/nyc/venues";
import type { CityServer } from "@/cities/server";
import { mta } from "@/server/transit/mta";

export const nycServer: CityServer = { listingPages, venues, transit: mta };
