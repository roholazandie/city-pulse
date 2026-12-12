import { getDb } from "@/lib/db";
import { send, type Subscriber } from "@/lib/push";

/** Sends a test notification to one existing subscription. */
export async function POST(request: Request) {
  const { endpoint } = (await request.json().catch(() => ({}))) as { endpoint?: string };
  const db = await getDb();
  const [sub] = await db.query<Subscriber>(
    "select endpoint, subscription, lat, lon, digest, surges from push_subscriptions where endpoint = $1",
    [endpoint],
  );
  if (!sub) return Response.json({ error: "not subscribed" }, { status: 404 });
  try {
    await send(db, sub, {
      title: "Boston Pulse alerts are on",
      body: "You'll get today's top picks each morning and a heads-up when it gets unusually busy nearby.",
      url: "/",
      tag: "test",
    });
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
