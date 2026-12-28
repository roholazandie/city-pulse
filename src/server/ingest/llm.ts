import "server-only";
import { currentCity } from "@/cities";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { env } from "@/server/env";
import { PLACE_KINDS } from "@/shared/places";


// Server-side refusal fallback; only these models accept the "default" form.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
// Haiku 4.5 rejects the effort parameter.
const supportsEffort = (model: string) => !model.startsWith("claude-haiku");

let client: Anthropic | undefined;
// Every caller runs inside a time-limited function: a stalled call fails fast rather than
// holding the request until the platform kills it (the SDK default is 10 minutes, retried).
const anthropic = () => (client ??= new Anthropic({ timeout: 90_000, maxRetries: 1 }));

export const CATEGORIES = [
  "music",
  "theater",
  "comedy",
  "art",
  "film",
  "food_drink",
  "market",
  "sports",
  "family",
  "nightlife",
  "talk",
  "outdoors",
  "festival",
  "community",
  "class",
  "other",
] as const;

const ExtractedEvent = z.object({
  title: z.string(),
  start: z.string().describe("Local date and time as listed, YYYY-MM-DDTHH:MM, e.g. 2026-12-12T19:30; just YYYY-MM-DD for all-day"),
  end: z.string().nullable(),
  all_day: z.boolean(),
  venue: z.string().nullable(),
  address: z.string().nullable(),
  neighborhood: z.string().nullable().describe("Neighborhood or nearby town, as locals name it"),
  url: z.string().nullable().describe("The event's own link: a link id like L12"),
  price: z.enum(["free", "paid", "unknown"]),
  category: z.enum(CATEGORIES),
  interest: z.number().describe("1-10"),
  why: z.string().describe("One short line on what makes it worth going, max 90 chars"),
});
export type ExtractedEvent = z.infer<typeof ExtractedEvent>;

const Extraction = z.object({ events: z.array(ExtractedEvent) });

const EXTRACT_SYSTEM = () => `You turn scraped event listings into structured records for a personal "what's happening in ${currentCity().name}" app.

The input is text from one listing page (or structured records from one). Page layouts change over time, so rely on meaning, not position.

Return every distinct event that takes place, or is ongoing, on one of the requested dates in ${currentCity().region}. Rules:
- Times are local ${currentCity().tz} wall-clock times as listed; no UTC offset needed. Neighborhoods are named as locals do (e.g. ${currentCity().neighborhoodExamples}). For an event spanning several days, emit the occurrence on each requested date it covers, starting at its usual daily opening time (or all_day true).
- Listings may be in another language. Keep each title exactly as listed, in its original language, so it matches tickets and signs; write \`why\` in English.
- Skip navigation, ads, sponsored roundups and listicle articles ("20 festive bars to visit"), online-only events, and anything outside the requested dates.
- Links appear as [L12], in page text and in records; give the id of the event's own page link: not a venue, location, category or search page, and not a ticket site when the listing has its own page. Never invent URLs.
- interest is 1-10 for a curious local adult deciding what to do today. Reserve 8+ for genuinely notable things: big-name performers, one-off or annual events, unusual experiences. Routine recurring classes, trivia nights, store sales and open-every-day attractions are 1-3: leave out anything you'd score below 4.
- If nothing qualifies, return an empty list.`;

const Curation = z.object({
  duplicates: z
    .array(z.object({ keep: z.string(), drop: z.array(z.string()) }))
    .describe("Groups of ids that are the same real-world event"),
  picks: z
    .array(z.object({ id: z.string(), why: z.string().describe("max 120 chars") }))
    .describe("Up to 5 best events of the day, best first"),
});
export type Curation = z.infer<typeof Curation>;

const CURATE_SYSTEM = () => `You are the editor of a personal ${currentCity().name} events feed. You get one day's events gathered from several listing sites, each with an id, start time, venue, category, price, how many independent sources list it, and a first-pass interest score.

1. Find duplicates: entries that describe the same real-world event (same thing, compatible time and venue) even when titles differ. Keep the most complete entry.
2. Pick up to 5 of the day's best events, best first. Favor things that are genuinely notable or rare, corroborated by several sources, and suited to the weather. Skip anything well outside the ${currentCity().name} area (more than about 15 miles from downtown). Mix categories rather than picking five of one kind. When the reader's taste is given, lean toward what they liked and away from what they disliked, without picking only near-copies of past likes. Each why is one sentence in English for the reader saying concretely what makes it worth going; refer to the day correctly relative to "Now" ("tonight", "tomorrow", or the weekday), and don't mention scores, source counts or listing sites.`;

