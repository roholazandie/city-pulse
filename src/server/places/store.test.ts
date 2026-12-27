import assert from "node:assert/strict";
import { test } from "node:test";
import { samePlace } from "@/server/places/store";
import { describeSessions } from "@/server/places/verify";

const p = (name: string, url: string | null = null, lat: number | null = null, lon: number | null = null) => ({ name, url, lat, lon });

test("one place, not two: the same site and name, the same account, or the same name close by", () => {
  assert.ok(samePlace(p("Artisan's Asylum", "https://www.artisansasylum.com/"), p("Artisans Asylum", "https://artisansasylum.com")));
  assert.ok(samePlace({ ...p("Sketch Night"), instagram: "loov" }, { ...p("The Loov"), instagram: "loov" }));
  assert.ok(samePlace(p("Clay Dreams", null, 42.38, -71.1), p("Clay Dreams Studio", null, 42.3801, -71.1001)));
  assert.ok(samePlace(p("Clay Dreams"), p("clay dreams")));
});

test("two places, not one: museums sharing a university site, or overlapping names without locations", () => {
  assert.ok(!samePlace(p("Harvard Art Museums", "https://harvard.edu", 42.374, -71.114), p("Peabody Museum", "https://harvard.edu", 42.378, -71.115)));
  assert.ok(!samePlace(p("Saturday Sketch Club"), p("Sketch Club")));
  assert.ok(!samePlace(p("Clay Dreams", null, 42.38, -71.1), p("Clay Dreams", null, 42.4, -71.2)));
  // A venue's site with several sessions: separate entries when the site alone can't decide.
  assert.ok(!samePlace(p("Cantab Open Mic", "https://thecantablounge.com"), p("Cantab Poetry Slam", "https://thecantablounge.com"), false));
});

test("a schedule written out from sessions", () => {
  assert.equal(
    describeSessions([
      { day: 1, start: "18:30", end: "21:30" },
      { day: 4, start: "19:00", end: null },
    ]),
    "Mon 6:30 PM–9:30 PM · Thu 7 PM",
  );
});
