import "server-only";
import { city } from "@/cities";

export interface Weather {
  name: string;
  temperature: number;
  unit: string;
  short: string;
  detail: string;
}

let cached: { at: number; value: Weather[] } | undefined;

export async function fetchWeather(): Promise<Weather[]> {
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
  const res = await fetch(`https://api.weather.gov/gridpoints/${city.weatherGrid}/forecast`, {
    headers: { "user-agent": `${city.id}-pulse (personal project)`, accept: "application/geo+json" },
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
  cached = { at: Date.now(), value };
  return value;
}
