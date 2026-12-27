/**
 * What the app needs to know about a city. Everything city-specific lives in one folder per
 * city (src/cities/<id>/); the rest of the code reads the current one with currentCity().
 * Data in this file's shape is safe for the browser; server-only parts (event sources,
 * venues, transit) are in `CityServer` (src/cities/server.ts).
 */
export type Point = { lat: number; lon: number };

/** One theme's colors. Each becomes a CSS variable: surface2 → --surface-2, kindArrivals → --kind-arrivals. */
export interface Palette {
  background: string;
  surface: string;
  surface2: string;
  border: string;
  foreground: string;
  muted: string;
  accent: string;
  /** Text on the accent color. */
  accentInk: string;
  /** Top picks and starred events. */
  pick: string;
  /** Surge kinds, so the Now list reads like a transit map legend. */
  kindArrivals: string;
  kindCrowding: string;
  kindEvent: string;
  kindExodus: string;
  kindBusy: string;
}

export interface Theme {
  /** The deep brand color: app icon tile, plan card, splash screen. */
  brand: string;
  light: Palette;
  dark: Palette;
}

export interface City {
  /** Short id, used in the user agent and when picking a city: "boston". */
  id: string;
  /** "Boston": used in prose ("Today in Boston"), the header and the city picker. */
  name: string;
  /** ISO country code: "US", "IT". */
  country: string;
  /** State or region, for web searches: "Massachusetts", "Lombardy". */
  state: string;
  /** Added after a neighborhood in map searches: "MA" → "Back Bay, MA"; "Milano, Italy". */
  mapsRegion: string;
  /** IANA time zone; all "local" dates, slots and times use it. */
  tz: string;
  /** Where the map opens and the center for nearby-event searches. */
  center: Point;
  /** The metro area: geocoding is limited to it. */
  bbox: { west: number; south: number; east: number; north: number };
  /** How the LLM should describe the area events must be in. */
  region: string;
  /** Example neighborhoods for the extraction schema, e.g. "Back Bay, Cambridge". */
  neighborhoodExamples: string;
  /** Neighborhood names and centers, for labeling surges ("Back Bay", "near Allston"). */
  places: [name: string, lat: number, lon: number][];
  /** Town names that, alone, are too vague to place a venue ("Boston", "Cambridge"). */
  towns: string[];
  /**
   * Where the forecast comes from: the US National Weather Service (its grid: office and x,y,
   * from api.weather.gov/points/<lat>,<lon>), or Open-Meteo anywhere else (at the center).
   */
  weather: { provider: "nws"; grid: string } | { provider: "open-meteo"; unit: "celsius" | "fahrenheit" };
  bikeShare: {
    name: string;
    /** GBFS base URL, serving station_information.json and station_status.json. */
    gbfs: string;
  };
  transit: {
    /** The agency's short name, as riders say it: "MBTA". */
    agency: string;
    /** How riders call the subway in prose: "the T". */
    nickname: string;
    /** "live": realtime departures; "schedule": a published timetable only. */
    data: "live" | "schedule";
    /** Whether the agency publishes service alerts (detours, delays) we read. */
    alerts: boolean;
  };
  /**
   * Web searches a day for the causes of unannounced surges (each costs money). 0 still
   * records them and matches them against listings, just without searching the web.
   */
  webChecksPerDay: number;
  /**
   * Whether the city has a Places tab: lasting spots (studios, weekly sessions, curious
   * corners) found in OpenStreetMap and by a weekly web search, which costs money.
   */
  placesCatalog: boolean;
  /**
   * The Postgres database holding this city's data, on the same server as DATABASE_URL.
   * Omit to use DATABASE_URL's own database (Boston, which predates the other cities).
   * Created on first use.
   */
  database?: string;
  /** Colors; a city without its own uses the neutral DEFAULT_THEME (src/cities/theme.ts). */
  theme?: Theme;
}
