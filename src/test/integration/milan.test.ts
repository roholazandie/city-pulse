import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";

// Milan (?city=milan): BikeMi over GBFS 2.3, Open-Meteo weather, a timetable instead of live
// transit, its own database, and Italian listings.
withTempDb();
process.env.CRON_SECRET = "test-secret";
delete process.env.TOMTOM_API_KEY;

// Docks packed around the Duomo, one quiet dock in Navigli.
const docks = [
  ...Array.from({ length: 8 }, (_, i) => ({ id: `duomo${i}`, lat: 45.4642 + i * 0.0003, lon: 9.1895, bikes: 22, docks: 1 })),
  { id: "navigli", lat: 45.452, lon: 9.176, bikes: 2, docks: 18 },
];

const calls = stubFetch(
  (url) =>
    url.hostname === "gbfs.urbansharing.com"
      ? url.pathname.endsWith("station_information.json")
        ? json({ data: { stations: docks.map((s) => ({ station_id: s.id, name: `Dock ${s.id}`, lat: s.lat, lon: s.lon })) } })
        : json({
            data: {
              stations: docks.map((s) => ({
                station_id: s.id,
                num_bikes_available: s.bikes,
                num_docks_available: s.docks,
                is_renting: true,
                is_returning: true,
              })),
            },
          })
      : undefined,
  (url) =>
    url.hostname === "api.open-meteo.com"
      ? json({
          current: { temperature_2m: 5.4, weather_code: 45 },
          daily: { weather_code: [45, 3], temperature_2m_max: [7, 9], temperature_2m_min: [1, 2], precipitation_probability_max: [10, 20] },
        })
      : undefined,
);

const cron = (path: string) => new Request(`http://app${path}`, { headers: { authorization: "Bearer test-secret" } });

test("a Milan snapshot reads BikeMi and needs no transit feed", async () => {
  const { GET } = await import("@/app/api/collect/route");
  const result = await (await GET(cron("/api/collect?city=milan"))).json();
  assert.deepEqual(result.failed, []);
  assert.equal(result.errors.length, 0, result.errors.join("; "));
  assert.ok(result.cells >= 2);
  assert.equal(result.eventAlerts, 0, "ATM publishes no alerts we read");
  assert.ok(calls.some((c) => c.startsWith("https://gbfs.urbansharing.com/bikemi.com/")));
  assert.ok(!calls.some((c) => c.includes("mbta.com") || c.includes("mta.info") || c.includes("weather.gov")));
});

test("the Milan pulse: Celsius weather from Open-Meteo and Milan place names", async () => {
  const { GET } = await import("@/app/api/pulse/route");
  const pulse = await (await GET(new Request("http://app/api/pulse?city=milan&lat=45.4642&lon=9.19"))).json();
  assert.deepEqual([pulse.weather[0].temperature, pulse.weather[0].unit, pulse.weather[0].short], [5, "C", "Fog"]);
  const duomo = pulse.surges.find((s: { place: string }) => s.place === "Duomo");
  assert.ok(duomo, "the packed docks show up at the Duomo");
});

test("getting out of San Siro: scheduled M5 departures, as far ahead as you like", async () => {
  const { getDb } = await import("@/server/db/client");
  const { withCity } = await import("@/cities/server");
  const db = await withCity("milan", () => getDb());
  await db.query(
    `insert into events (id, title, start_at, venue, category, sources, source_count, first_seen, last_seen)
     values ('derby', 'Inter - Milan', $1, 'Stadio San Siro', 'sports', '[]'::jsonb, 1, now(), now())`,
    [new Date(Date.now() + 3 * 3600_000)],
  );
  const { GET } = await import("@/app/api/exit/route");
  const res = await GET(new Request("http://app/api/exit?event=derby&city=milan"));
  assert.equal(res.status, 200);
  const { plan, detail } = await res.json();
  assert.equal(plan.venue, "San Siro Stadium");
  assert.equal(plan.main.name, "San Siro Stadio");
  assert.equal(plan.clearsAt, new Date(Date.parse(plan.endsAt) + 60 * 60_000).toISOString(), "75,000 people take an hour to clear");
  assert.ok(Array.isArray(detail.stations), "a timetable answers even hours ahead");
  assert.deepEqual(
    detail.stations.map((s: { station: string }) => s.station),
    ["San Siro Stadio", "San Siro Ippodromo", "Segesta", "Lotto Fieramilanocity"],
  );
  // Boston and New York never see Milan's events.
  assert.equal((await GET(new Request("http://app/api/exit?event=derby&city=boston"))).status, 404);
});
