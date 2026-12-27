import "server-only";
import { places } from "@/cities/boston/places";
import { listingPages } from "@/cities/boston/sources";
import { venues } from "@/cities/boston/venues";
import type { CityServer } from "@/cities/server";
import { mbta } from "@/server/transit/mbta";

export const bostonServer: CityServer = { listingPages, venues, transit: mbta, places };
