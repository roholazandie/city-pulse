import assert from "node:assert/strict";
import { test } from "node:test";
import { CITIES } from "@/cities";
import { bostonServer } from "@/cities/boston/server";
import { milanServer } from "@/cities/milan/server";
import { nycServer } from "@/cities/nyc/server";
import type { CityServer } from "@/cities/server";
import { cssVar, DEFAULT_THEME, themeCss } from "@/cities/theme";

// Every city's settings must hang together; a new city gets these checks for free.
const SERVERS: Record<string, CityServer> = { boston: bostonServer, nyc: nycServer, milan: milanServer };

const inside = (b: { west: number; south: number; east: number; north: number }, p: { lat: number; lon: number }) =>
  p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east;

for (const [id, c] of Object.entries(CITIES)) {
  test(`${id}: settings are consistent`, () => {
    assert.equal(c.id, id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en-US", { timeZone: c.tz }), "time zone is a real IANA zone");
    assert.ok(inside(c.bbox, c.center), "center is inside the bounding box");
    assert.ok(c.places.length > 0);
    for (const [name, lat, lon] of c.places) assert.ok(inside(c.bbox, { lat, lon }), `${name} is inside the bounding box`);
    if (c.weather.provider === "nws") assert.match(c.weather.grid, /^[A-Z]{3}\/\d+,\d+$/, "NWS grid looks like OFFICE/x,y");
    assert.match(c.bikeShare.gbfs, /^https:\/\/\S+[^/]$/, "GBFS base URL without a trailing slash");
    assert.match(c.country, /^[A-Z]{2}$/);
    assert.ok(c.towns.every((t) => t === t.toLowerCase()), "towns are lowercase");
    const t = c.theme ?? DEFAULT_THEME;
    for (const p of [t.light, t.dark])
      for (const [k, v] of Object.entries(p)) assert.match(v, /^#[0-9a-f]{6}$/i, `${k} is a hex color`);
    assert.match(t.brand, /^#[0-9a-f]{6}$/i);
  });

  test(`${id}: server settings exist and venues are local`, () => {
    const s = SERVERS[id];
    assert.ok(s, `add ${id} to src/cities/server.ts`);
    const pages = s.listingPages(["2026-12-12", "2026-12-13"]);
    assert.ok(pages.length > 0);
    for (const p of pages) assert.ok(p.dates.length > 0 && /^https:\/\//.test(p.url), `${p.source} has dates and an https URL`);
    for (const v of s.venues) {
      assert.ok(inside(c.bbox, v), `${v.name} is inside the bounding box`);
      for (const st of [v.main, ...v.alternatives]) assert.ok(inside(c.bbox, st), `${st.name} is inside the bounding box`);
      assert.ok(v.match.test(v.name), `${v.name} matches its own pattern`);
    }
  });
}

test("theme colors become the CSS variables the styles use", () => {
  assert.equal(cssVar("surface2"), "--surface-2");
  assert.equal(cssVar("accentInk"), "--accent-ink");
  assert.equal(cssVar("kindArrivals"), "--kind-arrivals");
  const css = themeCss(DEFAULT_THEME);
  assert.match(css, /^:root\{--background:#f1f2f4;.*--brand:#1c2430;\}@media \(prefers-color-scheme: dark\)\{:root\{--background:#0e1116;/);
  assert.match(css, /color-scheme:dark/);
});

test("every Milan venue's stations are in the metro timetable", async () => {
  const { venues } = await import("@/cities/milan/venues");
  const metro = (await import("@/cities/milan/metro.json")).default as { stations: { id: string }[] };
  const ids = new Set(metro.stations.map((s) => s.id));
  for (const v of venues)
    for (const s of [v.main, ...v.alternatives]) assert.ok(ids.has(s.id), `${v.name}: station "${s.id}" isn't in metro.json`);
});
