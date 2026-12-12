import assert from "node:assert/strict";
import { test } from "node:test";
import { isDevice, pointFromBody, pointFromQuery, pointFromString, readJson, requireCron } from "./http";

const req = (auth?: string) => new Request("http://x/api/collect", { headers: auth ? { authorization: auth } : {} });

test("the scheduler's secret is required when set", () => {
  process.env.CRON_SECRET = "s3cret";
  delete process.env.VERCEL;
  assert.equal(requireCron(req("Bearer s3cret")), null);
  assert.equal(requireCron(req("Bearer nope"))?.status, 401);
  assert.equal(requireCron(req())?.status, 401);
});

test("a deployment without a secret refuses scheduler calls; local development allows them", () => {
  delete process.env.CRON_SECRET;
  process.env.VERCEL = "1";
  assert.equal(requireCron(req())?.status, 401);
  delete process.env.VERCEL;
  assert.equal(requireCron(req()), null);
});

test("a location needs both coordinates", () => {
  assert.deepEqual(pointFromQuery(new URLSearchParams("lat=42.36&lon=-71.06")), { lat: 42.36, lon: -71.06 });
  assert.equal(pointFromQuery(new URLSearchParams("lat=42.36")), null);
  assert.equal(pointFromQuery(new URLSearchParams("lat=420&lon=0")), null);
  assert.equal(pointFromQuery(new URLSearchParams("lat=&lon=")), null, "empty values aren't (0,0)");
  assert.equal(pointFromString(","), null);
  assert.deepEqual(pointFromString("42.36,-71.06"), { lat: 42.36, lon: -71.06 });
  assert.equal(pointFromString("42.36"), null);
  assert.equal(pointFromString(null), null);
  assert.equal(pointFromBody({ lat: 42.36 }), null);
});

test("device ids and request bodies are validated", async () => {
  assert.equal(isDevice("00000000-0000-4000-8000-0000000000aa"), true);
  assert.equal(isDevice("nope"), false);
  assert.deepEqual(await readJson(new Request("http://x", { method: "POST", body: "not json" })), {});
  assert.deepEqual(await readJson(new Request("http://x", { method: "POST", body: "[1,2]" })), {});
  assert.deepEqual(await readJson(new Request("http://x", { method: "POST", body: '{"a":1}' })), { a: 1 });
});
