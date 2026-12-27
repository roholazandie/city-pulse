import assert from "node:assert/strict";
import { test } from "node:test";
import { clockTime, dayIndex, instagramHandle, sessionTime } from "@/shared/places";

test("reads weekdays and clock times the way people write them", () => {
  assert.equal(dayIndex("Mon"), 1);
  assert.equal(dayIndex("Thursdays"), 4);
  assert.equal(dayIndex("sunday"), 0);
  assert.equal(dayIndex("weekly"), null);
  assert.equal(clockTime("18:30"), "18:30");
  assert.equal(clockTime("6:30 PM"), "18:30");
  assert.equal(clockTime("7pm"), "19:00");
  assert.equal(clockTime("12 a.m."), "00:00");
  assert.equal(clockTime("late"), null);
  assert.equal(clockTime("25:00"), null);
  assert.equal(sessionTime("18:30"), "6:30 PM");
  assert.equal(sessionTime("09:00"), "9 AM");
});

test("reads Instagram usernames from handles and links", () => {
  assert.equal(instagramHandle("@Life.Drawing"), "life.drawing");
  assert.equal(instagramHandle("https://www.instagram.com/lifedrawingboston/?hl=en"), "lifedrawingboston");
  assert.equal(instagramHandle("instagram.com/the_loov"), "the_loov");
  assert.equal(instagramHandle("https://www.instagram.com/p/C0abc123/"), null, "a post, not an account");
  assert.equal(instagramHandle("not a handle!"), null);
  assert.equal(instagramHandle(null), null);
});

test("each session once, in week order", async () => {
  const { uniqueSessions } = await import("@/shared/places");
  assert.deepEqual(
    uniqueSessions([
      { day: 3, start: "19:00", end: null },
      { day: 1, start: "18:30", end: "21:30" },
      { day: 1, start: "18:30", end: "21:00" },
    ]),
    [
      { day: 1, start: "18:30", end: "21:30" },
      { day: 3, start: "19:00", end: null },
    ],
  );
});
