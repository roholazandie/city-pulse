import "server-only";
import type { Station, Venue } from "@/server/transit/types";

/**
 * New York's big venues and the subway stations around them, for "Getting out" advice.
 * Station ids are GTFS stop ids from data.ny.gov (dataset 39hk-dx4f); a station served by
 * several lines under different ids lists them all ("A28,128" is 34 St-Penn Station).
 */
const S = {
  penn: { id: "A28,128", name: "34 St-Penn Station", lines: "1 2 3 A C E", lat: 40.7514, lon: -73.9922 },
  heraldSq: { id: "D17,R17", name: "34 St-Herald Sq", lines: "B D F M N Q R W", lat: 40.7497, lon: -73.9879 },
  st28: { id: "129", name: "28 St", lines: "1", lat: 40.747215, lon: -73.993365 },
  st23CE: { id: "A30", name: "23 St", lines: "C E", lat: 40.745906, lon: -73.998041 },
  timesSq: { id: "127,R16,725,902", name: "Times Sq-42 St", lines: "1 2 3 7 N Q R W S", lat: 40.7553, lon: -73.9873 },
  hudsonYards: { id: "726", name: "34 St-Hudson Yards", lines: "7", lat: 40.755882, lon: -74.00191 },
  barclays: { id: "235,D24,R31", name: "Atlantic Av-Barclays Ctr", lines: "2 3 4 5 B D N Q R", lat: 40.6844, lon: -73.9777 },
  bergen: { id: "236", name: "Bergen St", lines: "2 3", lat: 40.680829, lon: -73.975098 },
  fultonG: { id: "G36", name: "Fulton St", lines: "G", lat: 40.687119, lon: -73.975375 },
  lafayette: { id: "A43", name: "Lafayette Av", lines: "C", lat: 40.686113, lon: -73.973946 },
  sevenAvBQ: { id: "D25", name: "7 Av", lines: "B Q", lat: 40.67705, lon: -73.972367 },
  yankee: { id: "414,D11", name: "161 St-Yankee Stadium", lines: "4 B D", lat: 40.82795, lon: -73.92574 },
  st167_4: { id: "413", name: "167 St", lines: "4", lat: 40.835537, lon: -73.9214 },
  st167BD: { id: "D10", name: "167 St", lines: "B D", lat: 40.833771, lon: -73.91844 },
  st149: { id: "222,415", name: "149 St-Grand Concourse", lines: "2 4 5", lat: 40.8184, lon: -73.927 },
  mets: { id: "702", name: "Mets-Willets Point", lines: "7", lat: 40.754622, lon: -73.845625 },
  st111: { id: "705", name: "111 St", lines: "7", lat: 40.75173, lon: -73.855334 },
  rock: { id: "D15", name: "47-50 Sts-Rockefeller Ctr", lines: "B D F M", lat: 40.758663, lon: -73.981329 },
  st49: { id: "R15", name: "49 St", lines: "N R W", lat: 40.759901, lon: -73.984139 },
  st50_1: { id: "126", name: "50 St", lines: "1", lat: 40.761728, lon: -73.983849 },
  st50CE: { id: "A25", name: "50 St", lines: "C E", lat: 40.762456, lon: -73.985984 },
  sevenAv: { id: "D14", name: "7 Av", lines: "B D E", lat: 40.762862, lon: -73.981637 },
  st72_123: { id: "123", name: "72 St", lines: "1 2 3", lat: 40.778453, lon: -73.98197 },
  st79: { id: "122", name: "79 St", lines: "1", lat: 40.783934, lon: -73.979917 },
  st72BC: { id: "A22", name: "72 St", lines: "B C", lat: 40.775594, lon: -73.97641 },
  lincoln: { id: "124", name: "66 St-Lincoln Center", lines: "1", lat: 40.77344, lon: -73.982209 },
  columbus: { id: "125,A24", name: "59 St-Columbus Circle", lines: "1 A B C D", lat: 40.768247, lon: -73.981929 },
  st57_7: { id: "R14", name: "57 St-7 Av", lines: "N Q R W", lat: 40.764664, lon: -73.980658 },
  grandL: { id: "L12", name: "Grand St", lines: "L", lat: 40.711926, lon: -73.94067 },
  grahamL: { id: "L11", name: "Graham Av", lines: "L", lat: 40.714565, lon: -73.944053 },
  lorimerL: { id: "L10", name: "Lorimer St", lines: "L", lat: 40.714063, lon: -73.950275 },
  forestHills: { id: "G08", name: "Forest Hills-71 Av", lines: "E F M R", lat: 40.721691, lon: -73.844521 },
  av75: { id: "F07", name: "75 Av", lines: "E F", lat: 40.718331, lon: -73.837324 },
  av67: { id: "G09", name: "67 Av", lines: "M R", lat: 40.726523, lon: -73.852719 },
  beverley: { id: "D29", name: "Beverley Rd", lines: "Q", lat: 40.644031, lon: -73.964492 },
  churchBQ: { id: "D28", name: "Church Av", lines: "B Q", lat: 40.650527, lon: -73.962982 },
  church25: { id: "244", name: "Church Av", lines: "2 5", lat: 40.650843, lon: -73.949575 },
  st125ABCD: { id: "A15", name: "125 St", lines: "A B C D", lat: 40.811109, lon: -73.952343 },
  st125_23: { id: "225", name: "125 St", lines: "2 3", lat: 40.807754, lon: -73.945495 },
} satisfies Record<string, Station>;

