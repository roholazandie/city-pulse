import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { localDate } from "@/shared/geo";
import { json, stubFetch } from "@/test/fetch";

// The event side end to end: listing sites and Claude are stubbed, everything else is real.
withTempDb();
process.env.CRON_SECRET = "test-secret";
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.EVENTS_DAYS = "2";
delete process.env.TICKETMASTER_API_KEY;

const today = localDate(new Date());
const tomorrow = localDate(new Date(Date.now() + 24 * 3600_000));
const DEVICE = "00000000-0000-4000-8000-0000000000aa";
const at = (hhmm: string) => `${tomorrow}T${hhmm}:00-05:00`;

const extracted = (title: string, start: string, venue: string, url: string | null) => ({
  title,
  start,
  end: null,
  all_day: false,
  venue,
  address: null,
  neighborhood: "Back Bay",
  url,
  price: "paid",
  category: "music",
  interest: 7,
  why: `${title} is worth it`,
});

/** A Claude response with structured output, as the SDK expects it. */
const claude = (output: unknown) =>
  json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-4-5",
    content: [{ type: "text", text: JSON.stringify(output) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50 },
  });

const ids = (user: string) => [...user.matchAll(/^([0-9a-f]{16}) \|/gm)].map((m) => m[1]);

stubFetch(
  async (url, init) => {
    if (url.hostname !== "api.anthropic.com") return undefined;
    const body = JSON.parse(String(init?.body));
    const system = JSON.stringify(body.system);
    const user = String(body.messages[0].content);
    if (system.includes("scraped event listings")) {
      // Only the pages for tomorrow list these events.
      if (!user.includes(`Requested dates: ${tomorrow}`)) return claude({ events: [] });
      if (user.includes("The Boston Calendar"))
        return claude({ events: [extracted("Jazz Night at Wally's", at("20:00"), "Wally's Cafe", "L0")] });
      if (user.includes("Eventbrite"))
        return claude({
          events: [
            extracted("Jazz Night at Wally's", at("20:00"), "Wally's Cafe", "https://www.eventbrite.com/e/jazz"),
            extracted("Candlelight Carols", at("21:30"), "Trinity Church", "https://www.eventbrite.com/e/carols"),
          ],
        });
      return claude({ events: [] });
    }
    if (system.includes("editor of a personal Boston events feed"))
      return claude({ duplicates: [], picks: ids(user).map((id) => ({ id, why: "A great pick." })) });
    if (system.includes("You know Greater Boston well")) return claude({ venues: [] });
    if (system.includes("You plan an evening out")) {
      const [a, b] = ids(user);
      return claude({
        title: "Jazz then carols",
        summary: "Two stops in Back Bay.",
        stops: [
          { id: a, note: "Start with jazz.", after: "Grab dinner nearby." },
          { id: b, note: "End with carols.", after: null },
          { id: "made-up-id", note: "Not a real event.", after: null },
        ],
      });
    }
    throw new Error(`unexpected Claude call: ${system.slice(0, 80)}`);
  },
  (url) =>
    url.hostname === "www.thebostoncalendar.com"
      ? new Response(`<ul><li><h3><a href="/events/jazz-night">Jazz Night at Wally's</a></h3>Sunday 8:00p Wally's Cafe</li></ul>`)
      : undefined,
  (url) =>
    url.hostname === "www.eventbrite.com"
      ? new Response(
          `<script type="application/ld+json">${JSON.stringify(
            [
              ...["Jazz Night at Wally's", "Candlelight Carols", "Third"].map((name) => ({ "@type": "Event", name, startDate: tomorrow })),
              // Further out than the days read: no event comes from it, but its link is on the page.
              { "@type": "Event", name: "Winter Solstice Sing", startDate: "2027-01-20", url: "https://www.eventbrite.com/e/solstice" },
            ],
          )}</script>`,
        )
      : undefined,
  (url) => (url.pathname === "/api/2/events" ? json({ events: [] }) : undefined),
  (url) => (url.hostname === "gateway.bibliocommons.com" ? json({ entities: { events: {}, locations: {} } }) : undefined),
  (url) => (url.hostname === "www.boston.gov" ? new Response("<main>No events listed.</main>") : undefined),
  (url) =>
    url.hostname === "photon.komoot.io"
      ? json({ features: [{ geometry: { coordinates: [-71.0806, 42.3415] }, properties: { type: "house" } }] })
      : undefined,
  (url) => (url.hostname === "nominatim.openstreetmap.org" ? json([]) : undefined),
  (url) =>
    url.hostname === "api.weather.gov"
      ? json({ properties: { periods: [{ name: "Tomorrow", temperature: 40, temperatureUnit: "F", shortForecast: "Sunny", detailedForecast: "Sunny." }] } })
      : undefined,
);