const VenueAddresses = z.object({
  venues: z.array(z.object({ id: z.number(), address: z.string().nullable() })),
});

const ADDRESS_SYSTEM = () => `You know the ${currentCity().name} area well. For each venue (name and sometimes a neighborhood), give its street address as "number street, city" if you know it confidently, otherwise null. Never guess a plausible-looking address; null is better than wrong.`;

/** Street addresses for venues the map services couldn't find by name. */
export async function suggestVenueAddresses(labels: string[], usage: Usage): Promise<(string | null)[]> {
  const user = labels.map((l, i) => `${i}: ${l}`).join("\n");
  const out = await parse(VenueAddresses, ADDRESS_SYSTEM(), user, "low", usage);
  const byId = new Map(out.venues.map((v) => [v.id, v.address]));
  return labels.map((_, i) => byId.get(i) ?? null);
}

const NightPlan = z.object({
  title: z.string().describe("A short name for the evening, max 40 chars"),
  summary: z.string().describe("One or two sentences on the shape of the night"),
  stops: z
    .array(
      z.object({
        id: z.string().describe("Event id from the list"),
        note: z.string().describe("What to do there or why it fits, max 110 chars"),
        after: z.string().nullable().describe("Optional tip for the gap before the next stop, e.g. dinner nearby; null if none"),
      }),
    )
    .describe("2 or 3 stops in the order to visit them"),
});
export type NightPlan = z.infer<typeof NightPlan>;

const PLAN_SYSTEM = () => `You plan an evening out in ${currentCity().name} for one person from a list of real events. Pick 2 or 3 events that work in sequence: the times must not overlap (allow travel time between them), places should be reasonably close or easy to reach by ${currentCity().transit.nickname}, and the night should have a natural arc. Use only ids from the list; never invent events or venues. In tips, you may suggest a kind of food or a neighborhood to eat in, but don't name specific restaurants or bars. Match the mood if one is given, and respect the reader's taste.`;

/** Builds a 2-3 stop evening from the candidate events. */
export async function planNight(lines: string[], context: string, usage: Usage): Promise<NightPlan> {
  const user = `${context}

Candidate events (id | start | end | title | venue | neighborhood | category | price | interest | walk from you):
${lines.join("\n")}`;
  return parse(NightPlan, PLAN_SYSTEM(), user, "medium", usage);
}

export interface Usage {
  calls: number;
  input: number;
  output: number;
  /** Web searches run on the model's behalf (billed per search). */
  searches?: number;
}

const DETECTIVE_SYSTEM = () => `You find out why part of ${currentCity().name} is unusually busy right now. Live sensors (bike docks, transit crowding) show a surge, and no event listing or ${currentCity().transit.agency} alert explains it.

Search the web for what is happening at that place and time: games, concerts, festivals, rallies or protests, street fairs, openings, graduations, conventions, emergencies, closures, or a regular weekly happening. A couple of focused searches is usually enough.

Be honest: if nothing you find clearly fits the place and time, say NONE. A busy neighborhood on a Friday night is not a cause. End your answer with exactly these three lines:
CAUSE: <what's going on, max 60 characters, or NONE>
DETAIL: <one sentence for a local reader, or NONE>
SOURCE: <the most useful URL you found, or NONE>`;

/**
 * Asks the model, with web search, why a place is busy. Returns its final text, which ends in
 * CAUSE/DETAIL/SOURCE lines. Web search returns citations, which structured outputs don't
 * accept, so the answer is plain text parsed by the caller.
 */
export async function investigateSurge(question: string, usage: Usage, timeoutMs: number, maxSearches = 3): Promise<string> {
  return searchWeb(DETECTIVE_SYSTEM(), question, usage, maxSearches, 2000, timeoutMs);
}

/**
 * One question with web search, within `timeoutMs` in all (resumed turns included), so the
 * caller's time budget holds. Throws when the answer is cut off rather than returning half.
 */
