import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";

// The full live loop: the scheduler calls /api/collect, the app calls /api/pulse.
withTempDb();
process.env.CRON_SECRET = "test-secret";
delete process.env.TOMTOM_API_KEY;

// Six Bluebikes stations around Chinatown and one in Cambridge.
const stations = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `ct${i}`, lat: 42.3508 + i * 0.0004, lon: -71.0628, bikes: 14, docks: 1 })),
  { id: "kendall", lat: 42.3625, lon: -71.0862, bikes: 2, docks: 17 },
];
const now = Date.now();
stubFetch(
  (url) =>
    url.href.endsWith("station_information.json")
      ? json({ data: { stations: stations.map((s) => ({ station_id: s.id, name: s.id, lat: s.lat, lon: s.lon })) } })
      : undefined,
  (url) =>
    url.href.endsWith("station_status.json")
      ? json({
          data: {
            stations: stations.map((s) => ({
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
    url.pathname === "/vehicles"
      ? json({
          data: [
            { id: "v1", attributes: { latitude: 42.3512, longitude: -71.0626, occupancy_status: "FULL", carriages: [] }, relationships: { route: { data: { id: "39" } } } },
            { id: "v2", attributes: { latitude: 42.3555, longitude: -71.0605, occupancy_status: null, carriages: [{ occupancy_status: "STANDING_ROOM_ONLY" }] }, relationships: { route: { data: { id: "Orange" } } } },
          ],
        })
      : undefined,
  (url) =>
    url.pathname === "/alerts"
      ? json({
          data: [
            {
              id: "a-parade",
              attributes: {
                cause: "PARADE",
                effect: "DETOUR",
                severity: 7,
                header: "Route 4 detoured due to the North End Christmas Parade.",
                informed_entity: [{ stop: "st-hanover" }],
                active_period: [{ start: new Date(now - 3600_000).toISOString(), end: new Date(now + 3600_000).toISOString() }],
              },
            },
            {
              id: "a-delay",
              attributes: {
                cause: "TRAFFIC",
                effect: "DELAY",
                severity: 5,
                header: "Route 39 is experiencing delays of about 20 minutes due to traffic.",
                informed_entity: [{ route: "39" }],
                active_period: [{ start: new Date(now - 3600_000).toISOString(), end: null }],
              },
            },
          ],
        })
      : undefined,
  (url) =>
    url.pathname === "/stops" ? json({ data: [{ id: "st-hanover", attributes: { latitude: 42.3637, longitude: -71.0547 } }] }) : undefined,
  (url) =>
    url.hostname === "api.weather.gov"
      ? json({
          properties: {
            periods: [{ name: "Tonight", temperature: 27, temperatureUnit: "F", shortForecast: "Clear", detailedForecast: "Clear and cold." }],
          },
        })
      : undefined,
);

const cron = (path: string) => new Request(`http://app${path}`, { headers: { authorization: "Bearer test-secret" } });

test("the scheduler endpoints refuse calls without the secret", async () => {
  const { GET } = await import("@/app/api/collect/route");
  assert.equal((await GET(new Request("http://app/api/collect"))).status, 401);
  assert.equal((await GET(new Request("http://app/api/collect", { headers: { authorization: "Bearer wrong" } }))).status, 401);
});

test("a collection stores a snapshot, and a second one right after is skipped", async () => {
  const { GET } = await import("@/app/api/collect/route");
  const first = await (await GET(cron("/api/collect"))).json();
  assert.equal(first.errors.length, 0, first.errors.join("; "));
  assert.ok(first.cells >= 2);
  assert.equal(first.eventAlerts, 1);
  const again = await (await GET(cron("/api/collect"))).json();
  assert.equal(again.skipped, true);
});

test("the pulse shows learning hotspots, the parade, city stats and history", async () => {
  const { GET } = await import("@/app/api/pulse/route");
  const res = await GET(new Request("http://app/api/pulse?lat=42.3601&lon=-71.0589"));
  assert.equal(res.status, 200);
  const pulse = await res.json();

  assert.equal(pulse.history.collections, 1);
  assert.equal(pulse.history.days, 1);
  assert.equal(pulse.city.trafficAlerts, 1);
  assert.equal(pulse.city.delayMinutes, 20);
  assert.equal(pulse.weather[0].temperature, 27);

  const parade = pulse.surges.find((s: { kind: string }) => s.kind === "event");
  assert.ok(parade, "the parade alert becomes an event surge");
  assert.equal(parade.place, "North End");
  assert.match(parade.reasons[0], /North End Christmas Parade/);

  const busy = pulse.surges.find((s: { place: string }) => s.place.startsWith("Chinatown"));
  assert.equal(busy?.confidence, "learning");
  assert.ok(pulse.surges.every((s: { distanceKm: number }) => typeof s.distanceKm === "number"));
});

test("a half-given location is ignored rather than read as longitude 0", async () => {
  const { GET } = await import("@/app/api/pulse/route");
  const pulse = await (await GET(new Request("http://app/api/pulse?lat=42.36"))).json();
  assert.ok(pulse.surges.every((s: { distanceKm?: number }) => s.distanceKm === undefined));
});

test("health reports the missing production settings and nothing else", async () => {
  const { GET } = await import("@/app/api/health/route");
  const body = await (await GET(cron("/api/health"))).json();
  const codes = body.problems.map((p: { code: string }) => p.code);
  assert.ok(codes.includes("settings-missing"));
  assert.ok(!codes.includes("snapshots-stale"));
});
