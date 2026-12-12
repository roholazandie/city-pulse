import assert from "node:assert/strict";
import { test } from "node:test";
import { isEventClosure } from "@/server/feeds/traffic";
import { isPushWorthy, isQuietHour } from "@/server/notify/notify";
import { isPushEndpoint } from "@/server/notify/push";
import type { Surge } from "@/server/pulse/surge";

test("quiet hours run from 10 PM to 8 AM Boston time", () => {
  assert.equal(isQuietHour(new Date("2026-12-13T03:30:00Z")), true); // 10:30 PM EST
  assert.equal(isQuietHour(new Date("2026-12-12T12:30:00Z")), true); // 7:30 AM EST
  assert.equal(isQuietHour(new Date("2026-12-12T18:00:00Z")), false); // 1 PM EST
  assert.equal(isQuietHour(new Date("2026-07-15T12:30:00Z")), false); // 8:30 AM EDT
});

const surge = (over: Partial<Surge>): Surge => ({
  id: "x",
  kind: "arrivals",
  place: "Back Bay",
  lat: 42.35,
  lon: -71.08,
  score: 3.5,
  confidence: "baseline",
  reasons: [],
  alerts: [],
  events: [],
  ...over,
});

test("only confirmed events and strong baseline surges are pushed", () => {
  assert.equal(isPushWorthy(surge({})), true);
  assert.equal(isPushWorthy(surge({ score: 2.4 })), false);
  assert.equal(isPushWorthy(surge({ confidence: "learning", score: 9 })), false);
  assert.equal(isPushWorthy(surge({ kind: "event", confidence: "alert", score: 1 })), true);
  assert.equal(isPushWorthy(surge({ kind: "exodus" })), false);
});

test("road closures count as events only on whole words", () => {
  assert.equal(isEventClosure("Closed due to parade"), true);
  assert.equal(isEventClosure("Road closed for special event"), true);
  assert.equal(isEventClosure("Closed at Commonwealth Terrace"), false);
  assert.equal(isEventClosure("Closed to prevent flooding"), false);
  assert.equal(isEventClosure("Closed until March 2027"), false);
});

test("push subscriptions must point at a real browser push service", () => {
  assert.equal(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isPushEndpoint("https://web.push.apple.com/QGx"), true);
  assert.equal(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"), true);
  assert.equal(isPushEndpoint("https://victim.example/hook"), false);
  assert.equal(isPushEndpoint("https://fcm.googleapis.com.evil.example/x"), false);
  assert.equal(isPushEndpoint("http://fcm.googleapis.com/x"), false);
  assert.equal(isPushEndpoint(42), false);
});
