import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { json, stubFetch } from "@/test/fetch";
import type { Surge } from "@/server/pulse/score";

// Unexplained surges become the app's own calendar, and exits get live departures.
withTempDb();
process.env.ANTHROPIC_API_KEY = "test-key";

const searches: string[] = [];
let searchFails = false;
stubFetch(
  (url, init) => {
    if (url.hostname !== "api.anthropic.com") return undefined;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.tools[0].type, "web_search_20250305");
    searches.push(String(body.messages[0].content));
    if (searchFails) return json({ type: "error", error: { type: "api_error", message: "overloaded" } }, 529);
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

// A Wednesday evening in October: not a holiday.
const T0 = new Date("2026-10-14T22:00:00Z");

test("unexplained surges are tracked, looked into once, and shown on the calendar", async () => {
  const { getDb } = await import("@/server/db/client");
  const { currentCity } = await import("@/cities");
  const { annotateSurges, investigateUnlisted, trackUnlisted, unlistedCalendar } = await import("@/server/pulse/unlisted");
  const db = await getDb();
  const t0 = T0;
  const t1 = new Date(t0.getTime() + 25 * 60_000);
  const mystery = surge("7059:-8862", 42.3736, -71.119);
  const listed = surge("7058:-8860", 42.359, -71.0935);
  const brief = surge("7057:-8858", 42.353, -71.08);

  // A game the ±3 h / 800 m match missed: 200 m away, started 1 hour before the surge.
  // Right next to the mystery surge, a workshop and an all-day exhibit don't explain it.
  await db.query(
    `insert into events (id, title, start_at, all_day, category, venue, lat, lon, url, sources, source_count, first_seen, last_seen)
     values ('game', 'MIT Hockey vs. Tufts', $1, false, 'sports', 'Johnson Rink', 42.3605, -71.0925, 'https://example.com/game', '[]'::jsonb, 1, now(), now()),
            ('class', 'Pottery workshop', $1, false, 'class', 'Clay Studio', 42.3737, -71.1191, null, '[]'::jsonb, 1, now(), now()),
            ('expo', 'Holiday lights', $1, true, 'festival', 'The Common', 42.3735, -71.1189, null, '[]'::jsonb, 1, now(), now())`,
    [new Date(t0.getTime() - 3600_000)],
  );

  const weak = surge("7056:-8856", 42.34, -71.07, 2.6);
  assert.equal(await trackUnlisted(db, [mystery, listed, brief, weak, { ...surge("x", 0, 0), confidence: "learning" }], t0), 3);
  assert.equal(await trackUnlisted(db, [{ ...mystery, score: 4.1 }, listed], t1), 2);
  const rows = await db.query<{ cell: string; peak: number; first_seen: Date; last_seen: Date }>(
    "select cell, peak, first_seen, last_seen from unlisted order by cell",
  );
  assert.equal(rows.length, 3, "a continuing surge extends its row instead of adding one; weak surges aren't recorded");
  const m = rows.find((r) => r.cell === mystery.id)!;
  assert.ok(Math.abs(m.peak - 4.1) < 1e-6);
  assert.equal(new Date(m.last_seen).getTime() - new Date(m.first_seen).getTime(), 25 * 60_000);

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
      [listed.id, "explained", "MIT Hockey vs. Tufts", "listings"],
      [mystery.id, "explained", "Pop-up night market", "web"],
    ],
  );

  // Looked into once: a second run doesn't search again, and the brief surge (one snapshot) waits.
  assert.deepEqual(await investigateUnlisted(db, new Date(t1.getTime() + 60_000)), { checked: 0, explained: 0, searches: 0 });

  // The daily budget stops web searches.
  await db.query(
    `insert into unlisted (id, cell, place, lat, lon, kind, peak, first_seen, last_seen, dow, slot, reasons, status, checked_by, checked_at)
     select 'spent' || g, 'c' || g, 'P', 0, 0, 'arrivals', 3, $1, $1, 1, 1, '[]'::jsonb, 'unknown', 'web', $1
     from generate_series(1, $2::int) g`,
    [t1, currentCity().webChecksPerDay],
  );
  const late = new Date(t1.getTime() + 30 * 60_000);
  await trackUnlisted(db, [{ ...brief, score: 4 }], t1);
  await trackUnlisted(db, [{ ...brief, score: 4 }], late);
  assert.deepEqual(await investigateUnlisted(db, new Date(late.getTime() + 60_000)), { checked: 0, explained: 0, searches: 0 });
  assert.equal(searches.length, 1);

  const calendar = await unlistedCalendar(db, t1);
  const entry = calendar.recent.find((e) => e.cell === mystery.id)!;
  assert.equal(entry.cause, "Pop-up night market");
  assert.equal(entry.sourceUrl, "https://example.com/market");

  const onScreen = [{ ...mystery }, { ...surge("elsewhere", 42.3, -71.1) }];
  annotateSurges(onScreen, calendar.recent, t1);
  assert.equal(onScreen[0].unlisted?.cause, "Pop-up night market");
  assert.equal(onScreen[1].unlisted, undefined);
});

