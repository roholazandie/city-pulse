import assert from "node:assert/strict";
import { test } from "node:test";
import { chunk, htmlToText, jsonLdEvents } from "@/server/ingest/html";

test("turns links into short ids and keeps each URL once", () => {
  const html = `<head><title>x</title></head><script>var a=1</script>
    <ul><li><a href="/events/a"><img src="x.png"></a><h3><a href="/events/a">Jazz &amp; Blues Night</a></h3></li>
    <li><a href="https://other.example/b">Second Event</a></li></ul>
    <a style="display:none" href="https://site.example/events/a">url</a>`;
  const { text, links } = htmlToText(html, "https://site.example/list");
  assert.deepEqual(links, ["https://site.example/events/a", "https://other.example/b"]);
  assert.match(text, /Jazz & Blues Night \[L0\]/);
  assert.match(text, /Second Event \[L1\]/);
  assert.doesNotMatch(text, /var a=1/);
  assert.doesNotMatch(text, /\[L2\]/);
});

test("reads schema.org events from JSON-LD lists and graphs", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@type": "ItemList",
    itemListElement: [
      { item: { "@type": "MusicEvent", name: "Show A", startDate: "2026-12-12T20:00", location: { name: "Paradise" } } },
      { item: { "@type": "Place", name: "not an event" } },
    ],
  })}</script><script type="application/ld+json">${JSON.stringify({
    "@graph": [{ "@type": "Event", name: "Show B", url: "https://x.example/b" }],
  })}</script>`;
  const lines = jsonLdEvents(html);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Show A \| 2026-12-12T20:00 \|  \| Paradise/);
  assert.match(lines[1], /^Show B/);
});

test("chunks split on line boundaries under the size limit", () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
  const parts = chunk(text, 200);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 230);
  assert.equal(parts.join("").trim(), text);
});

test("malformed numeric entities are left as text instead of failing the page", () => {
  const { text } = htmlToText("<p>A &#99999999; B &#x110000; C &#65; D &#xD800;</p>", "https://x.example/");
  assert.equal(text, "A &#99999999; B &#x110000; C A D &#xD800;");
});

test("structured records get short link ids, remembered with their titles", async () => {
  const { recordsContent } = await import("@/server/ingest/sources");
  const c = recordsContent([
    "Noemi in Milano | 2026-12-14T21:00:00+01:00 | | Teatro Arcimboldi | | https://allevents.in/milano/noemi/1001 | price 45 | ",
    "Mercatino | 2026-12-14 | | Navigli | | | | ",
  ]);
  assert.equal(c.text.split("\n")[0], "Noemi in Milano | 2026-12-14T21:00:00+01:00 | | Teatro Arcimboldi | | [L0] | price 45 | ");
  assert.deepEqual(c.links, ["https://allevents.in/milano/noemi/1001"]);
  assert.deepEqual(c.titles, ["Noemi in Milano"]);
});

test("only web links count, however a javascript: or data: link is disguised", () => {
  const { links } = htmlToText(
    `<a href="&#106;avascript:alert(1)">Click here</a><a href=" javascript:alert(2)">And here</a>
     <a href="data:text/html,hi">Data link</a><a href="mailto:a@b.c">Email us</a><a href="/events/1">Real event</a>`,
    "https://example.com/list",
  );
  assert.deepEqual(links, ["https://example.com/events/1"]);
});