async function searchWeb(
  system: string,
  question: string,
  usage: Usage,
  maxSearches: number,
  maxTokens: number,
  timeoutMs: number,
): Promise<string> {
  const until = Date.now() + timeoutMs;
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: question }];
  // A long server-side search loop can pause; resume it a couple of times at most.
  for (let turn = 0; turn < 3; turn++) {
    const left = until - Date.now();
    if (left < 5_000) throw new Error("search ran out of time");
    const res = await anthropic().messages.create({
      model: env.eventsModel(),
      max_tokens: maxTokens,
      system,
      messages,
      tools: [
        {
          type: "web_search_20250305",
          name: "web_search",
          max_uses: maxSearches,
          user_location: { type: "approximate", city: currentCity().name, region: currentCity().state, country: currentCity().country, timezone: currentCity().tz },
        },
      ],
    }, { timeout: left, maxRetries: 0 });
    usage.calls += 1;
    usage.input += res.usage.input_tokens;
    usage.output += res.usage.output_tokens;
    usage.searches = (usage.searches ?? 0) + (res.usage.server_tool_use?.web_search_requests ?? 0);
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    if (res.stop_reason === "refusal") throw new Error("model refused");
    if (res.stop_reason === "max_tokens") throw new Error("search answer was cut off (max_tokens)");
    return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  }
  throw new Error("search didn't finish");
}

const PlaceRatings = z.object({
  places: z.array(
    z.object({
      id: z.number(),
      keep: z.boolean().describe("false for chains, closed or private places, online-only groups, plaques, and organizations that aren't somewhere to go (radio or TV stations, publications, offices and companies, online shops, booking services, schools only for enrolled students, churches outside of public events, private clubs)"),
      kind: z.enum(PLACE_KINDS),
      interest: z.number().describe("1-10"),
      neighborhood: z.string().nullable(),
      blurb: z.string().nullable().describe("One line on what you can do there, max 100 chars; null if you don't know the place"),
    }),
  ),
});

const RATE_PLACES_SYSTEM = () => `You help a curious adult living in ${currentCity().name} discover lasting places they may not know: somewhere to make, learn, play or explore, ideally hands-on. You get places from OpenStreetMap or a web search (name, tags, website, and what is known about it).

For each, two separate judgments:
1. keep: is it a real place a visitor can walk into and do or see something, open to the public? Only that; how famous or ordinary it is never decides keep. Keep art galleries (commercial ones too: you can walk in and look), museums and historic houses of any size, open studios and community media centers open to the public, escape rooms, places with regular jams or open nights. Leave out: chain stores and franchise gyms or entertainment centers, private studios, lesson studios and schools only for enrolled students, plaques, markers, statues and single sculptures, single garden plots, race course markers, anything closed, groups that only meet online, and organizations that aren't somewhere to go even if they host the odd event (radio or TV stations, publications, offices and companies, online shops, booking services, churches outside of public events, private clubs).
2. interest: how worth discovering it is (below). A famous museum is kept with a low interest, not dropped.
Kinds: ${PLACE_KINDS.join(", ")}.
interest is 1-10 for discovery: 7+ for distinctive, independent, hands-on or unusual places (a community pottery studio, a tiny odd museum, a makerspace with open nights); 4-6 for good but ordinary ones; 1-3 for places every local already knows (the big famous museums and landmarks) or that are dull. Write the blurb in English, concretely ("Drop-in wheel throwing and glazing nights"); null if you don't actually know the place, rather than guessing.`;

/** Screens and rates places (no web search): keep or drop, kind, interest, a line. */
export async function ratePlaces(lines: string[], usage: Usage, timeoutMs?: number): Promise<z.infer<typeof PlaceRatings>["places"]> {
  const user = `Places (id | name | tags | website):\n${lines.join("\n")}`;
  return (await parse(PlaceRatings, RATE_PLACES_SYSTEM(), user, "low", usage, timeoutMs)).places;
}

const DISCOVER_SYSTEM = () => `You find lasting places and regular sessions in ${currentCity().region} for a curious adult who likes discovering things most locals don't know about: small, independent, hands-on, welcoming to drop-ins. Not one-off events, not online-only or virtual groups (it must meet somewhere you can go), not chains or famous landmarks, and not organizations that aren't somewhere to go (radio or TV stations, publications, offices and companies, online shops, booking services, schools only for enrolled students, churches outside of public events, private clubs).

Search the web (local blogs, Reddit threads, the places' own sites, maps listings) for the theme you're given. Small places and groups often only post on Instagram, so make at least one search aimed at it (e.g. "figure drawing Somerville instagram" or site:instagram.com with the theme's words and a neighborhood), and note each place's Instagram account when you see it. Check each place is still open or still running (a recent post counts). Prefer specific details: what you actually do there, the regular schedule, the price.

End your answer with a JSON array in a \`\`\`json block, one object per place (up to 10), using exactly these fields:
{"name": "...", "kind": one of ${PLACE_KINDS.map((k) => `"${k}"`).join(", ")}, "blurb": "one line, max 100 chars, in English", "address": "street address or null", "neighborhood": "or null", "url": "its own website or null", "instagram": "its Instagram username or null", "schedule": "how it runs for a person, e.g. Mon–Wed 6:30–9:30 PM, $20 drop-in; or null", "sessions": [{"day": "Mon", "start": "18:30", "end": "21:30"}]}
sessions lists specific weekly happenings with a set start time (a drawing night, an open mic, a meetup), not opening hours; else []. Never invent places, addresses, URLs or usernames; leave out anything you couldn't verify.`;

