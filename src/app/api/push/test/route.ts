import { APP, cityPath, currentCity } from "@/cities";
import { getDb } from "@/server/db/client";
import { badRequest, forCity, readJson, serverError } from "@/server/http";
import { send, type Subscriber } from "@/server/notify/push";

/** Sends a test notification to one existing subscription. */
async function handlePost(request: Request) {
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
      title: `${APP.name} alerts are on for ${currentCity().name}`,
      body: "You'll get today's top picks each morning and a heads-up when it gets unusually busy nearby.",
      url: cityPath(),
      tag: "test",
    });
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("push-test", err, "Couldn't send the test notification.");
  }
}

export const POST = forCity(handlePost);
