import { boston } from "@/cities/boston/city";
import { nyc } from "@/cities/nyc/city";
import type { City } from "@/cities/types";

export type { City, Point } from "@/cities/types";

/** Every city the app knows. Add a city's folder, then list it here and in server.ts. */
export const CITIES: Record<string, City> = { boston, nyc };

/**
 * The city this deployment serves, picked at build time with NEXT_PUBLIC_CITY (so the browser
 * bundle agrees with the server). Defaults to Boston.
 */
export const city: City = pick(process.env.NEXT_PUBLIC_CITY ?? "boston");

function pick(id: string): City {
  const found = CITIES[id];
  if (!found) throw new Error(`Unknown NEXT_PUBLIC_CITY "${id}"; known: ${Object.keys(CITIES).join(", ")}`);
  return found;
}
