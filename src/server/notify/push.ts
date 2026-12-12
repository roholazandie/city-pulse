import "server-only";
import { createHash } from "node:crypto";
import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";
import { env } from "@/server/env";
import type { Db } from "@/server/db/client";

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

let configured = false;

export function vapidPublicKey(): string | null {
  return env.vapidPublicKey() ?? null;
}

// Real browser push services. Anything else is refused, so the server can't be pointed at
// arbitrary URLs (server-side request forgery through /api/push/test).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^(.+\.)?push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^(.+\.)?notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string") return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

function configure(): boolean {
  if (configured) return true;
  const publicKey = env.vapidPublicKey();
  const privateKey = env.vapidPrivateKey();
  if (!publicKey || !privateKey) return false;
  setVapidDetails(env.vapidSubject(), publicKey, privateKey);
  return (configured = true);
}

export async function subscribers(db: Db): Promise<Subscriber[]> {
  return db.query<Subscriber>("select endpoint, subscription, lat, lon, digest, surges from push_subscriptions");
}

/** A short, stable id for a subscription, used in send-once keys. */
export const subscriptionKey = (endpoint: string) => createHash("sha1").update(endpoint).digest("hex").slice(0, 12);

/** Sends one notification; drops the subscription if the push service says it's gone. */
export async function send(db: Db, sub: Subscriber, payload: PushPayload): Promise<boolean> {
  if (!configure()) throw new Error("VAPID keys are not configured");
  if (!isPushEndpoint(sub.endpoint)) throw new Error("not a browser push endpoint");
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

/**
 * Sends a notification at most once per `key`: the key is claimed first (so concurrent runs
 * don't both send) and released again if the send fails, so the next run retries it.
 */
export async function sendOnce(db: Db, key: string, sub: Subscriber, payload: PushPayload): Promise<boolean> {
  if (!(await claim(db, key))) return false;
  const ok = await send(db, sub, payload).catch((err) => {
    console.error("[push]", err);
    return false;
  });
  if (!ok) await db.query("delete from push_log where key = $1", [key]);
  return ok;
}

/** True the first time a key is claimed; later calls return false, so each alert goes out once. */
export async function claim(db: Db, key: string): Promise<boolean> {
  const rows = await db.query("insert into push_log (key, sent_at) values ($1, now()) on conflict do nothing returning key", [
    key,
  ]);
  return rows.length > 0;
}
