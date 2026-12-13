import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeTripUpdates } from "@/server/transit/gtfs-rt";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";

// The one app, asked about New York (?city=nyc): Citi Bike, live subway feeds, MTA alerts,
// NYC venues, and its own database next to Boston's.
withTempDb();
process.env.CRON_SECRET = "test-secret";
delete process.env.TOMTOM_API_KEY;
delete process.env.MTA_BUSTIME_KEY;

const now = Date.now();
const at = (min: number) => Math.round((now + min * 60_000) / 1000);
// Eight Citi Bike docks packed around Times Square, one empty one in Williamsburg.
const docks = [
  ...Array.from({ length: 8 }, (_, i) => ({ id: `ts${i}`, lat: 40.7575 + i * 0.0003, lon: -73.9858, bikes: 18, docks: 1 })),
  { id: "wburg", lat: 40.7081, lon: -73.9571, bikes: 1, docks: 20 },
];

const calls = stubFetch(
  (url) =>
    url.hostname === "gbfs.lyft.com"
      ? url.pathname.startsWith("/gbfs/1.1/bkn/en/station_information")
        ? json({ data: { stations: docks.map((s) => ({ station_id: s.id, name: `Dock ${s.id}`, lat: s.lat, lon: s.lon })) } })
        : json({
            data: {
              stations: docks.map((s) => ({
                station_id: s.id,
                num_bikes_available: s.bikes,
                num_docks_available: s.docks,
                is_renting: 1,
                is_returning: 1,
              })),
            },
          })
      : undefined,
  (url) =>
    url.hostname === "data.ny.gov"
      ? json([
          { gtfs_stop_id: "128", stop_name: "34 St-Penn Station", gtfs_latitude: "40.750373", gtfs_longitude: "-73.991057", daytime_routes: "1 2 3" },
          { gtfs_stop_id: "A28", stop_name: "34 St-Penn Station", gtfs_latitude: "40.752287", gtfs_longitude: "-73.993391", daytime_routes: "A C E" },
          { gtfs_stop_id: "127", stop_name: "Times Sq-42 St", gtfs_latitude: "40.75529", gtfs_longitude: "-73.987495", daytime_routes: "1 2 3" },
          { gtfs_stop_id: "142", stop_name: "South Ferry", gtfs_latitude: "40.702068", gtfs_longitude: "-74.013664", daytime_routes: "1" },
          { gtfs_stop_id: "D17", stop_name: "34 St-Herald Sq", gtfs_latitude: "40.749719", gtfs_longitude: "-73.987823", daytime_routes: "B D F M" },
        ])
      : undefined,
  (url) => {
    if (url.hostname !== "api-endpoint.mta.info") return undefined;
    if (url.pathname.endsWith("all-alerts.json")) {
      return json({
        entity: [
          {
            id: "nye",
            alert: {
              active_period: [{ start: at(-60), end: at(240) }],
              informed_entity: [{ stop_id: "127N" }, { stop_id: "127S" }],
              header_text: { translation: [{ text: "1 trains skip Times Sq-42 St due to the New Year's Eve celebration.", language: "en" }] },
              "transit_realtime.mercury_alert": { alert_type: "Stops Skipped" },
            },
          },
          {
            id: "work",
            alert: { header_text: { translation: [{ text: "A trains run local due to track work." }] }, informed_entity: [{ stop_id: "A28N" }] },
          },
        ],
      });
    }
    // Subway feeds: only the 1/2/3 feed has trains; the rest are empty.
    const trips = url.pathname.endsWith("nyct%2Fgtfs") || url.pathname.endsWith("nyct/gtfs")
      ? [{ tripId: "1s", routeId: "1", stops: [{ stopId: "128S", time: at(70) }, { stopId: "142S", time: at(85) }] }]
      : [];
    return new Response(Buffer.from(encodeTripUpdates(trips)));
  },
  (url) =>
    url.hostname === "api.weather.gov" && url.pathname.includes("/OKX/34,44/")
      ? json({ properties: { periods: [{ name: "Tonight", temperature: 31, temperatureUnit: "F", shortForecast: "Clear", detailedForecast: "Clear." }] } })
      : undefined,
);