const SiteSchedule = z.object({
  about: z.boolean().describe("The pages are this place's own site (or a page about it) and loaded properly"),
  closed: z.boolean().describe("The pages say it has closed for good or the program has ended"),
  online: z.boolean().describe("It only meets online or virtually, with no place to go in person"),
  schedule: z
    .string()
    .nullable()
    .describe("How it runs, for a person, max 120 chars: days, times, price, booking; null if the pages don't say"),
  sessions: z
    .array(z.object({ day: z.enum(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]), start: z.string().describe("HH:MM, 24h"), end: z.string().nullable() }))
    .describe("Specific weekly sessions with a set start (a drawing night, an open mic, a club meeting, an open-studio night); not business opening hours; [] if none are stated"),
  blurb: z.string().nullable().describe("One line on what you do there, max 100 chars, in English; null if unclear"),
});
export type SiteSchedule = z.infer<typeof SiteSchedule>;

const SITE_SCHEDULE_SYSTEM = () => `You read a place's own website to confirm how it runs, for a personal "places worth knowing in ${currentCity().name}" app. Use only what the pages say; never fill gaps from memory or from the schedule you were given (it came from a web search and may be wrong). Put opening hours in schedule, not sessions: sessions are only specific weekly happenings with a set start time (a Tuesday drawing night, a Wednesday open mic, a club's weekly meeting, a weekly open-studio night). Ignore one-off dated events. Times are local; write 24h HH:MM. If the pages don't state a schedule, schedule is null and sessions is [].`;

/** Reads the text of a place's own pages for its regular schedule (no web search). */
export async function readSiteSchedule(name: string, known: string | null, pages: string, usage: Usage, timeoutMs?: number): Promise<SiteSchedule> {
  const user = `Place: ${name}
Schedule from a web search (unverified): ${known ?? "none"}

<pages>
${pages}
</pages>`;
  return parse(SiteSchedule, SITE_SCHEDULE_SYSTEM(), user, "low", usage, timeoutMs);
}

/** Asks the model to search the web for places on a theme; returns its text, ending in a JSON block. */
export async function discoverPlaces(theme: string, known: string[], usage: Usage, timeoutMs: number, maxSearches = 4): Promise<string> {
  const question = `Theme: ${theme}
${known.length ? `Already known (find others): ${known.join("; ")}` : ""}`;
  return searchWeb(DISCOVER_SYSTEM(), question, usage, maxSearches, 6000, timeoutMs);
}

async function parse<T extends z.ZodType>(
  schema: T,
  system: string,
  user: string,
  effort: "low" | "medium",
  usage: Usage,
  timeoutMs?: number,
): Promise<z.infer<T>> {
  const model = env.eventsModel();
  const res = await anthropic().beta.messages.parse({
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { format: betaZodOutputFormat(schema), ...(supportsEffort(model) ? { effort } : {}) },
    ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  }, timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : undefined);
  usage.calls += 1;
  usage.input += res.usage.input_tokens;
  usage.output += res.usage.output_tokens;
  if (res.stop_reason === "refusal") throw new Error(`model refused: ${res.stop_details?.category ?? "unknown"}`);
  if (res.stop_reason === "max_tokens") throw new Error("model output hit max_tokens");
  if (!res.parsed_output) throw new Error("model output did not match the schema");
  return res.parsed_output as z.infer<T>;
}

export async function extractEvents(
  source: string,
  url: string,
  dates: string[],
  content: string,
  usage: Usage,
): Promise<ExtractedEvent[]> {
  const user = `Requested dates: ${dates.map((d) => `${d} (${weekday(d)})`).join(", ")}
Source: ${source} — ${url}

<listing>
${content}
</listing>`;
  return (await parse(Extraction, EXTRACT_SYSTEM(), user, "low", usage)).events;
}

export async function curateEvents(lines: string[], context: string, usage: Usage): Promise<Curation> {
  const user = `${context}

Events (id | start | title | venue | category | price | sources | interest):
${lines.join("\n")}`;
  return parse(Curation, CURATE_SYSTEM(), user, "medium", usage);
}

function weekday(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}
