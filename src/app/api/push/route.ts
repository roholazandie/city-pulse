import { getDb } from "@/server/db/client";
import { badRequest, isDevice, readJson, serverError } from "@/server/http";
import { isPushEndpoint, vapidPublicKey } from "@/server/notify/push";

/** The public VAPID key the browser needs to subscribe. */
export async function GET() {
  const key = vapidPublicKey();
  if (!key) return Response.json({ error: "Notifications aren't set up on this server." }, { status: 503 });
  return Response.json({ publicKey: key });
}

interface Body {
  subscription: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  lat: number | null;
  lon: number | null;
  device: string;
  digest: boolean;
  surges: boolean;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown) => (typeof v === "boolean" ? v : null);

/** Saves a subscription, or updates its location and preferences. */
export async function POST(request: Request) {
  const b = await readJson<Body>(request);
  const sub = b.subscription;
  const { p256dh, auth } = sub?.keys ?? {};
  if (!isPushEndpoint(sub?.endpoint) || typeof p256dh !== "string" || typeof auth !== "string") {
    return badRequest("invalid push subscription");
  }
  try {
    const [row] = await (
      await getDb()
    ).query<{ digest: boolean; surges: boolean }>(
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
        sub!.endpoint,
        JSON.stringify({ endpoint: sub!.endpoint, keys: { p256dh, auth } }),
        num(b.lat),
        num(b.lon),
        bool(b.digest),
        bool(b.surges),
        isDevice(b.device) ? b.device : null,
      ],
    );
    return Response.json(row);
  } catch (err) {
    return serverError("push", err);
  }
}

export async function DELETE(request: Request) {
  const { endpoint } = await readJson<{ endpoint: string }>(request);
  if (typeof endpoint !== "string") return badRequest("endpoint required");
  try {
    await (await getDb()).query("delete from push_subscriptions where endpoint = $1", [endpoint]);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("push", err);
  }
}
