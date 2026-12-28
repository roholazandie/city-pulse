import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";
import { setResolverForTests } from "@/server/places/safeFetch";
import { json, stubFetch } from "@/test/fetch";

// The weekly places refresh: OpenStreetMap's list, the model's screening, a web search for the
// small spots no map has, and the catalog the Places and Events tabs show.
withTempDb();
process.env.ANTHROPIC_API_KEY = "test-key";

// Site checks resolve hosts first; in tests every host is a public address, except one.
setResolverForTests(async (host) => [host === "intranet.example" ? "10.0.0.5" : "93.184.216.34"]);

const claude = (text: string, searches = 0) =>
  json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-4-5",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, server_tool_use: { web_search_requests: searches } },
  });

const themes: string[] = [];
let overpassCalls = 0;
stubFetch(
  (url) => {
    if (url.hostname !== "overpass-api.de") return undefined;
    overpassCalls++;
    return json({
      elements: [
        { type: "node", id: 1, lat: 42.3599, lon: -71.1379, tags: { name: "Artisan's Asylum", leisure: "hackerspace", website: "https://www.artisansasylum.com/" } },
        { type: "way", id: 9, center: { lat: 42.3600, lon: -71.1378 }, tags: { name: "Artisans Asylum", leisure: "hackerspace", website: "https://www.artisansasylum.com" } },
        { type: "way", id: 2, center: { lat: 42.36, lon: -71.06 }, tags: { name: "Museum of Fine Arts", tourism: "museum" } },
        { type: "node", id: 3, lat: 42.3, lon: -71.1, tags: { name: "Bowlero", leisure: "bowling_alley", brand: "Bowlero" } },
        // An outdoor boulder isn't a place you walk into.
        { type: "node", id: 4, lat: 42.31, lon: -71.12, tags: { name: "Slanted Boulder", sport: "climbing", natural: "stone", leisure: "pitch" } },
      ],
    });
  },
  (url, init) => {
    if (url.hostname !== "api.anthropic.com") return undefined;
    const body = JSON.parse(String(init?.body));
    const system = JSON.stringify(body.system);
    const user = String(body.messages[0].content);
    if (system.includes("You get places from OpenStreetMap")) {
      assert.doesNotMatch(user, /Slanted Boulder/);
      assert.doesNotMatch(user, /Crafts Zone/, "hand-added places are never screened");
      const id = (name: string) => Number(user.match(new RegExp(`^(\\d+) \\| ${name}`, "m"))?.[1] ?? -1);
      const verdicts = [
        { id: id("Artisan's Asylum"), keep: true, kind: "making", interest: 8, neighborhood: "Allston", blurb: "Huge makerspace with classes and open shop nights" },
        { id: id("Museum of Fine Arts"), keep: true, kind: "curious", interest: 3, neighborhood: "Fenway", blurb: "The big art museum" },
        { id: id("Bowlero"), keep: false, kind: "games", interest: 2, neighborhood: null, blurb: null },
        { id: id("WRBB Radio"), keep: false, kind: "music", interest: 3, neighborhood: null, blurb: null },
        { id: id("Pucker Gallery"), keep: true, kind: "art", interest: 6, neighborhood: "Back Bay", blurb: "Walk-in gallery of ceramics and paintings" },
      ];
      return claude(JSON.stringify({ places: verdicts.filter((v) => v.id >= 0) }));
    }
    if (system.includes("read a place's own website")) {
      if (user.includes("Place: Saturday Sketch Club"))
        return claude(JSON.stringify({ about: true, closed: false, online: true, schedule: "Saturdays on Zoom", sessions: [], blurb: null }));
      if (!user.includes("Place: Life Drawing Boston"))
        return claude(JSON.stringify({ about: false, closed: false, online: false, schedule: null, sessions: [], blurb: null }));
      // The calendar subpage was read too.
      assert.match(user, /Wednesdays, 630 - 9/);
      return claude(
        JSON.stringify({
          about: true,
          closed: false,
          online: false,
          schedule: "Mon 6:30–9:30 PM, Tue & Wed 6:30–9 PM; $20 at the door, supplies included",
          sessions: [
            { day: "Mon", start: "18:30", end: "21:30" },
            { day: "Tue", start: "18:30", end: "21:00" },
            { day: "Wed", start: "18:30", end: "21:00" },
          ],
          blurb: null,
        }),
      );
    }
    if (system.includes("You find lasting places")) {
      assert.equal(body.tools[0].type, "web_search_20250305");
      const theme = user.match(/^Theme: (.+)$/m)![1];
      themes.push(theme);
      if (!theme.startsWith("drop-in figure drawing")) return claude("Nothing new.\n```json\n[]\n```", 1);
      return claude(
        `Found a few.
\`\`\`json
[
  {"name": "Life Drawing Boston", "kind": "art", "blurb": "Relaxed figure drawing, supplies and snacks included", "address": "72 Joy St, Somerville", "neighborhood": "Somerville", "url": "https://www.lifedrawingboston.com/", "schedule": "Mon–Wed 6:30–9:30 PM, $20 at the door", "sessions": [{"day": "Mon", "start": "18:30", "end": "21:30"}, {"day": "Tuesday", "start": "6:30 PM", "end": "9 PM"}]},
  {"name": "Artisans Asylum", "kind": "making", "blurb": "Open shop nights and woodworking classes", "address": null, "neighborhood": "Allston", "url": "https://artisansasylum.com", "schedule": "Thursdays 7 PM open studio", "sessions": [{"day": "Thu", "start": "19:00", "end": null}]},
  {"name": "Saturday Sketch Club", "kind": "art", "blurb": "Weekend sketching", "address": null, "neighborhood": "Somerville", "url": "https://lifedrawingboston.com", "schedule": "Saturdays 10 AM", "sessions": [{"day": "Sat", "start": "10:00", "end": null}]},
  {"name": "Somerville Sketch Collective", "kind": "art", "blurb": "Thursday sketch meetups at rotating bars", "address": null, "neighborhood": "Somerville", "url": "https://www.instagram.com/SomervilleSketch/?hl=en", "instagram": null, "schedule": "Thursdays 7 PM", "sessions": [{"day": "Thu", "start": "19:00", "end": null}]},
  {"name": "", "kind": "art"},
  {"name": "Broken", "sessions": [{"day": "Someday", "start": "late"}]}
]
\`\`\``,
        3,
      );
    }
    return undefined;
  },
  (url) => {
    if (url.hostname.endsWith("lifedrawingboston.com") && url.pathname === "/")
      return new Response(
        `<html><body><h1>We don't care what your drawings look like.</h1><a href="/calendar">Calendar</a><a href="/ethos">Ethos</a><a href="http://instagram.com/lifedrawingboston" aria-label="Instagram">Instagram</a></body></html>`,
        { headers: { "content-type": "text/html" } },
      );
    if (url.hostname.endsWith("lifedrawingboston.com") && url.pathname === "/calendar")
      return new Response(`<p>Mondays, 630- 930</p><p>Tuesdays, 630 - 9</p><p>Wednesdays, 630 - 9</p><p>$20 at the door</p>`, {
        headers: { "content-type": "text/html" },
      });
    if (url.hostname.includes("artisansasylum.com")) return new Response("down", { status: 503 });
    return undefined;
  },
  (url) =>
    url.hostname === "redirector.example"
      ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/" } })
      : undefined,
  (url) =>
    url.hostname === "nominatim.openstreetmap.org" ? json([{ lat: "42.3876", lon: "-71.0995" }]) : undefined,
  (url) => (url.hostname === "photon.komoot.io" ? json({ features: [] }) : undefined),
);

