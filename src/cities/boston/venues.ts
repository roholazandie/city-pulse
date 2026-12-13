import "server-only";
import type { Station, Venue } from "@/server/transit/types";

/**
 * Boston's big venues and the MBTA stations around them, for "Getting out" advice.
 * Station ids are MBTA parent stations (api-v3.mbta.com/stops?filter[location_type]=1).
 */
const S = {
  north: { id: "place-north", name: "North Station", lines: "Orange, Green, Commuter Rail", lat: 42.365577, lon: -71.06129 },
  haymarket: { id: "place-haecl", name: "Haymarket", lines: "Orange, Green", lat: 42.363021, lon: -71.05829 },
  bowdoin: { id: "place-bomnl", name: "Bowdoin", lines: "Blue", lat: 42.361365, lon: -71.062037 },
  sciencePark: { id: "place-spmnl", name: "Science Park/West End", lines: "Green", lat: 42.366664, lon: -71.067666 },
  kenmore: { id: "place-kencl", name: "Kenmore", lines: "Green B, C, D", lat: 42.348949, lon: -71.095169 },
  lansdowne: { id: "place-WML-0025", name: "Lansdowne", lines: "Commuter Rail", lat: 42.347581, lon: -71.099974 },
  fenway: { id: "place-fenwy", name: "Fenway", lines: "Green D", lat: 42.345403, lon: -71.104213 },
  hynes: { id: "place-hymnl", name: "Hynes Convention Center", lines: "Green B, C, D", lat: 42.347888, lon: -71.087903 },
  mfa: { id: "place-mfa", name: "Museum of Fine Arts", lines: "Green E", lat: 42.337711, lon: -71.095512 },
  amory: { id: "place-amory", name: "Amory Street", lines: "Green B", lat: 42.350992, lon: -71.114748 },
  babcock: { id: "place-babck", name: "Babcock Street", lines: "Green B", lat: 42.351616, lon: -71.119924 },
  buCentral: { id: "place-bucen", name: "Boston University Central", lines: "Green B", lat: 42.350082, lon: -71.106865 },
  stPaul: { id: "place-stpul", name: "Saint Paul Street", lines: "Green C", lat: 42.343254, lon: -71.116954 },
  wtc: { id: "place-wtcst", name: "World Trade Center", lines: "Silver Line", lat: 42.34863, lon: -71.04246 },
  slWay: { id: "place-conrd", name: "Silver Line Way", lines: "Silver Line", lat: 42.347154, lon: -71.038385 },
  courthouse: { id: "place-crtst", name: "Courthouse", lines: "Silver Line", lat: 42.35245, lon: -71.04685 },
  southStation: { id: "place-sstat", name: "South Station", lines: "Red, Silver Line, Commuter Rail", lat: 42.352271, lon: -71.055242 },
  symphony: { id: "place-symcl", name: "Symphony", lines: "Green E", lat: 42.342687, lon: -71.085056 },
  massAve: { id: "place-masta", name: "Massachusetts Avenue", lines: "Orange", lat: 42.341512, lon: -71.083423 },
  northeastern: { id: "place-nuniv", name: "Northeastern University", lines: "Green E", lat: 42.340401, lon: -71.088806 },
  ruggles: { id: "place-rugg", name: "Ruggles", lines: "Orange, Commuter Rail", lat: 42.336377, lon: -71.088961 },
  bostonLanding: { id: "place-WML-0035", name: "Boston Landing", lines: "Commuter Rail", lat: 42.357293, lon: -71.139883 },
  packards: { id: "place-brico", name: "Packard's Corner", lines: "Green B", lat: 42.351967, lon: -71.125031 },
} satisfies Record<string, Station>;

const GARDEN = { main: S.north, alternatives: [S.haymarket, S.bowdoin, S.sciencePark] };
const FENWAY = { main: S.kenmore, alternatives: [S.lansdowne, S.fenway, S.hynes, S.mfa] };
const COMM_AVE = { main: S.amory, alternatives: [S.babcock, S.buCentral, S.stPaul] };
const SEAPORT = { main: S.wtc, alternatives: [S.slWay, S.courthouse, S.southStation] };
const SYMPHONY = { main: S.symphony, alternatives: [S.massAve, S.northeastern, S.hynes] };

/** Venues big enough to jam their station when a show lets out. */
export const venues: Venue[] = [
  { name: "TD Garden", match: /\btd garden\b/i, lat: 42.3662, lon: -71.0621, crushMin: 35, ...GARDEN },
  { name: "Big Night Live", match: /big night live/i, lat: 42.3657, lon: -71.0617, crushMin: 15, ...GARDEN },
  { name: "Fenway Park", match: /fenway park/i, lat: 42.3467, lon: -71.0972, crushMin: 45, ...FENWAY },
  { name: "MGM Music Hall", match: /mgm music hall/i, lat: 42.3462, lon: -71.0961, crushMin: 25, ...FENWAY },
  { name: "House of Blues", match: /house of blues/i, lat: 42.3474, lon: -71.0951, crushMin: 20, ...FENWAY },
  { name: "Agganis Arena", match: /agganis/i, lat: 42.3518, lon: -71.1166, crushMin: 25, ...COMM_AVE },
  { name: "Paradise Rock Club", match: /paradise rock/i, lat: 42.3517, lon: -71.1186, crushMin: 10, ...COMM_AVE },
  { name: "Leader Bank Pavilion", match: /leader bank pavilion/i, lat: 42.348, lon: -71.0353, crushMin: 30, ...SEAPORT },
  { name: "Symphony Hall", match: /symphony hall/i, lat: 42.3426, lon: -71.0857, crushMin: 15, ...SYMPHONY },
  { name: "Matthews Arena", match: /matthews arena/i, lat: 42.341, lon: -71.0848, crushMin: 20, ...SYMPHONY },
  {
    name: "Roadrunner",
    match: /roadrunner/i,
    lat: 42.3555,
    lon: -71.1405,
    crushMin: 25,
    main: S.bostonLanding,
    alternatives: [S.packards, S.babcock],
  },
];

