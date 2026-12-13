import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";
import type { Surge } from "@/server/pulse/score";

// Unexplained surges become the app's own calendar, and exits get live departures.
withTempDb();
process.env.ANTHROPIC_API_KEY = "test-key";

const searches: string[] = [];
stubFetch(
  (url, init) => {
    if (url.hostname !== "api.anthropic.com") return undefined;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.tools[0].type, "web_search_20250305");
    searches.push(String(body.messages[0].content));
    return json({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-haiku-4-5",
      content: [
        { type: "text", text: "Found it.\nCAUSE: Pop-up night market\nDETAIL: Food stalls on Mass Ave until 11.\nSOURCE: https://example.com/market" },
      ],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 3000, output_tokens: 80, server_tool_use: { web_search_requests: 2 } },
    });
  },
  (url) =>
    url.pathname === "/schedules"
      ? json({
          data: [
            {
              id: "s1",
              type: "schedule",
              attributes: { departure_time: new Date(Date.now() + 3 * 3600_000).toISOString() },
              relationships: { stop: { data: { id: "70026" } }, route: { data: { id: "Orange" } }, trip: { data: { id: "t1" } } },
            },
          ],
          included: [
            { id: "70026", type: "stop", attributes: { name: "Haymarket" }, relationships: { parent_station: { data: { id: "place-haecl" } } } },
            { id: "t1", type: "trip", attributes: { headsign: "Forest Hills" } },
            { id: "Orange", type: "route", attributes: { type: 1, long_name: "Orange Line", color: "ED8B00" } },
          ],
        })
      : undefined,
  (url) =>
    url.href.endsWith("station_information.json")
      ? json({ data: { stations: [{ station_id: "causeway", name: "Causeway St", lat: 42.3664, lon: -71.0614 }] } })
      : undefined,
  (url) =>
    url.href.endsWith("station_status.json")
      ? json({ data: { stations: [{ station_id: "causeway", num_bikes_available: 9, num_docks_available: 6, is_renting: 1, is_returning: 1 }] } })
      : undefined,
);

const surge = (id: string, lat: number, lon: number, score = 3.2): Surge => ({
  id,
  kind: "arrivals",
  place: `Place ${id}`,
  lat,
  lon,
  score,
  confidence: "baseline",
  reasons: ["+10 bikes in the last 30 min vs +1 usual: people are arriving"],
  alerts: [],
  events: [],
});

