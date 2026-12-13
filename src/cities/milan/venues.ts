import "server-only";
import type { Station, Venue } from "@/server/transit/types";

/**
 * Milan's big venues and the metro stations around them, for "Getting out" advice. Station
 * ids are the timetable's (src/cities/milan/metro.json, built by scripts/milan-metro.ts).
 */
const S = {
  sanSiroStadio: { id: "san-siro-stadio", name: "San Siro Stadio", lines: "M5", lat: 45.476259, lon: 9.118315 },
  sanSiroIppodromo: { id: "san-siro-ippodromo", name: "San Siro Ippodromo", lines: "M5", lat: 45.476209, lon: 9.129012 },
  segesta: { id: "segesta", name: "Segesta", lines: "M5", lat: 45.476359, lon: 9.137894 },
  lottoM5: { id: "lotto", name: "Lotto", lines: "M5", lat: 45.479782, lon: 9.143669 },
  lottoM1: { id: "lotto-fieramilanocity", name: "Lotto Fieramilanocity", lines: "M1", lat: 45.479145, lon: 9.143749 },
  forum: { id: "assago-milanofiori-forum", name: "Assago Milanofiori Forum", lines: "M2", lat: 45.401749, lon: 9.145539 },
  milanofioriNord: { id: "assago-milanofiori-nord", name: "Assago Milanofiori Nord", lines: "M2", lat: 45.409455, lon: 9.150046 },
  duomo: { id: "duomo", name: "Duomo", lines: "M1, M3", lat: 45.464263, lon: 9.189104 },
  cordusio: { id: "cordusio", name: "Cordusio", lines: "M1", lat: 45.465532, lon: 9.186235 },
  montenapoleone: { id: "montenapoleone", name: "Montenapoleone", lines: "M3", lat: 45.470006, lon: 9.192848 },
  rhoFiera: { id: "rho-fieramilano", name: "Rho Fieramilano", lines: "M1", lat: 45.51984, lon: 9.087107 },
  pero: { id: "pero", name: "Pero", lines: "M1", lat: 45.5088, lon: 9.085807 },
  bicocca: { id: "bicocca", name: "Bicocca", lines: "M5", lat: 45.514734, lon: 9.20537 },
  caGranda: { id: "ca-granda", name: "Ca Granda", lines: "M5", lat: 45.507243, lon: 9.20111 },
  ponale: { id: "ponale", name: "Ponale", lines: "M5", lat: 45.521995, lon: 9.209474 },
  portello: { id: "portello", name: "Portello", lines: "M5", lat: 45.4808, lon: 9.151499 },
  treTorri: { id: "tre-torri", name: "Tre Torri", lines: "M5", lat: 45.47814, lon: 9.156675 },
} satisfies Record<string, Station>;

/** Venues big enough to jam their station when a show lets out. */
export const venues: Venue[] = [
  {
    name: "San Siro Stadium",
    match: /stadio san siro|san siro stadium|stadio (giuseppe )?meazza|\bsan siro\b(?!.*ippodromo)/i,
    lat: 45.4781,
    lon: 9.124,
    crushMin: 60,
    main: S.sanSiroStadio,
    alternatives: [S.sanSiroIppodromo, S.segesta, S.lottoM1],
  },
  {
    name: "Ippodromo SNAI San Siro",
    match: /ippodromo (snai )?san siro/i,
    lat: 45.4788,
    lon: 9.1295,
    crushMin: 40,
    main: S.sanSiroIppodromo,
    alternatives: [S.segesta, S.lottoM1, S.sanSiroStadio],
  },
  {
    name: "Unipol Forum",
    match: /unipol forum|mediolanum forum|forum di assago|assago forum/i,
    lat: 45.4033,
    lon: 9.1433,
    crushMin: 35,
    main: S.forum,
    alternatives: [S.milanofioriNord],
  },
  {
    name: "Teatro alla Scala",
    match: /teatro alla scala|\bla scala\b/i,
    lat: 45.4674,
    lon: 9.1895,
    crushMin: 10,
    main: S.duomo,
    alternatives: [S.cordusio, S.montenapoleone],
  },
  {
    name: "Fiera Milano (Rho)",
    match: /fiera ?milano.*rho|rho ?fiera|fieramilano rho/i,
    lat: 45.5197,
    lon: 9.0835,
    crushMin: 30,
    main: S.rhoFiera,
    alternatives: [S.pero],
  },
  {
    name: "Allianz MiCo",
    match: /allianz mico|\bmico\b|fiera ?milano ?city/i,
    lat: 45.4797,
    lon: 9.1528,
    crushMin: 20,
    main: S.portello,
    alternatives: [S.lottoM5, S.treTorri],
  },
  {
    name: "Teatro degli Arcimboldi",
    match: /arcimboldi/i,
    lat: 45.5122,
    lon: 9.2114,
    crushMin: 15,
    main: S.bicocca,
    alternatives: [S.ponale, S.caGranda],
  },
];
