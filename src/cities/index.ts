import { boston } from "@/cities/boston/city";
import { milan } from "@/cities/milan/city";
import { nyc } from "@/cities/nyc/city";
import type { City } from "@/cities/types";

export type { City, Point } from "@/cities/types";

/** The app as a whole; each city is a view of it. */
export const APP = {
  name: "City Pulse",
  siteUrl: "https://my-city-pulse.vercel.app",
};

/** Every city the app knows, in picker order. Add a city's folder, then list it here and in server.ts. */
export const CITIES: Record<string, City> = { boston, nyc, milan };
export const CITY_LIST: City[] = Object.values(CITIES);
export const DEFAULT_CITY = "boston";

/** Where the browser remembers the chosen city. */
export const CITY_KEY = "bp-city";

/** Inline script for the page head: sets data-city before first paint so the colors don't flash. */
export const CITY_BOOT = `try{var c=new URLSearchParams(location.search).get("city")||localStorage.getItem("${CITY_KEY}");if(c&&/^[a-z0-9-]+$/.test(c))document.documentElement.dataset.city=c}catch(e){}`;

export const isCityId = (v: unknown): v is string => typeof v === "string" && Object.hasOwn(CITIES, v);

/**
 * Which city the code is working for right now. In the browser it's the city picked in the
 * app (src/client/cityStore.ts); on the server it's the city of the request being handled
 * (src/cities/server.ts `withCity`). Read it when needed, never once at module load.
 */
let resolve: () => City = () => CITIES[DEFAULT_CITY];

export const currentCity = (): City => resolve();

/** Installs how `currentCity` finds the city; called once by the browser store and the server. */
export function setCityResolver(fn: () => City) {
  resolve = fn;
}

/** The city whose area contains a point, if any (to pick a first city from your location). */
export function cityAt(p: { lat: number; lon: number }): City | null {
  return CITY_LIST.find((c) => p.lat >= c.bbox.south && p.lat <= c.bbox.north && p.lon >= c.bbox.west && p.lon <= c.bbox.east) ?? null;
}

/** The app's address for a city, e.g. "/?city=nyc#events", so a notification opens the right city. */
export const cityPath = (hash = "", id = currentCity().id) => `/?city=${id}${hash}`;
