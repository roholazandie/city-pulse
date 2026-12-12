import assert from "node:assert/strict";
import { test } from "node:test";
import { withTempDb } from "@/test/db";

withTempDb();

test("array parameters survive commas, quotes, braces and backslashes", async () => {
  const { getDb, pgArray } = await import("./client");
  const db = await getDb();
  const values = ["plain", "a, b", 'say "hi"', "{x}", "back\\slash", ""];
  const [row] = await db.query<{ v: string[] }>("select $1::text[] as v", [pgArray(values)]);
  assert.deepEqual(row.v, values);
});

test("batched inserts write every row, cast JSON, and honor conflict clauses", async () => {
  const { getDb, insertMany } = await import("./client");
  const db = await getDb();
  await db.query("create table t (id int primary key, doc jsonb, n int)");
  const rows = Array.from({ length: 1203 }, (_, i) => [i, JSON.stringify({ i }), 1]);
  await insertMany(db, "insert into t (id, doc, n)", rows, "", { casts: { 1: "::text::jsonb" }, batch: 500 });
  await insertMany(db, "insert into t (id, doc, n)", [[5, '{"i":5}', 2]], "on conflict (id) do update set n = excluded.n", {
    casts: { 1: "::text::jsonb" },
  });
  const [{ count, objects }] = await db.query<{ count: number; objects: number }>(
    "select count(*)::int as count, count(*) filter (where jsonb_typeof(doc) = 'object')::int as objects from t",
  );
  assert.equal(count, 1203);
  assert.equal(objects, 1203);
  assert.equal((await db.query<{ n: number }>("select n from t where id = 5"))[0].n, 2);
});

test("migrations run once and record themselves", async () => {
  const { getDb } = await import("./client");
  const { migrate, MIGRATIONS } = await import("./migrations");
  const db = await getDb();
  assert.equal(await migrate(db), 0);
  const ids = (await db.query<{ id: number }>("select id from schema_migrations order by id")).map((r) => r.id);
  assert.deepEqual(ids, MIGRATIONS.map((m) => m.id));
});
