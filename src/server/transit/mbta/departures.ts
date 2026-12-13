import "server-only";
import { mbtaGet } from "@/server/transit/mbta/api";
import { routeName, type Doc, type Resource } from "@/server/transit/mbta/directions";
import type { RouteDepartures, Station } from "@/server/transit/types";
import { localDate } from "@/shared/geo";
import { tz } from "@/shared/time";

/** The MBTA's service day runs past midnight: 12:30 AM is "24:30" on the previous date. */
export function serviceTime(at: Date): { date: string; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz(), hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  let hour = Number(parts.find((p) => p.type === "hour")!.value);
  const minute = parts.find((p) => p.type === "minute")!.value;
  let date = localDate(at);
  if (hour < 3) {
    hour += 24;
    date = localDate(new Date(at.getTime() - 3 * 3600_000));
  }
  return { date, hhmm: `${String(hour).padStart(2, "0")}:${minute}` };
}

/** Groups scheduled departures by parent station, then by route and direction, earliest first. */
export function groupDepartures(doc: Doc, perRoute = 3): Map<string, RouteDepartures[]> {
  const included = new Map((doc.included ?? []).map((r) => [`${r.type}:${r.id}`, r]));
  const parentOf = (stopId: string) => included.get(`stop:${stopId}`)?.relationships?.parent_station?.data?.id ?? stopId;
  const byStation = new Map<string, Map<string, RouteDepartures>>();
  const rows = [...doc.data].sort((a, b) =>
    String(a.attributes.departure_time ?? "").localeCompare(String(b.attributes.departure_time ?? "")),
  );
  for (const s of rows) {
    const time = s.attributes.departure_time as string | null;
    const stopId = s.relationships?.stop?.data?.id;
    const routeId = s.relationships?.route?.data?.id;
    if (!time || !stopId || !routeId) continue;
    const trip = included.get(`trip:${s.relationships?.trip?.data?.id}`);
    const route = included.get(`route:${routeId}`) as Resource | undefined;
    const headsign = (trip?.attributes as { headsign?: string } | undefined)?.headsign ?? "";
    const station = parentOf(stopId);
    const routes = byStation.get(station) ?? new Map<string, RouteDepartures>();
    byStation.set(station, routes);
    const key = `${routeId}|${headsign}`;
    const entry = routes.get(key) ?? {
      name: routeName(route, routeId),
      color: (route?.attributes as { color?: string } | undefined)?.color ?? "7C878E",
      headsign,
      times: [],
    };
    routes.set(key, entry);
    if (entry.times.length < perRoute) entry.times.push(new Date(time).toISOString());
  }
  return new Map([...byStation].map(([id, routes]) => [id, [...routes.values()]]));
}

/** Scheduled departures from each station between two times, in one request. */
export async function departures(stations: Station[], from: Date, until: Date): Promise<Map<string, RouteDepartures[]>> {
  const a = serviceTime(from);
  let b = serviceTime(until);
  // A window that crosses 3 AM would span two service days; stop it at the first one's end.
  if (b.date !== a.date) b = { date: a.date, hhmm: "27:00" };
  const doc = (await mbtaGet(
    `/schedules?filter[stop]=${stations.map((s) => s.id).join(",")}&filter[date]=${a.date}` +
      `&filter[min_time]=${a.hhmm}&filter[max_time]=${b.hhmm}&include=route,trip,stop` +
      `&fields[schedule]=departure_time&fields[trip]=headsign&fields[route]=type,short_name,long_name,color&fields[stop]=name`,
  )) as Doc;
  return groupDepartures(doc);
}
