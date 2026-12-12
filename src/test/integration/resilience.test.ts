import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";

// What happens when feeds fail or snapshots overlap.
withTempDb();
process.env.CRON_SECRET = "test-secret";
delete process.env.TOMTOM_API_KEY;

let bluebikesDown = false;
const stations = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, lat: 42.3508 + i * 0.0004, lon: -71.0628 }));
stubFetch(
  (url) => {
    if (!url.hostname.includes("lyft.com")) return undefined;
    if (bluebikesDown) return new Response("down", { status: 503 });
    return url.href.endsWith("station_information.json")
      ? json({ data: { stations: stations.map((s) => ({ station_id: s.id, name: s.id, lat: s.lat, lon: s.lon })) } })
      : json({
          data: {
            stations: stations.map((s) => ({
              station_id: s.id,
              num_bikes_available: 18,
              num_docks_available: 2,
              is_renting: 1,
              is_returning: 1,
            })),
          },
        });
  },
  (url) => (url.pathname === "/vehicles" ? json({ data: [] }) : undefined),
  (url) => (url.pathname === "/alerts" ? json({ data: [] }) : undefined),
  (url) =>
    url.hostname === "api.weather.gov"
      ? json({ properties: { periods: [{ name: "Now", temperature: 40, temperatureUnit: "F", shortForecast: "Sun", detailedForecast: "Sun." }] } })
      : undefined,
);

const collectNow = async () => {
  const { collect } = await import("@/server/pulse/collect");
  return collect({ force: true });
};

test("overlapping snapshots run one at a time", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  const results = await Promise.all([collectNow(), collectNow(), collectNow()]);
  assert.equal(results.filter((r) => !r.skipped).length, 1);
  const [{ n }] = await db.query<{ n: number }>("select count(*)::int as n from collections");
  assert.equal(n, 1);
});

test("a failed bike feed doesn't blank the Now tab", async () => {
  const before = await (await (await import("@/app/api/pulse/route")).GET(new Request("http://app/api/pulse"))).json();
  assert.ok(before.cells.length > 0);

  bluebikesDown = true;
  const failed = await collectNow();
  assert.deepEqual(failed.failed, ["bluebikes"]);

  const after = await (await (await import("@/app/api/pulse/route")).GET(new Request("http://app/api/pulse"))).json();
  assert.equal(after.collectedAt, before.collectedAt, "still shows the last complete snapshot");
  assert.equal(after.cells.length, before.cells.length);
});

test("health flags a feed only when the same one fails three snapshots running", async () => {
  const { getDb } = await import("@/server/db/client");
  const { checkHealth } = await import("@/server/pulse/health");
  const db = await getDb();
  const codes = async () => (await checkHealth(db)).map((p) => p.code);
  assert.ok(!(await codes()).includes("sources-failing"));
  await collectNow();
  await collectNow();
  const problems = await checkHealth(db);
  const failing = problems.find((p) => p.code === "sources-failing");
  assert.ok(failing, "three bluebikes failures in a row");
  assert.match(failing.message, /^bluebikes failed three snapshots in a row/);
  bluebikesDown = false;
});

test("all-day events stay listed until the end of their day", async () => {
  const { getDb } = await import("@/server/db/client");
  const { eventsOn } = await import("@/server/events/store");
  const { localDate } = await import("@/shared/geo");
  const db = await getDb();
  const today = localDate(new Date());
  await db.query(
    `insert into events (id, title, start_at, all_day, sources, source_count, first_seen, last_seen)
     values ('allday0000000000', 'Winter Lights', ($1::date)::timestamp at time zone 'America/New_York', true, '[]'::jsonb, 1, now(), now())`,
    [today],
  );
  const lateEvening = new Date(new Date(`${today}T12:00:00Z`).getTime() + 10 * 3600_000); // about 5 PM Boston
  const names = (await eventsOn(db, today, lateEvening)).map((e) => e.name);
  assert.ok(names.includes("Winter Lights"));
});
