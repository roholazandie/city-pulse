import "server-only";
import { createHash } from "node:crypto";
import type { Db } from "@/server/db/client";
import { eventsOn } from "@/server/events/store";
import { sendOnce, subscribers, type Subscriber } from "@/server/notify/push";
import type { Pulse, Surge } from "@/server/pulse/surge";
import { distanceKm, localDate } from "@/shared/geo";
import { bostonHour, bostonTime } from "@/shared/time";

const SURGE_MIN_SCORE = 3;
const SURGE_RADIUS_KM = 5;
const MAX_SURGE_ALERTS_PER_RUN = 2;
// No surge alerts overnight (Boston time).
const QUIET_BEFORE_HOUR = 8;
const QUIET_AFTER_HOUR = 22;
// Collections run every ~10 minutes (sometimes later), so look a bit past an hour ahead.
const REMINDER_LEAD = "75 minutes";

const KIND_TITLE: Record<Surge["kind"], string> = {
  arrivals: "People arriving",
  crowding: "Packed transit",
  event: "Something's happening",
  exodus: "Emptying out",
  busy: "Busy",
};

/** A short, stable id for a subscription, used in send-once keys. */
const subKey = (s: Subscriber) => createHash("sha1").update(s.endpoint).digest("hex").slice(0, 12);

export const isQuietHour = (at: Date) => {
  const hour = bostonHour(at);
  return hour < QUIET_BEFORE_HOUR || hour >= QUIET_AFTER_HOUR;
};

/** Surges worth interrupting someone for: confirmed events, or strong surges with a baseline. */
export const isPushWorthy = (s: Surge) =>
  s.kind !== "exodus" && (s.confidence === "alert" || (s.confidence === "baseline" && s.score >= SURGE_MIN_SCORE));

/**
 * Alerts each subscriber about strong surges near their last known location, at most once
 * per place per day. Cold-start "learning" hotspots are too noisy to push.
 */
export async function notifySurges(db: Db, pulse: Pulse, now = new Date()): Promise<number> {
  if (isQuietHour(now)) return 0;
  const strong = pulse.surges.filter(isPushWorthy);
  if (!strong.length) return 0;

  const today = localDate(now);
  let sent = 0;
  for (const sub of (await subscribers(db)).filter((s) => s.surges)) {
    const here = sub.lat != null && sub.lon != null ? { lat: sub.lat, lon: sub.lon } : null;
    const nearby = strong.filter((s) => !here || distanceKm(here, s) <= SURGE_RADIUS_KM).sort((a, b) => b.score - a.score);
    let forSub = 0;
    for (const s of nearby) {
      if (forSub >= MAX_SURGE_ALERTS_PER_RUN) break;
      const extra = s.events[0] ? ` · ${s.events[0].name}` : s.alerts[0]?.label ? ` · ${s.alerts[0].label}` : "";
      const ok = await sendOnce(db, `surge:${s.id}:${today}:${subKey(sub)}`, sub, {
        title: `${KIND_TITLE[s.kind]}: ${s.place}`,
        body: `${s.reasons[0]}${extra}`,
        url: "/",
        tag: `surge:${s.id}`,
      });
      if (ok) {
        forSub++;
        sent++;
      }
    }
  }
  return sent;
}

/** Morning digest of today's top picks, once per subscriber per day. */
export async function notifyDigest(db: Db, now = new Date()): Promise<number> {
  const today = localDate(now);
  const picks = (await eventsOn(db, today, now)).filter((e) => e.pickRank != null).slice(0, 3);
  if (!picks.length) return 0;

  const body = picks.map((e) => `${e.name}${e.allDay ? "" : ` (${bostonTime(e.start)})`}`).join(" · ");
  let sent = 0;
  for (const sub of (await subscribers(db)).filter((s) => s.digest)) {
    const ok = await sendOnce(db, `digest:${today}:${subKey(sub)}`, sub, {
      title: "Today in Boston",
      body,
      url: "/#events",
      tag: "digest",
    });
    if (ok) sent++;
  }
  return sent;
}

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
    const ok = await sendOnce(db, `remind:${r.event_id}:${subKey(r)}`, r, {
      title: `Starts at ${bostonTime(r.start_at)}`,
      body: r.venue ? `${r.title} · ${r.venue}` : r.title,
      url: "/#events",
      tag: `remind:${r.event_id}`,
    });
    if (ok) sent++;
  }
  return sent;
}
