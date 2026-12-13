import "server-only";
import { env } from "@/server/env";
import type { Vehicle } from "@/server/transit/types";

/**
 * NYC bus positions and crowding from MTA Bus Time (SIRI vehicle monitoring). Needs a free
 * key (MTA_BUSTIME_KEY); without one there are no vehicles, and surges come from bikes alone.
 * Subway trains have no positions or crowding in the public feeds.
 */

const URL_VM = "https://bustime.mta.info/api/siri/vehicle-monitoring.json";
const OCCUPANCY_LOAD: Record<string, number> = { seatsAvailable: 0, standingAvailable: 1, full: 2 };

interface Journey {
  LineRef?: string;
  VehicleLocation?: { Latitude?: number; Longitude?: number };
  Occupancy?: string;
  MonitoredCall?: { Extensions?: { Capacities?: { EstimatedPassengerCount?: number; EstimatedPassengerCapacity?: number } } };
}

/** Load from the passenger count when the bus reports one (0–2 like other cities), else from its occupancy word. */
export function busLoad(j: Journey): number {
  const cap = j.MonitoredCall?.Extensions?.Capacities;
  if (cap?.EstimatedPassengerCount != null && cap.EstimatedPassengerCapacity) {
    return Math.min(2, Math.max(0, (cap.EstimatedPassengerCount / cap.EstimatedPassengerCapacity - 0.5) * 4));
  }
  return OCCUPANCY_LOAD[j.Occupancy ?? ""] ?? 0;
}

export function parseVehicles(json: unknown): Vehicle[] {
  const deliveries =
    (json as { Siri?: { ServiceDelivery?: { VehicleMonitoringDelivery?: { VehicleActivity?: { MonitoredVehicleJourney?: Journey }[] }[] } } })
      .Siri?.ServiceDelivery?.VehicleMonitoringDelivery ?? [];
  const out: Vehicle[] = [];
  for (const d of deliveries) {
    for (const a of d.VehicleActivity ?? []) {
      const j = a.MonitoredVehicleJourney;
      const lat = j?.VehicleLocation?.Latitude;
      const lon = j?.VehicleLocation?.Longitude;
      if (!j || lat == null || lon == null) continue;
      out.push({ route: (j.LineRef ?? "?").replace(/^MTA [A-Z]+_/, ""), lat, lon, load: busLoad(j) });
    }
  }
  return out;
}

export async function fetchVehicles(): Promise<Vehicle[]> {
  const key = env.mtaBusTimeKey();
  if (!key) return [];
  const params = new URLSearchParams({ key, VehicleMonitoringDetailLevel: "normal" });
  const res = await fetch(`${URL_VM}?${params}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`MTA Bus Time ${res.status}`);
  return parseVehicles(await res.json());
}