const post = (path: string, body: unknown, method = "POST") =>
  new Request(`http://app${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the daily ingest merges listings across sites, picks, and places venues", async () => {
  const { GET } = await import("@/app/api/ingest/route");
  const res = await GET(new Request("http://app/api/ingest", { headers: { authorization: "Bearer test-secret" } }));
  const summary = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(summary.errors, []);
  assert.equal(summary.upserted, 2, "the same jazz night from two sites is one event");
  assert.equal(summary.picks, 2);
  assert.ok(summary.geocoded >= 2);
});

test("events for a day come back with picks, sources, links and places", async () => {
  const { GET } = await import("@/app/api/events/route");
  const { events } = await (await GET(new Request(`http://app/api/events?date=${tomorrow}`))).json();
  assert.equal(events.length, 2);
  const jazz = events.find((e: { name: string }) => e.name.startsWith("Jazz"));
  assert.deepEqual(jazz.sources.map((s: { source: string }) => s.source).sort(), ["Eventbrite", "The Boston Calendar"]);
  assert.equal(jazz.url, "https://www.thebostoncalendar.com/events/jazz-night");
  assert.equal(jazz.why, "A great pick.");
  assert.ok(jazz.lat && jazz.lon);
  assert.equal((await GET(new Request("http://app/api/events?date=tomorrow"))).status, 400);
  assert.equal((await (await GET(new Request(`http://app/api/events?date=${today}`))).json()).events.length, 0);
});

test("saving, voting and muting are per device and validated", async () => {
  const events = (await (await (await import("@/app/api/events/route")).GET(new Request(`http://app/api/events?date=${tomorrow}`))).json()).events;
  const saved = await import("@/app/api/saved/route");
  const taste = await import("@/app/api/taste/route");

  assert.equal((await saved.POST(post("/api/saved", { device: DEVICE, eventId: events[0].id }))).status, 200);
  assert.deepEqual((await (await saved.GET(new Request(`http://app/api/saved?device=${DEVICE}`))).json()).ids, [events[0].id]);
  assert.equal((await saved.POST(post("/api/saved", { device: "nope", eventId: "x" }))).status, 400);
  await saved.DELETE(post("/api/saved", { device: DEVICE, eventId: events[0].id }, "DELETE"));
  assert.deepEqual((await (await saved.GET(new Request(`http://app/api/saved?device=${DEVICE}`))).json()).ids, []);

  await taste.POST(post("/api/taste", { device: DEVICE, eventId: events[1].id, vote: 1 }));
  await taste.POST(post("/api/taste", { device: DEVICE, muted: ["sports", "not-a-category", "sports"] }));
  const mine = await (await taste.GET(new Request(`http://app/api/taste?device=${DEVICE}`))).json();
  assert.deepEqual(mine, { votes: { [events[1].id]: 1 }, muted: ["sports"] });
  assert.equal((await taste.POST(post("/api/taste", { device: DEVICE, vote: 5 }))).status, 400);
});