const MSG = { main: S.penn, alternatives: [S.heraldSq, S.st28, S.st23CE, S.timesSq] };
const BARCLAYS = { main: S.barclays, alternatives: [S.bergen, S.fultonG, S.lafayette, S.sevenAvBQ] };
const FLUSHING_MEADOWS = { main: S.mets, alternatives: [S.st111] };
const LINCOLN = { main: S.lincoln, alternatives: [S.st72_123, S.columbus] };

/** Venues big enough to jam their station when a show lets out. */
export const venues: Venue[] = [
  { name: "Madison Square Garden", match: /madison square garden|\bmsg\b/i, lat: 40.7505, lon: -73.9934, crushMin: 40, ...MSG },
  { name: "Hammerstein Ballroom", match: /hammerstein/i, lat: 40.7524, lon: -73.9958, crushMin: 15, ...MSG },
  { name: "Javits Center", match: /javits/i, lat: 40.7578, lon: -74.0022, crushMin: 25, main: S.hudsonYards, alternatives: [S.penn, S.timesSq] },
  { name: "Barclays Center", match: /barclays center/i, lat: 40.6826, lon: -73.9754, crushMin: 35, ...BARCLAYS },
  {
    name: "Yankee Stadium",
    match: /yankee stadium/i,
    lat: 40.8296,
    lon: -73.9262,
    crushMin: 45,
    main: S.yankee,
    alternatives: [S.st167_4, S.st167BD, S.st149],
  },
  { name: "Citi Field", match: /citi field/i, lat: 40.7571, lon: -73.8458, crushMin: 45, ...FLUSHING_MEADOWS },
  { name: "USTA Billie Jean King Tennis Center", match: /billie jean king|arthur ashe|usta\b/i, lat: 40.75, lon: -73.8458, crushMin: 35, ...FLUSHING_MEADOWS },
  {
    name: "Radio City Music Hall",
    match: /radio city/i,
    lat: 40.76,
    lon: -73.98,
    crushMin: 25,
    main: S.rock,
    alternatives: [S.st49, S.st50_1, S.sevenAv],
  },
  { name: "Carnegie Hall", match: /carnegie hall/i, lat: 40.7651, lon: -73.9799, crushMin: 10, main: S.st57_7, alternatives: [S.sevenAv, S.columbus] },
  { name: "Lincoln Center", match: /lincoln center|metropolitan opera|david geffen hall|koch theater|alice tully/i, lat: 40.7725, lon: -73.9835, crushMin: 15, ...LINCOLN },
  { name: "Beacon Theatre", match: /beacon theat(er|re)/i, lat: 40.7805, lon: -73.9812, crushMin: 15, main: S.st72_123, alternatives: [S.st79, S.st72BC] },
  { name: "Terminal 5", match: /terminal 5\b/i, lat: 40.7695, lon: -73.9925, crushMin: 15, main: S.columbus, alternatives: [S.st50CE] },
  { name: "Brooklyn Steel", match: /brooklyn steel/i, lat: 40.7194, lon: -73.9389, crushMin: 15, main: S.grandL, alternatives: [S.grahamL, S.lorimerL] },
  { name: "Forest Hills Stadium", match: /forest hills stadium/i, lat: 40.7195, lon: -73.8465, crushMin: 30, main: S.forestHills, alternatives: [S.av75, S.av67] },
  { name: "Kings Theatre", match: /kings theat(er|re)/i, lat: 40.6464, lon: -73.9575, crushMin: 15, main: S.beverley, alternatives: [S.churchBQ, S.church25] },
  { name: "Apollo Theater", match: /apollo theat(er|re)/i, lat: 40.81, lon: -73.95, crushMin: 10, main: S.st125ABCD, alternatives: [S.st125_23] },
];
