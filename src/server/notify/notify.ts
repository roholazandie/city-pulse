import "server-only";
import { cityPath, currentCity } from "@/cities";
import type { Db } from "@/server/db/client";
import { eventsOn } from "@/server/events/store";
import { sendOnce, subscribers, subscriptionKey, type Subscriber } from "@/server/notify/push";
import type { Pulse, Surge } from "@/server/pulse/surge";
import { distanceKm, localDate } from "@/shared/geo";
import { cityHour, cityTime } from "@/shared/time";

const SURGE_MIN_SCORE = 3;
const SURGE_RADIUS_KM = 5;
const MAX_SURGE_ALERTS_PER_RUN = 2;
// No surge alerts overnight (local time).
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

const subKey = (s: Subscriber) => subscriptionKey(s.endpoint);

export const isQuietHour = (at: Date) => {
  const hour = cityHour(at);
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
      const extra = s.events[0]
        ? ` · ${s.events[0].name}`
        : s.alerts[0]?.label
          ? ` · ${s.alerts[0].label}`
          : s.unlisted?.cause
            ? ` · Not on any calendar: ${s.unlisted.cause}`
            : "";
      // Keyed by the place, not the surge's id: the same place can come back under another
      // cell, or as an alert instead of a cell, and shouldn't alert again the same day.
      const place = s.place.toLowerCase();
      const ok = await sendOnce(db, `surge:${place}:${today}:${subKey(sub)}`, sub, {
        title: `${KIND_TITLE[s.kind]}: ${s.place}`,
        body: `${s.reasons[0]}${extra}`,
        url: cityPath(),
        tag: `surge:${place}`,
      });
      if (ok) {
        forSub++;
        sent++;
      }
    }
  }
  return sent;
}

// The "heading out?" tip goes out this long before a starred show is expected to end.
const EXIT_LEAD_MIN = 20;

/**
 * For starred games and shows at big venues: shortly before the crowd lets out, the quieter
 * way home. Once per event per device.
 */
export async function notifyExits(db: Db, pulse: Pulse, now = new Date()): Promise<number> {
  const due = pulse.exits.filter((x) => {
    const toEnd = (Date.parse(x.endsAt) - now.getTime()) / 60_000;
    return toEnd <= EXIT_LEAD_MIN && toEnd > -10;
  });
  let sent = 0;
  for (const x of due) {
    const subs = await db.query<Subscriber>(
      `select s.endpoint, s.subscription, s.lat, s.lon, s.digest, s.surges
       from saved_events v join push_subscriptions s on s.device = v.device where v.event_id = $1`,
      [x.eventId],
    );
    const alt = x.alternatives[0];
    for (const sub of subs) {
      const ok = await sendOnce(db, `exit:${x.eventId}:${subKey(sub)}`, sub, {
        title: `Leaving ${x.venue}?`,
        body: `${x.main.name} stays packed until about ${cityTime(x.clearsAt)}. ${alt.name} (${alt.lines}) is a ${alt.walkMin} min walk.`,
        url: cityPath(),
        tag: `exit:${x.eventId}`,
      });
      if (ok) sent++;
    }
  }
  return sent;
}

/** Morning digest of today's top picks, once per subscriber per day. */
export async function notifyDigest(db: Db, now = new Date()): Promise<number> {
  const today = localDate(now);
  const picks = (await eventsOn(db, today, now)).filter((e) => e.pickRank != null).slice(0, 3);
  if (!picks.length) return 0;

  const body = picks.map((e) => `${e.name}${e.allDay ? "" : ` (${cityTime(e.start)})`}`).join(" · ");
  let sent = 0;
  for (const sub of (await subscribers(db)).filter((s) => s.digest)) {
    const ok = await sendOnce(db, `digest:${today}:${subKey(sub)}`, sub, {
      title: `Today in ${currentCity().name}`,
      body,
      url: cityPath("#events"),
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
      title: `Starts at ${cityTime(r.start_at)}`,
      body: r.venue ? `${r.title} · ${r.venue}` : r.title,
      url: cityPath("#events"),
      tag: `remind:${r.event_id}`,
    });
    if (ok) sent++;
  }
  return sent;
}