test("push subscriptions only accept real push services", async () => {
  const push = await import("@/app/api/push/route");
  const keys = { p256dh: "BNc", auth: "abc" };
  const evil = await push.POST(post("/api/push", { subscription: { endpoint: "https://victim.example/hook", keys } }));
  assert.equal(evil.status, 400);
  const ok = await push.POST(post("/api/push", { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys }, device: DEVICE }));
  assert.deepEqual(await ok.json(), { digest: true, surges: true });
  const test404 = await (await import("@/app/api/push/test/route")).POST(post("/api/push/test", { endpoint: "https://fcm.googleapis.com/other" }));
  assert.equal(test404.status, 404);
});

test("plan my night uses only real events, in order, and caps plans per device", async () => {
  const { POST } = await import("@/app/api/plan/route");
  const res = await POST(post("/api/plan", { device: DEVICE, date: tomorrow, mood: "lively" }));
  const plan = await res.json();
  assert.equal(res.status, 200, plan.error);
  assert.equal(plan.title, "Jazz then carols");
  assert.deepEqual(
    plan.stops.map((s: { event: { name: string } }) => s.event.name),
    ["Jazz Night at Wally's", "Candlelight Carols"],
  );
  assert.ok(plan.stops[1].leg.walkMin >= 1);

  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  await db.query(`insert into plans (device, date) select $1, $2::date from generate_series(1, 20)`, [DEVICE, tomorrow]);
  const capped = await POST(post("/api/plan", { device: DEVICE, date: tomorrow }));
  assert.equal(capped.status, 429);
  assert.equal((await POST(post("/api/plan", { device: "bad" }))).status, 400);
});

test("an older copy of an event without a link gets the link from today's listing", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  // Saved by an earlier run at a misread time (6 hours off), with no link of its own.
  await db.query(
    `insert into events (id, title, start_at, venue, sources, source_count, first_seen, last_seen)
     values ('stale-carols', 'Candlelight Carols', $1, 'Trinity Church', '[]'::jsonb, 1, now(), now())`,
    [at("15:30")],
  );
  const { GET } = await import("@/app/api/ingest/route");
  const summary = await (await GET(new Request("http://app/api/ingest", { headers: { authorization: "Bearer test-secret" } }))).json();
  assert.deepEqual(summary.errors, []);
  const [row] = await db.query<{ url: string | null }>("select url from events where id = 'stale-carols'");
  assert.equal(row.url, "https://www.eventbrite.com/e/carols");
});

test("an event left on a wrong day gets its page from the same venue's listing", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  // An earlier read put the carols on today too; today's listings don't have them.
  await db.query(
    `insert into events (id, title, start_at, venue, sources, source_count, first_seen, last_seen)
     values ('carols-wrong-day', 'Candlelight Carols', $1, 'Trinity Church', '[]'::jsonb, 1, now(), now()),
            ('other-venue', 'Candlelight Carols', $1, 'Somewhere Else', '[]'::jsonb, 1, now(), now())`,
    [new Date(Date.now() + 3600_000)],
  );
  const { GET } = await import("@/app/api/ingest/route");
  await GET(new Request("http://app/api/ingest", { headers: { authorization: "Bearer test-secret" } }));
  const rows = await db.query<{ id: string; url: string | null }>(
    "select id, url from events where id in ('carols-wrong-day', 'other-venue') order by id",
  );
  assert.deepEqual(rows, [
    { id: "carols-wrong-day", url: "https://www.eventbrite.com/e/carols" },
    { id: "other-venue", url: null },
  ]);
});

test("an event left on dates the listing no longer shows gets the page of the record with its title", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  await db.query(
    `insert into events (id, title, start_at, venue, sources, source_count, first_seen, last_seen)
     values ('solstice-wrong-day', 'Winter Solstice Sing', $1, 'Old North Church', '[]'::jsonb, 1, now(), now())`,
    [new Date(Date.now() + 3600_000)],
  );
  const { GET } = await import("@/app/api/ingest/route");
  await GET(new Request("http://app/api/ingest", { headers: { authorization: "Bearer test-secret" } }));
  const [row] = await db.query<{ url: string | null }>("select url from events where id = 'solstice-wrong-day'");
  assert.equal(row.url, "https://www.eventbrite.com/e/solstice");
});
