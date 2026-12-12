import assert from "node:assert/strict";
import { test } from "node:test";
import { nearlySame, similar, titleTokens } from "@/server/ingest/match";

const same = (a: string, b: string) => similar(titleTokens(a), titleTokens(b));

test("matches the same event listed differently", () => {
  assert.ok(same("Boston Ballet: The Nutcracker", "The Nutcracker - Boston Ballet"));
  assert.ok(same("Handel's Messiah presented by Boston Baroque", "Boston Baroque presents Handel's Messiah"));
  assert.ok(same("2026 Holiday Drone Shows on Boston Common", "Holiday Drone Shows on Boston Common"));
});

test("keeps different events apart", () => {
  assert.ok(!same("Boston Celtics vs. Washington Wizards", "Boston Bruins vs. Florida Panthers"));
  assert.ok(!same("Jazz Night", "Comedy Night"));
});

test("a page with a rotated promo slot counts as unchanged", () => {
  const prev = Array.from({ length: 100 }, (_, i) => `https://x.example/e${i}`);
  assert.ok(nearlySame(prev, [...prev.slice(1), "https://x.example/promo"]));
  assert.ok(!nearlySame(prev, prev.slice(10)));
  assert.ok(!nearlySame(null, prev));
});