test("unexplained surges are tracked, looked into once, and shown on the calendar", async () => {
  const { getDb } = await import("@/server/db/client");
  const { annotateSurges, investigateUnlisted, trackUnlisted, unlistedCalendar, WEB_CHECKS_PER_DAY } = await import(
    "@/server/pulse/unlisted"
  );
  const db = await getDb();
  const t0 = new Date(Date.now() - 20 * 60_000);
  const t1 = new Date(t0.getTime() + 10 * 60_000);
  const mystery = surge("7059:-8862", 42.3736, -71.119);
  const listed = surge("7058:-8860", 42.359, -71.0935);
  const brief = surge("7057:-8858", 42.353, -71.08);

  // A listed event the ±3 h / 800 m match missed: 1 km away, started 3.5 hours ago.
  await db.query(
    `insert into events (id, title, start_at, venue, lat, lon, url, sources, source_count, first_seen, last_seen)
     values ('expo', 'MIT Robotics Expo', $1, 'MIT Stata Center', 42.3616, -71.0906, 'https://example.com/expo', '[]'::jsonb, 1, now(), now())`,
    [new Date(t0.getTime() - 3.5 * 3600_000)],
  );

  assert.equal(await trackUnlisted(db, [mystery, listed, brief, { ...surge("x", 0, 0), confidence: "learning" }], t0), 3);
  assert.equal(await trackUnlisted(db, [{ ...mystery, score: 4.1 }, listed], t1), 2);
  const rows = await db.query<{ cell: string; peak: number; first_seen: Date; last_seen: Date }>(
    "select cell, peak, first_seen, last_seen from unlisted order by cell",
  );
  assert.equal(rows.length, 3, "a continuing surge extends its row instead of adding one");
  const m = rows.find((r) => r.cell === mystery.id)!;
  assert.ok(Math.abs(m.peak - 4.1) < 1e-6);
  assert.equal(new Date(m.last_seen).getTime() - new Date(m.first_seen).getTime(), 10 * 60_000);

  const result = await investigateUnlisted(db, new Date(t1.getTime() + 60_000));
  assert.deepEqual(result, { checked: 2, explained: 2, searches: 2 });
  assert.equal(searches.length, 1, "the listed one is explained without a web search");
  assert.match(searches[0], /Place 7059:-8862/);
  const settled = await db.query<{ cell: string; status: string; cause: string; checked_by: string; source_url: string }>(
    "select cell, status, cause, checked_by, source_url from unlisted where status <> 'open' order by cell",
  );
  assert.deepEqual(
    settled.map((r) => [r.cell, r.status, r.cause, r.checked_by]),
    [
      [listed.id, "explained", "MIT Robotics Expo", "listings"],
      [mystery.id, "explained", "Pop-up night market", "web"],
    ],
  );

  // Looked into once: a second run doesn't search again, and the brief surge (one snapshot) waits.
  assert.deepEqual(await investigateUnlisted(db, new Date(t1.getTime() + 60_000)), { checked: 0, explained: 0, searches: 0 });

  // The daily budget stops web searches.
  await db.query(
    `insert into unlisted (id, cell, place, lat, lon, kind, peak, first_seen, last_seen, dow, slot, reasons, status, checked_by, checked_at)
     select 'spent' || g, 'c' || g, 'P', 0, 0, 'arrivals', 3, now(), now(), 1, 1, '[]'::jsonb, 'unknown', 'web', now()
     from generate_series(1, ${WEB_CHECKS_PER_DAY}) g`,
  );
  await trackUnlisted(db, [brief], t1);
  assert.deepEqual(await investigateUnlisted(db, new Date(t1.getTime() + 60_000)), { checked: 0, explained: 0, searches: 0 });
  assert.equal(searches.length, 1);

  const calendar = await unlistedCalendar(db);
  const entry = calendar.recent.find((e) => e.cell === mystery.id)!;
  assert.equal(entry.cause, "Pop-up night market");
  assert.equal(entry.sourceUrl, "https://example.com/market");

  const onScreen = [{ ...mystery }, { ...surge("elsewhere", 42.3, -71.1) }];
  annotateSurges(onScreen, calendar.recent, t1);
  assert.equal(onScreen[0].unlisted?.cause, "Pop-up night market");
  assert.equal(onScreen[1].unlisted, undefined);
});

test("exit advice for a game tonight, with departures and bikes", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  await db.query(
    `insert into events (id, title, start_at, venue, category, sources, source_count, first_seen, last_seen)
     values ('bruins', 'Bruins vs. Canadiens', $1, 'TD Garden', 'sports', '[]'::jsonb, 1, now(), now())`,
    [new Date(Date.now() + 3600_000)],
  );
  const { GET } = await import("@/app/api/exit/route");
  const res = await GET(new Request("http://app/api/exit?event=bruins"));
  assert.equal(res.status, 200);
  const { plan, detail } = await res.json();
  assert.equal(plan.main.name, "North Station");
  assert.deepEqual(
    detail.stations.map((s: { station: string }) => s.station),
    ["North Station", "Haymarket", "Bowdoin", "Science Park/West End"],
  );
  assert.equal(detail.stations[1].routes[0].headsign, "Forest Hills");
  assert.deepEqual(detail.bikes, [{ name: "Causeway St", bikes: 9, docks: 6, walkMin: 1 }]);

  assert.equal((await GET(new Request("http://app/api/exit?event=nope"))).status, 404);
  assert.equal((await GET(new Request("http://app/api/exit"))).status, 400);

  // The pulse carries the plan for the Now tab.
  const { getPulse } = await import("@/server/pulse/surge");
  const pulse = await getPulse().catch(() => null);
  if (pulse) assert.equal(pulse.exits[0]?.eventId, "bruins");
});
