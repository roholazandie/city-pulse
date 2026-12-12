import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";
import type { Db } from "./db";

export interface PushPayload {
  title: string;
  body: string;
  /** Page to open when the notification is tapped. */
  url: string;
  /** Notifications with the same tag replace each other instead of stacking. */
  tag: string;
}

export interface Subscriber {
  endpoint: string;
  subscription: PushSubscription;
  lat: number | null;
  lon: number | null;
  digest: boolean;
  surges: boolean;
}

/** A device id: the random UUID each browser keeps to link its saved events and subscriptions. */
export const DEVICE = /^[0-9a-f-]{36}$/;

let configured = false;

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

function configure(): boolean {
  if (configured) return true;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  setVapidDetails(process.env.VAPID_SUBJECT ?? "https://boston-pulse.vercel.app", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return (configured = true);
}

export async function subscribers(db: Db): Promise<Subscriber[]> {
  return db.query<Subscriber>("select endpoint, subscription, lat, lon, digest, surges from push_subscriptions");
}

/** Sends one notification; drops the subscription if the push service says it's gone. */
export async function send(db: Db, sub: Subscriber, payload: PushPayload): Promise<boolean> {
  if (!configure()) throw new Error("VAPID keys are not configured");
  try {
    await sendNotification(sub.subscription, JSON.stringify(payload), { TTL: 3600, urgency: "normal" });
    return true;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      await db.query("delete from push_subscriptions where endpoint = $1", [sub.endpoint]);
      return false;
    }
    throw err;
  }
}

/** True the first time a key is claimed; later calls return false, so each alert goes out once. */
export async function claim(db: Db, key: string): Promise<boolean> {
  const rows = await db.query("insert into push_log (key, sent_at) values ($1, now()) on conflict do nothing returning key", [
    key,
  ]);
  return rows.length > 0;
}
