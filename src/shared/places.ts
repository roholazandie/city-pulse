/** Lasting places worth knowing about, as the Places tab shows them. */

export const PLACE_KINDS = ["art", "crafts", "making", "games", "movement", "music", "social", "curious", "outdoors"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const PLACE_KIND_LABEL: Record<PlaceKind, string> = {
  art: "Art & drawing",
  crafts: "Crafts & DIY",
  making: "Making & workshops",
  games: "Games & puzzles",
  movement: "Climbing & movement",
  music: "Music & jams",
  social: "Clubs & meetups",
  curious: "Curious spots",
  outdoors: "Outdoors",
};

export const isPlaceKind = (v: unknown): v is PlaceKind => typeof v === "string" && (PLACE_KINDS as readonly string[]).includes(v);

/** A regular session: day 0 = Sunday, local "HH:MM" times. */
export interface Session {
  day: number;
  start: string;
  end: string | null;
}

export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  blurb: string | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  neighborhood: string | null;
  url: string | null;
  /** Instagram username, without the @. */
  instagram: string | null;
  schedule: string | null;
  sessions: Session[];
  /** The schedule was read off the place's own website (otherwise it's from a web search). */
  confirmed: boolean;
  /** Found in the last two weeks. */
  isNew: boolean;
  distanceKm?: number;
}

/** "@life.drawing", "instagram.com/life.drawing/", "https://www.instagram.com/life.drawing?hl=en" → "life.drawing". */
export function instagramHandle(value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  const fromUrl = v.match(/instagram\.com\/([A-Za-z0-9._]{1,30})(?:[/?#]|$)/i);
  const handle = fromUrl ? fromUrl[1] : v.replace(/^@/, "");
  if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) return null;
  // Instagram's own sections, not accounts.
  if (/^(p|reel|reels|explore|stories|accounts|tv|about|developer|legal)$/i.test(handle)) return null;
  return handle.toLowerCase();
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * A start missing its PM: "7:15–11:30pm" read as 07:15 to 23:30 would be a 16-hour session,
 * so the start is 19:15. Sessions ending past midnight ("9 PM–1 AM", end before start) are left alone.
 */
export function fixMeridiem(s: Session): Session {
  if (!s.end || minutes(s.start) >= 12 * 60) return s;
  if (minutes(s.end) - minutes(s.start) <= 12 * 60) return s;
  const h = Number(s.start.slice(0, 2)) + 12;
  return { ...s, start: `${String(h).padStart(2, "0")}${s.start.slice(2)}` };
}

// Longer than this, it's opening hours ("10 AM–8 PM"), not a session you'd go to.
const MAX_SESSION_MIN = 6 * 60;
const isOpeningHours = (s: Session) => !!s.end && minutes(s.end) > minutes(s.start) && minutes(s.end) - minutes(s.start) > MAX_SESSION_MIN;

/**
 * Each session once (the model sometimes lists one twice), in week order, with missing PMs
 * fixed and opening hours left out.
 */
export function uniqueSessions(sessions: Session[]): Session[] {
  const seen = new Map<string, Session>();
  for (const s of sessions.map(fixMeridiem).filter((s) => !isOpeningHours(s)))
    if (!seen.has(`${s.day}|${s.start}`)) seen.set(`${s.day}|${s.start}`, s);
  return [...seen.values()].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
}

/** Why a place isn't in the catalog. */
export type LeftOutReason = "closed" | "not-a-place" | "ordinary";

export const LEFT_OUT_LABEL: Record<LeftOutReason, string> = {
  closed: "Closed or online only",
  "not-a-place": "Not somewhere to go",
  ordinary: "Well known or ordinary",
};

export interface LeftOutPlace {
  id: string;
  name: string;
  kind: PlaceKind;
  reason: LeftOutReason;
  blurb: string | null;
  neighborhood: string | null;
  url: string | null;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "Mon", "monday", "Mondays" → 1; null when it isn't a weekday. */
export function dayIndex(day: string): number | null {
  const i = DAYS.indexOf(day.trim().toLowerCase().slice(0, 3));
  return i < 0 ? null : i;
}

/** "6:30 PM", "18:30", "7pm" → "18:30"; null when it isn't a time. */
export function clockTime(value: string | null | undefined): string | null {
  const m = value?.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** "18:30" → "6:30 PM". */
export function sessionTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
