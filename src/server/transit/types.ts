/**
 * What the app needs from a city's transit agency. Each agency gets an adapter that
 * implements `TransitProvider` (Boston: ./mbta); the rest of the app only sees these types.
 */

export type Point = { lat: number; lon: number };

export interface Vehicle {
  route: string;
  lat: number;
  lon: number;
  /** 0 = empty-ish, 2 = packed. Agencies without crowding data report 0. */
  load: number;
}

/** Causes that mean "something is happening here", as opposed to routine service issues. */
export const EVENT_CAUSES = new Set(["SPECIAL_EVENT", "PARADE", "DEMONSTRATION", "POLICE_ACTIVITY", "POLICE_ACTION", "FIRE"]);

export interface Alert {
  id: string;
  /** GTFS-realtime style cause, e.g. SPECIAL_EVENT, TRAFFIC. */
  cause: string;
  effect: string;
  severity: number;
  header: string;
  /** e.g. "National Jacky Liang Day", pulled from "... due to X." */
  label: string | null;
  stops: string[];
  endsAt: string | null;
  delayMinutes: number;
}

export interface TransitOption {
  route: string;
  /** e.g. "Green Line E", "Red Line", "Bus 39". */
  name: string;
  /** Hex color without '#'. */
  color: string;
  /** Text on that color, when white won't read (NYC's yellow N/Q/R/W). */
  textColor?: string;
  fromStop: string;
  toStop: string;
  walkToStopMin: number;
  /** When to start walking to make this departure. */
  leaveAt: string;
  departsAt: string;
  rideMin: number;
  walkFromStopMin: number;
  arriveAt: string;
}

export interface Directions {
  walkMin: number;
  options: TransitOption[];
}

/** A station riders can walk to, with the agency's id for it. */
export interface Station extends Point {
  id: string;
  name: string;
  /** Lines in rider terms: "Orange, Green". */
  lines: string;
}

/** Scheduled departures on one route and direction. */
export interface RouteDepartures {
  name: string;
  /** Hex color without '#'. */
  color: string;
  textColor?: string;
  headsign: string;
  times: string[];
}

export interface TransitProvider {
  /** Vehicles in service right now, with how full they are. */
  fetchVehicles(): Promise<Vehicle[]>;
  /** Service alerts in effect now. */
  fetchAlerts(): Promise<Alert[]>;
  /** Coordinates for stop ids that alerts mention. */
  fetchStopCoords(ids: string[]): Promise<Map<string, Point>>;
  /** Single-seat rides from `from` to `to` using live departures. */
  directions(from: Point, to: Point): Promise<Directions>;
  /**
   * Departures from each station between two times, keyed by station id. Null when the
   * agency can't tell that far ahead yet (live-only feeds cover about the next hour).
   */
  departures(stations: Station[], from: Date, until: Date): Promise<Map<string, RouteDepartures[]> | null>;
  /** For timetable-only agencies: the last date the timetable covers (YYYY-MM-DD), for the health check. */
  timetableEnds?(): string | null;
}

/** A venue big enough to jam its station when a show lets out. */
export interface Venue extends Point {
  name: string;
  /** Matches the venue's name in listings. */
  match: RegExp;
  /** Minutes the main station stays jammed after the crowd lets out. */
  crushMin: number;
  main: Station;
  /** Quieter options, best first. */
  alternatives: Station[];
}