test("the weekly refresh builds a catalog from the map and the web", async () => {
  const { GET } = await import("@/app/api/discover/route");
  const res = await GET(new Request("http://app/api/discover?city=boston"));
  assert.equal(res.status, 200);
  const summary = await res.json();
  assert.equal(summary.osm, 3);
  assert.equal(summary.rated, 3);
  assert.equal(summary.kept, 1, "the famous museum and the chain stay out");
  assert.equal(themes.length, 3, "three themes a week");
  assert.equal(summary.found, 4, "entries with no name, or nothing to find them by, are dropped");
  assert.equal(summary.added, 3, "Artisan's Asylum was already on the map; the web adds its schedule");
  assert.deepEqual(summary.errors, []);

  // A second run the same week doesn't re-read the map, re-rate, or repeat the same themes.
  const again = await (await GET(new Request("http://app/api/discover?city=boston"))).json();
  assert.equal(overpassCalls, 1);
  assert.equal(again.rated, 0);
  assert.equal(new Set(themes).size, 6);
});

test("the Places tab lists them best first, and a thumbs down hides one", async () => {
  const { GET, POST } = await import("@/app/api/places/route");
  const device = "00000000-0000-4000-8000-000000000001";
  const list = async () => (await (await GET(new Request(`http://app/api/places?device=${device}&lat=42.37&lon=-71.1`))).json()) as {
    places: { id: string; name: string; schedule: string | null; sessions: unknown[]; lat: number | null; distanceKm?: number; isNew: boolean }[];
    votes: Record<string, number>;
  };
  const { places } = await list();
  const names = places.map((p) => p.name);
  assert.ok(names.includes("Life Drawing Boston"));
  assert.ok(names.includes("Artisan's Asylum"));
  assert.ok(!names.includes("Museum of Fine Arts"));
  assert.ok(!names.includes("Bowlero"));
  assert.ok(!names.includes("Broken"));
  const drawing = places.find((p) => p.name === "Life Drawing Boston")!;
  // Found only on Instagram: kept, with the account as its link.
  const sketch = places.find((p) => p.name === "Somerville Sketch Collective") as unknown as { url: string | null; instagram: string | null };
  assert.equal(sketch.url, null);
  assert.equal(sketch.instagram, "somervillesketch");
  // Another session on the same website is its own entry, not an overwrite.
  assert.ok(names.includes("Saturday Sketch Club"));
  assert.equal(drawing.schedule, "Mon–Wed 6:30–9:30 PM, $20 at the door");
  assert.deepEqual(drawing.sessions, [
    { day: 1, start: "18:30", end: "21:30" },
    { day: 2, start: "18:30", end: "21:00" },
  ]);
  assert.ok(drawing.distanceKm != null);
  assert.equal(drawing.isNew, false, "the first fill of the catalog isn't \"new\"");
  const asylum = places.find((p) => p.name === "Artisan's Asylum")!;
  assert.equal(asylum.schedule, "Thursdays 7 PM open studio");

  // Monday's Events tab shows the drawing night as a regular.
  const monday = await (await GET(new Request("http://app/api/places?date=2027-01-04"))).json();
  assert.deepEqual(
    monday.regulars.map((r: { place: { name: string }; session: { start: string } }) => [r.place.name, r.session.start]),
    [["Life Drawing Boston", "18:30"]],
  );

  const vote = (placeId: string, v: number) =>
    POST(new Request("http://app/api/places", { method: "POST", body: JSON.stringify({ device, placeId, vote: v }) }));
  assert.equal((await vote(asylum.id, -1)).status, 200);
  const after = await list();
  assert.ok(!after.places.some((p) => p.id === asylum.id), "not for me hides it");
  assert.equal(after.votes[asylum.id], -1);
  assert.equal((await vote("x", 5)).status, 400);
});