const cron = (path: string) => new Request(`http://app${path}`, { headers: { authorization: "Bearer test-secret" } });
const NYC = "city=nyc";

test("a NYC snapshot reads Citi Bike and the MTA, and places the event alert at its station", async () => {
  const { GET } = await import("@/app/api/collect/route");
  const result = await (await GET(cron(`/api/collect?${NYC}`))).json();
  assert.deepEqual(result.failed, []);
  assert.equal(result.errors.length, 0, result.errors.join("; "));
  assert.ok(result.cells >= 2);
  assert.equal(result.eventAlerts, 1, "only the celebration counts as an event, not the track work");
  assert.ok(calls.some((c) => c.includes("gbfs.lyft.com/gbfs/1.1/bkn/")), "Citi Bike, not Bluebikes");
  assert.ok(!calls.some((c) => c.includes("mbta.com")), "never calls the MBTA");
});

test("the NYC pulse names NYC places and shows the celebration", async () => {
  const { GET } = await import("@/app/api/pulse/route");
  const pulse = await (await GET(new Request(`http://app/api/pulse?lat=40.758&lon=-73.9855&${NYC}`))).json();
  assert.equal(pulse.weather[0].temperature, 31);
  // Packed docks around Times Square, strengthened by the alert next to them.
  const ts = pulse.surges.find((s: { place: string }) => s.place === "Times Square");
  assert.ok(ts, "Times Square surges");
  assert.match(ts.reasons.join(" / "), /Bike docks 95% full/);
  assert.ok(ts.reasons.includes("MTA changed service for New Year's Eve celebration"));
  assert.match(ts.alerts[0].header, /New Year's Eve/);
});

test("getting out of the Garden: live trains when they're within the hour", async () => {
  const { getDb } = await import("@/server/db/client");
  const { withCity } = await import("@/cities/server");
  const db = await withCity("nyc", () => getDb());
  // The Knicks end in about an hour (listed end), so departures are live.
  await db.query(
    `insert into events (id, title, start_at, end_at, venue, category, sources, source_count, first_seen, last_seen)
     values ('knicks', 'Knicks vs. Celtics', $1, $2, 'Madison Square Garden', 'sports', '[]'::jsonb, 1, now(), now())`,
    [new Date(now - 90 * 60_000), new Date(now + 65 * 60_000)],
  );
  const { GET } = await import("@/app/api/exit/route");
  const { plan, detail } = await (await GET(new Request(`http://app/api/exit?event=knicks&${NYC}`))).json();
  assert.equal(plan.main.name, "34 St-Penn Station");
  assert.equal(plan.alternatives[0].name, "34 St-Herald Sq");
  const penn = detail.stations[0];
  assert.deepEqual(
    penn.routes.map((r: { name: string; headsign: string; color: string }) => [r.name, r.headsign, r.color]),
    [["1 train", "South Ferry", "EE352E"]],
  );
  assert.deepEqual(detail.bikes, []);
});

test("Boston's data stays separate, and an unknown city is refused", async () => {
  const { GET } = await import("@/app/api/exit/route");
  // The Knicks game lives in NYC's database only.
  assert.equal((await GET(new Request("http://app/api/exit?event=knicks&city=boston"))).status, 404);
  assert.equal((await GET(new Request("http://app/api/exit?event=knicks&city=atlantis"))).status, 400);
  const { getDb } = await import("@/server/db/client");
  const { withCity } = await import("@/cities/server");
  const [boston] = await withCity("boston", async () => (await getDb()).query<{ n: number }>("select count(*)::int as n from collections"));
  assert.equal(boston.n, 0, "the NYC snapshot didn't land in Boston's database");
});

test("each city's colors are in the page, under its own selector", async () => {
  const { allThemesCss } = await import("@/cities/theme");
  const css = allThemesCss();
  assert.match(css, /^:root\{--background:#edf0f3;/, "Boston is the default");
  assert.match(css, /html\[data-city="nyc"\]\{--background:#f1f1ef;.*--accent:#0039a6;/);
  const manifest = (await import("@/app/manifest")).default();
  assert.equal(manifest.name, "City Pulse");
});
