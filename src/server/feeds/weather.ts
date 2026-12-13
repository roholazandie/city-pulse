import "server-only";
import { currentCity } from "@/cities";

export interface Weather {
  name: string;
  temperature: number;
  unit: string;
  short: string;
  detail: string;
}

// Forecasts change slowly; cached per city for 30 minutes.
const cache = new Map<string, { at: number; value: Weather[] }>();

export async function fetchWeather(): Promise<Weather[]> {
  const grid = currentCity().weatherGrid;
  const cached = cache.get(grid);
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
  const res = await fetch(`https://api.weather.gov/gridpoints/${grid}/forecast`, {
    headers: { "user-agent": "city-pulse (personal project)", accept: "application/geo+json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`NWS ${res.status}`);
  const json = await res.json();
  const value = json.properties.periods.slice(0, 3).map(
    (p: Record<string, never>): Weather => ({
      name: p.name,
      temperature: p.temperature,
      unit: p.temperatureUnit,
      short: p.shortForecast,
      detail: p.detailedForecast,
    }),
  );
  cache.set(grid, { at: Date.now(), value });
  return value;
}