test("schedules are checked against the place's own website", async () => {
  const { GET } = await import("@/app/api/discover/route");
  const res = await (await GET(new Request("http://app/api/discover?city=boston&step=verify"))).json();
  assert.equal(res.changed, 1, "the search's Mon/Tue schedule is replaced by the site's");
  // Artisan's Asylum's site and the hand-added places' sites don't answer here: they keep the
  // schedule they have, unconfirmed. The sketch club turns out to meet only online: hidden.
  const { places: handAdded } = await import("@/cities/boston/places");
  assert.equal(res.unreachable, 1 + handAdded.filter((p) => p.url).length);
  assert.equal(res.closed, 1);
  const { GET: list } = await import("@/app/api/places/route");
  const { places } = await (await list(new Request("http://app/api/places"))).json();
  const drawing = places.find((p: { name: string }) => p.name === "Life Drawing Boston");
  assert.equal(drawing.confirmed, true);
  assert.equal(drawing.schedule, "Mon 6:30–9:30 PM, Tue & Wed 6:30–9 PM; $20 at the door, supplies included");
  assert.equal(drawing.sessions.length, 3);
  assert.equal(drawing.instagram, "lifedrawingboston", "the account the site links to");
  assert.equal(places.find((p: { name: string }) => p.name === "Artisan's Asylum").confirmed, false);
  assert.ok(!places.some((p: { name: string }) => p.name === "Saturday Sketch Club"), "online-only groups aren't places");
  // Added by hand in src/cities/boston/places.ts.
  const crafts = places.find((p: { name: string }) => p.name === "Crafts Zone Studio");
  assert.equal(crafts.instagram, "craftszone_boston");
  assert.equal(crafts.address, "229 Harvard St, Brookline");

  // Checked places wait a month before the next check.
  const again = await (await GET(new Request("http://app/api/discover?city=boston&step=verify"))).json();
  assert.equal(again.checked, 0);
});