test("only the strongest few surges per snapshot are recorded, and none on holidays", async () => {
  const { getDb } = await import("@/server/db/client");
  const { trackUnlisted } = await import("@/server/pulse/unlisted");
  const db = await getDb();
  const many = [3.1, 5, 3.3, 4.2, 3.8].map((score, i) => surge(`7100:-${8800 + i}`, 42.3 + i / 100, -71.1, score));
  assert.equal(await trackUnlisted(db, many, new Date("2026-12-27T20:00:00Z")), 0, "nothing on Dec 27");
  assert.equal(await trackUnlisted(db, many, new Date(T0.getTime() + 7 * 86400_000)), 3);
  const cells = await db.query<{ peak: number }>("select peak from unlisted where cell like '7100:%' order by peak desc");
  assert.deepEqual(cells.map((r) => r.peak.toFixed(1)), ["5.0", "4.2", "3.8"]);
});

test("a failed search still counts toward the day's budget and isn't retried", async () => {
  const { getDb } = await import("@/server/db/client");
  const { investigateUnlisted, trackUnlisted } = await import("@/server/pulse/unlisted");
  const db = await getDb();
  const day = new Date(T0.getTime() + 2 * 86400_000);
  const s = surge("7070:-8870", 42.4, -71.05, 4.4);
  await trackUnlisted(db, [s], day);
  await trackUnlisted(db, [s], new Date(day.getTime() + 25 * 60_000));
  searchFails = true;
  const before = searches.length;
  const at = new Date(day.getTime() + 26 * 60_000);
  assert.deepEqual(await investigateUnlisted(db, at), { checked: 1, explained: 0, searches: 0 });
  assert.equal(searches.length, before + 1, "one attempt, not retried within the run");
  const [row] = await db.query<{ status: string; checked_by: string }>("select status, checked_by from unlisted where cell = $1", [s.id]);
  assert.deepEqual([row.status, row.checked_by], ["unknown", "web"]);
  // The next run doesn't try it again.
  await investigateUnlisted(db, new Date(at.getTime() + 10 * 60_000));
  assert.equal(searches.length, before + 1);
  searchFails = false;
});

test("cities without a web budget never search", async () => {
  const { withCity } = await import("@/cities/server");
  const { getDb } = await import("@/server/db/client");
  const { investigateUnlisted, trackUnlisted } = await import("@/server/pulse/unlisted");
  await withCity("nyc", async () => {
    const db = await getDb();
    const before = searches.length;
    const s = surge("6790:-9248", 40.75, -73.98, 4.5);
    await trackUnlisted(db, [s], T0);
    await trackUnlisted(db, [s], new Date(T0.getTime() + 30 * 60_000));
    const result = await investigateUnlisted(db, new Date(T0.getTime() + 31 * 60_000));
    assert.deepEqual(result, { checked: 0, explained: 0, searches: 0 });
    assert.equal(searches.length, before);
  });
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
