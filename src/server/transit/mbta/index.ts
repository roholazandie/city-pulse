import "server-only";
import { fetchAlerts, fetchStopCoords, fetchVehicles } from "@/server/transit/mbta/api";
import { departures } from "@/server/transit/mbta/departures";
import { directions } from "@/server/transit/mbta/directions";
import type { TransitProvider } from "@/server/transit/types";

/** Boston's MBTA, through its v3 API (api-v3.mbta.com). */
export const mbta: TransitProvider = { fetchVehicles, fetchAlerts, fetchStopCoords, directions, departures };