test("site checks only read public web pages", async () => {
  const { fetchPublicHtml, isPrivateAddress } = await import("@/server/places/safeFetch");
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
  const headers = { accept: "text/html" };
  assert.equal(await fetchPublicHtml("http://169.254.169.254/latest/meta-data/", headers, 1000), null);
  assert.equal(await fetchPublicHtml("https://intranet.example/", headers, 1000), null);
  assert.equal(await fetchPublicHtml("file:///etc/passwd", headers, 1000), null);
  assert.equal(await fetchPublicHtml("https://example.com:8443/", headers, 1000), null);
  // A public page that redirects inside the network is refused at the redirect.
  assert.equal(await fetchPublicHtml("https://redirector.example/", headers, 1000), null);
});

test("only the owner's devices shape picks for everyone", async () => {
  const { POST } = await import("@/app/api/taste/route");
  const { getDb } = await import("@/server/db/client");
  const { tasteSummary } = await import("@/server/events/taste");
  const db = await getDb();
  const mute = (device: string, muted: string[]) =>
    POST(new Request("http://app/api/taste", { method: "POST", body: JSON.stringify({ device, muted }) }));
  // The device that voted on places earlier in this file is the owner; a stranger's mutes don't count.
  assert.equal((await mute("00000000-0000-4000-8000-000000000002", ["music", "art"])).status, 200);
  assert.deepEqual([...(await tasteSummary(db)).muted], []);
  await mute("00000000-0000-4000-8000-000000000001", ["comedy"]);
  assert.deepEqual([...(await tasteSummary(db)).muted], ["comedy"]);
});

test("re-screening drops organizations that aren't somewhere to go, without searching", async () => {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  await db.query(
    `insert into places (id, name, kind, blurb, source, interest, rescreen)
     values ('web:wrbb', 'WRBB Radio', 'music', 'College radio station with live sessions', 'web', 7, true)`,
  );
  // Dropped by an earlier, stricter screening: looked at again.
  await db.query(
    `insert into places (id, name, kind, source, interest, hidden, rescreen)
     values ('osm:node/77', 'Pucker Gallery', 'art', 'osm', 2, true, true)`,
  );
  const searchesBefore = themes.length;
  const { GET } = await import("@/app/api/discover/route");
  const res = await (await GET(new Request("http://app/api/discover?city=boston&step=screen"))).json();
  assert.equal(res.rated, 2);
  assert.deepEqual(res.themes, []);
  assert.equal(themes.length, searchesBefore, "no web searches");
  const [row] = await db.query<{ hidden: boolean; rescreen: boolean }>("select hidden, rescreen from places where id = 'web:wrbb'");
  assert.deepEqual(row, { hidden: true, rescreen: false });
  const [gallery] = await db.query<{ hidden: boolean; interest: number }>("select hidden, interest from places where id = 'osm:node/77'");
  assert.deepEqual(gallery, { hidden: false, interest: 6 }, "a walk-in gallery is a place");
});

test("the places left out can be listed, and the owner can bring one back", async () => {
  const { GET, POST } = await import("@/app/api/places/route");
  const { left } = await (await GET(new Request("http://app/api/places?left"))).json();
  const reason = (name: string) => left.find((p: { name: string }) => p.name === name)?.reason;
  assert.equal(reason("WRBB Radio"), "not-a-place");
  assert.equal(reason("Bowlero"), "not-a-place");
  assert.equal(reason("Saturday Sketch Club"), "closed", "online only");
  assert.equal(reason("Museum of Fine Arts"), "ordinary");

  const restore = (device: string, placeId: string) =>
    POST(new Request("http://app/api/places", { method: "POST", body: JSON.stringify({ device, placeId, restore: true }) }));
  assert.equal((await restore("00000000-0000-4000-8000-000000000002", "web:wrbb")).status, 403, "not the owner");
  assert.equal((await restore("00000000-0000-4000-8000-000000000001", "web:wrbb")).status, 200);
  const { places } = await (await GET(new Request("http://app/api/places"))).json();
  assert.ok(places.some((p: { id: string }) => p.id === "web:wrbb"), "back in the list");
  // And never screened out again.
  const { getDb } = await import("@/server/db/client");
  const [row] = await (await getDb()).query<{ source: string }>("select source from places where id = 'web:wrbb'");
  assert.equal(row.source, "hand");
});

test("cities without a places catalog get an empty list and no refresh", async () => {
  const { GET } = await import("@/app/api/places/route");
  const res = await (await GET(new Request("http://app/api/places?city=nyc"))).json();
  assert.deepEqual(res.places, []);
  const { GET: discover } = await import("@/app/api/discover/route");
  const summary = await (await discover(new Request("http://app/api/discover?city=milan"))).json();
  assert.equal(summary.osm, 0);
  assert.equal(overpassCalls, 1);
});
