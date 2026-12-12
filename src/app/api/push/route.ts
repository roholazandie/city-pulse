import { getDb } from "@/lib/db";
import { DEVICE, vapidPublicKey } from "@/lib/push";

/** The public VAPID key the browser needs to subscribe. */
export async function GET() {
  const key = vapidPublicKey();
  if (!key) return Response.json({ error: "push is not configured" }, { status: 503 });
  return Response.json({ publicKey: key });
}

interface Body {
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  lat?: number | null;
  lon?: number | null;
  /** Random id kept in the browser, linking this subscription to the device's saved events. */
  device?: string;
  digest?: boolean;
  surges?: boolean;
}

/** Saves a subscription, or updates its location and preferences. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Body;
  const sub = body.subscription;
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys.auth) {
    return Response.json({ error: "invalid subscription" }, { status: 400 });
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const db = await getDb();
  const [row] = await db.query<{ digest: boolean; surges: boolean }>(
    `insert into push_subscriptions (endpoint, subscription, lat, lon, digest, surges, device)
     values ($1, $2::text::jsonb, $3, $4, coalesce($5, true), coalesce($6, true), $7)
     on conflict (endpoint) do update set
       subscription = $2::text::jsonb,
       lat = coalesce($3, push_subscriptions.lat),
       lon = coalesce($4, push_subscriptions.lon),
       digest = coalesce($5, push_subscriptions.digest),
       surges = coalesce($6, push_subscriptions.surges),
       device = coalesce($7, push_subscriptions.device),
       updated_at = now()
     returning digest, surges`,
    [
      sub.endpoint,
      JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }),
      num(body.lat),
      num(body.lon),
      typeof body.digest === "boolean" ? body.digest : null,
      typeof body.surges === "boolean" ? body.surges : null,
      typeof body.device === "string" && DEVICE.test(body.device) ? body.device : null,
    ],
  );
  return Response.json(row);
}

export async function DELETE(request: Request) {
  const { endpoint } = (await request.json().catch(() => ({}))) as { endpoint?: string };
  if (!endpoint) return Response.json({ error: "endpoint required" }, { status: 400 });
  const db = await getDb();
  await db.query("delete from push_subscriptions where endpoint = $1", [endpoint]);
  return Response.json({ ok: true });
}
