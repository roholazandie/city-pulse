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

/** The next few periods of the current city's forecast: NWS in the US, Open-Meteo elsewhere. */
export async function fetchWeather(): Promise<Weather[]> {
  const city = currentCity();
  const cached = cache.get(city.id);
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
  const value = city.weather.provider === "nws" ? await nws(city.weather.grid) : await openMeteo(city.weather.unit);
  cache.set(city.id, { at: Date.now(), value });
  return value;
}

async function nws(grid: string): Promise<Weather[]> {
  const res = await fetch(`https://api.weather.gov/gridpoints/${grid}/forecast`, {
    headers: { "user-agent": "city-pulse (personal project)", accept: "application/geo+json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`NWS ${res.status}`);
  const json = await res.json();
  return json.properties.periods.slice(0, 3).map(
    (p: Record<string, never>): Weather => ({
      name: p.name,
      temperature: p.temperature,
      unit: p.temperatureUnit,
      short: p.shortForecast,
      detail: p.detailedForecast,
    }),
  );
}

/** WMO weather codes (as Open-Meteo reports them), in words. */
const WMO: [number[], string][] = [
  [[0], "Clear"],
  [[1], "Mostly clear"],
  [[2], "Partly cloudy"],
  [[3], "Overcast"],
  [[45, 48], "Fog"],
  [[51, 53, 55, 56, 57], "Drizzle"],
  [[61, 63, 66], "Rain"],
  [[65, 67], "Heavy rain"],
  [[71, 73, 77], "Snow"],
  [[75], "Heavy snow"],
  [[80, 81], "Rain showers"],
  [[82], "Heavy showers"],
  [[85, 86], "Snow showers"],
  [[95, 96, 99], "Thunderstorms"],
];
export const wmoText = (code: number) => WMO.find(([codes]) => codes.includes(code))?.[1] ?? "Mixed";

interface OpenMeteo {
  current: { temperature_2m: number; weather_code: number };
  daily: {
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: (number | null)[];
  };
}

/** Now, today and tomorrow from an Open-Meteo forecast. */
export function fromOpenMeteo(json: OpenMeteo, unit: string): Weather[] {
  const d = json.daily;
  const day = (i: number) => {
    const rain = d.precipitation_probability_max[i];
    return `${wmoText(d.weather_code[i])}, high ${Math.round(d.temperature_2m_max[i])}°, low ${Math.round(d.temperature_2m_min[i])}°${
      rain != null && rain >= 30 ? `, ${rain}% chance of rain` : ""
    }.`;
  };
  return [
    {
      name: "Now",
      temperature: Math.round(json.current.temperature_2m),
      unit,
      short: wmoText(json.current.weather_code),
      detail: `Today: ${day(0)} Tomorrow: ${day(1)}`,
    },
    { name: "Today", temperature: Math.round(d.temperature_2m_max[0]), unit, short: wmoText(d.weather_code[0]), detail: day(0) },
    { name: "Tomorrow", temperature: Math.round(d.temperature_2m_max[1]), unit, short: wmoText(d.weather_code[1]), detail: day(1) },
  ];
}

async function openMeteo(unit: "celsius" | "fahrenheit"): Promise<Weather[]> {
  const city = currentCity();
  const params = new URLSearchParams({
    latitude: String(city.center.lat),
    longitude: String(city.center.lon),
    current: "temperature_2m,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: city.tz,
    forecast_days: "2",
    temperature_unit: unit,
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return fromOpenMeteo(await res.json(), unit === "celsius" ? "C" : "F");
}
