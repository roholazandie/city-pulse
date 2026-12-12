import { createHash } from "node:crypto";
import type { Db } from "./db";
import { eventsOn } from "./events";
import { distanceKm, localDate, TZ } from "./geo";
import { claim, send, subscribers, type Subscriber } from "./push";
import type { Pulse, Surge } from "./surge";

const SURGE_MIN_SCORE = 3;
const SURGE_RADIUS_KM = 5;
const MAX_SURGE_ALERTS_PER_RUN = 2;
// No surge alerts overnight (Boston time).
const QUIET_BEFORE_HOUR = 8;
const QUIET_AFTER_HOUR = 22;

const KIND_TITLE: Record<Surge["kind"], string> = {
  arrivals: "People arriving",
  crowding: "Packed transit",
  event: "Something's happening",
  exodus: "Emptying out",
  busy: "Busy",
};

const subKey = (s: Subscriber) => createHash("sha1").update(s.endpoint).digest("hex").slice(0, 12);

function localHour(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(date));
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

/**
 * Alerts each subscriber about strong surges near their last known location, at most once
 * per place per day. Cold-start "learning" hotspots are too noisy to push.
 */
export async function notifySurges(db: Db, pulse: Pulse): Promise<number> {
  const now = new Date();
  const hour = localHour(now);
  if (hour < QUIET_BEFORE_HOUR || hour >= QUIET_AFTER_HOUR) return 0;

  const strong = pulse.surges.filter(
    (s) => s.kind !== "exodus" && (s.confidence === "alert" || (s.confidence === "baseline" && s.score >= SURGE_MIN_SCORE)),
  );
  if (!strong.length) return 0;

  const today = localDate(now);
  let sent = 0;
  for (const sub of (await subscribers(db)).filter((s) => s.surges)) {
    const nearby = strong
      .filter((s) => sub.lat == null || sub.lon == null || distanceKm({ lat: sub.lat, lon: sub.lon }, s) <= SURGE_RADIUS_KM)
      .sort((a, b) => b.score - a.score);
    let forSub = 0;
    for (const s of nearby) {
      if (forSub >= MAX_SURGE_ALERTS_PER_RUN) break;
      if (!(await claim(db, `surge:${s.id}:${today}:${subKey(sub)}`))) continue;
      const extra = s.events[0] ? ` · ${s.events[0].name}` : s.alerts[0]?.label ? ` · ${s.alerts[0].label}` : "";
      const ok = await send(db, sub, {
        title: `${KIND_TITLE[s.kind]}: ${s.place}`,
        body: `${s.reasons[0]}${extra}`,
        url: "/",
        tag: `surge:${s.id}`,
      }).catch(() => false);
      if (ok) {
        forSub++;
        sent++;
      }
    }
  }
  return sent;
}

/** Morning digest of today's top picks, once per subscriber per day. */
export async function notifyDigest(db: Db): Promise<number> {
  const now = new Date();
  const today = localDate(now);
  const picks = (await eventsOn(db, today, now)).filter((e) => e.pickRank != null).slice(0, 3);
  if (!picks.length) return 0;

  const body = picks.map((e) => `${e.name}${e.allDay ? "" : ` (${time(e.start)})`}`).join(" · ");
  let sent = 0;
  for (const sub of (await subscribers(db)).filter((s) => s.digest)) {
    if (!(await claim(db, `digest:${today}:${subKey(sub)}`))) continue;
    const ok = await send(db, sub, { title: "Today in Boston", body, url: "/#events", tag: "digest" }).catch(() => false);
    if (ok) sent++;
  }
  return sent;
}

// Collections run every ~10 minutes (sometimes later), so look a bit past an hour ahead.
const REMINDER_LEAD = "75 minutes";

/** Reminds each device about its starred events shortly before they start, once per event. */
export async function notifyReminders(db: Db): Promise<number> {
  const rows = await db.query<Subscriber & { event_id: string; title: string; start_at: Date; venue: string | null }>(
    `select e.id as event_id, e.title, e.start_at, e.venue,
            s.endpoint, s.subscription, s.lat, s.lon, s.digest, s.surges
     from saved_events v
     join events e on e.id = v.event_id
     join push_subscriptions s on s.device = v.device
     where not e.all_day and e.start_at > now() and e.start_at <= now() + interval '${REMINDER_LEAD}'`,
  );
  let sent = 0;
  for (const r of rows) {
    if (!(await claim(db, `remind:${r.event_id}:${subKey(r)}`))) continue;
    const start = new Date(r.start_at).toISOString();
    const ok = await send(db, r, {
      title: `Starts at ${time(start)}`,
      body: r.venue ? `${r.title} · ${r.venue}` : r.title,
      url: "/#events",
      tag: `remind:${r.event_id}`,
    }).catch(() => false);
    if (ok) sent++;
  }
  return sent;
}
