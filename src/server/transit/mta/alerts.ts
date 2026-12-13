import "server-only";
import type { Alert } from "@/server/transit/types";

/**
 * MTA service alerts, from the GTFS-realtime JSON feed (subway, bus, rail). The MTA leaves
 * GTFS "cause" empty, so the cause is read from the wording: "…due to the Rockefeller Center
 * Holiday Events" is an event; "…due to construction" isn't.
 */

const URL_ALERTS = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fall-alerts.json";

type Translated = { translation?: { text: string; language?: string }[] };
interface MtaAlert {
  active_period?: { start?: number; end?: number }[];
  informed_entity?: { stop_id?: string; route_id?: string }[];
  header_text?: Translated;
  "transit_realtime.mercury_alert"?: { alert_type?: string };
}

const english = (t?: Translated) => t?.translation?.find((x) => !x.language || x.language === "en")?.text ?? "";

const NOT_EVENTS = /construction|utility|signal|repair|maintenance|track|switch|power|water main|investigation|sick|medical|mechanical|inspection|weather|flood|snow/i;
const EVENTS: [RegExp, string][] = [
  [/parade/i, "PARADE"],
  [/rally|march|demonstration|protest/i, "DEMONSTRATION"],
  [/police|nypd/i, "POLICE_ACTIVITY"],
  [/fire\b|fdny/i, "FIRE"],
  [/event|festival|fair|marathon|race|concert|game|celebration|lighting|fireworks|block party|ceremony|holiday|street closure/i, "SPECIAL_EVENT"],
];

/** The cause behind "…due to X": an event kind, TRAFFIC, or OTHER_CAUSE. */
export function classify(header: string): { cause: string; label: string | null } {
  const label = header.match(/due to (?:the |an? )?([^.\n]+)/i)?.[1]?.trim() ?? null;
  if (/traffic/i.test(label ?? "")) return { cause: "TRAFFIC", label };
  if (!label || NOT_EVENTS.test(label)) return { cause: "OTHER_CAUSE", label };
  return { cause: EVENTS.find(([re]) => re.test(label))?.[1] ?? "OTHER_CAUSE", label };
}

/** Alerts in effect now. Subway stops lose their direction suffix ("117N" → "117"). */
export function parseAlerts(json: { entity?: { id: string; alert?: MtaAlert }[] }, now = Date.now()): Alert[] {
  const out: Alert[] = [];
  for (const e of json.entity ?? []) {
    const a = e.alert;
    if (!a) continue;
    const seconds = now / 1000;
    const period = (a.active_period ?? []).find((p) => (p.start ?? 0) <= seconds && (!p.end || p.end > seconds));
    if (a.active_period?.length && !period) continue;
    const header = english(a.header_text).replace(/\s+/g, " ").trim();
    if (!header) continue;
    const { cause, label } = classify(header);
    const type = a["transit_realtime.mercury_alert"]?.alert_type ?? "UNKNOWN";
    out.push({
      id: `mta:${e.id}`,
      cause,
      effect: type,
      severity: /suspend|no trains|detour/i.test(type) ? 7 : 5,
      header,
      label,
      stops: [...new Set((a.informed_entity ?? []).flatMap((i) => (i.stop_id ? [i.stop_id.replace(/[NS]$/, "")] : [])))],
      endsAt: period?.end ? new Date(period.end * 1000).toISOString() : null,
      delayMinutes: 0,
    });
  }
  return out;
}

export async function fetchAlerts(): Promise<Alert[]> {
  const res = await fetch(URL_ALERTS, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`MTA alerts ${res.status}`);
  return parseAlerts(await res.json());
}
