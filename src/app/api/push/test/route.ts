import { city } from "@/cities";
import { getDb } from "@/server/db/client";
import { badRequest, readJson, serverError } from "@/server/http";
import { send, type Subscriber } from "@/server/notify/push";

/** Sends a test notification to one existing subscription. */
export async function POST(request: Request) {
  const { endpoint } = await readJson<{ endpoint: string }>(request);
  if (typeof endpoint !== "string") return badRequest("endpoint required");
  try {
    const db = await getDb();
    const [sub] = await db.query<Subscriber>(
      "select endpoint, subscription, lat, lon, digest, surges from push_subscriptions where endpoint = $1",
      [endpoint],
    );
    if (!sub) return Response.json({ error: "This device isn't subscribed." }, { status: 404 });
    await send(db, sub, {
      title: `${city.name} Pulse alerts are on`,
      body: "You'll get today's top picks each morning and a heads-up when it gets unusually busy nearby.",
      url: "/",
      tag: "test",
    });
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("push-test", err, "Couldn't send the test notification.");
  }
}
