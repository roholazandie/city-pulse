import "server-only";
import { fetchAlerts } from "@/server/transit/mta/alerts";
import { fetchVehicles } from "@/server/transit/mta/buses";
import { liveTrips, routeStyle, stationOf, subwayStations } from "@/server/transit/mta/subway";
import { departuresFrom, rideOptions, type Network } from "@/server/transit/plan";
import type { Point, TransitProvider } from "@/server/transit/types";
import { walkMinutes } from "@/shared/geo";

// The live feeds only list trains about an hour out; further ahead there's nothing to show yet.
const network = async (): Promise<Network> => ({ stations: await subwayStations(), stationOf, style: routeStyle });

const LIVE_HORIZON_MS = 75 * 60_000;

/** New York's MTA: live subway feeds (no key), service alerts, and optionally Bus Time. */
export const mta: TransitProvider = {
  fetchVehicles,
  fetchAlerts,
  async fetchStopCoords(ids) {
    const stations = await subwayStations();
    const out = new Map<string, Point>();
    for (const id of ids) {
      const s = stations.get(stationOf(id));
      if (s) out.set(id, { lat: s.lat, lon: s.lon });
    }
    return out;
  },
  async directions(from, to) {
    const walkMin = walkMinutes(from, to);
    const [trips, net] = await Promise.all([liveTrips(), network()]);
    return { walkMin, options: rideOptions(trips, net, from, to, Date.now(), walkMin) };
  },
  async departures(wanted, from, until) {
    if (from.getTime() > Date.now() + LIVE_HORIZON_MS) return null;
    const [trips, net] = await Promise.all([liveTrips(), network()]);
    return departuresFrom(trips, net, wanted, from.getTime(), until.getTime());
  },
};
