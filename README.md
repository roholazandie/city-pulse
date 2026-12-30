# City Pulse

A personal surge detector for your cities, currently Boston, New York and Milan. Tap the logo to switch cities. Every 30 minutes it saves a snapshot of each city (bike-share dock levels, transit crowding and service alerts). It then flags neighborhoods that are unusually busy compared to that same half-hour on similar days. It's a mobile-first PWA that you can add to your phone's home screen.

## How it works

(Boston's signals shown; each city's sources are listed under [Cities](#cities).)

| Signal | Source | What it tells you |
|---|---|---|
| Dock fill per ~650m cell | Bluebikes GBFS | Docks filling up means people are arriving; emptying means they're leaving |
| Crowding load per cell | MBTA v3 `/vehicles` occupancy (buses + per-carriage for subway) | Packed transit near a spot |
| Event alerts | MBTA `/alerts` with cause `SPECIAL_EVENT`, `PARADE`, `DEMONSTRATION`, … | Direct evidence of an event, e.g. "detoured due to National Jacky Liang Day" |
| Bus delays | MBTA traffic alerts | Citywide traffic index |
| Weather | NWS | Context |
| Ticketed events (optional) | Ticketmaster Discovery | Explains surges that happen near a venue |

**Bike flow.** Each snapshot also stores net bike arrivals per cell over about the last hour. Each step between snapshots is capped at 5 bikes per station, so a rebalancing truck counts like a busy few minutes rather than a crowd. Unusual flow is the main "people arriving" or "emptying out" signal, and unusually full or empty docks back it up.

**Road traffic (optional).** With `TOMTOM_API_KEY` set, each snapshot records citywide jams and their delay. Road closures whose description mentions an event (parade, race, festival…) show up as event alerts, the same way MBTA event detours do.

**Surge score.** A z-score of the current value compared with the cell's running baseline for the same weekday/weekend type and ±30 minutes (roughly the last 4–10 weeks of samples). A surge is z ≥ 2. A cell needs ≥6 samples from ≥2 days before its z-score is used. Until then it runs in **learning mode**, where only obvious hotspots (docks ≥85% full, heavy crowding) and MBTA event alerts show up. When a location is available, results are ranked by `score / (1 + km / 3)`.

## Event listings

Once a day (7 AM Boston), `/api/ingest` reads the listing sites for the next 7 days (`EVENTS_DAYS`): The Boston Calendar, Eventbrite and the Boston Public Library (one page per site per day); the MIT and Northeastern calendars (Localist feeds) and boston.gov events (one page each for the whole week); plus Ticketmaster if `TICKETMASTER_API_KEY` is set. It stores the results in the `events` table:

1. **Read.** When a page has schema.org JSON-LD, that's used. Otherwise the page is flattened to plain text, and links are replaced with short ids (`[L12]`). Nothing depends on the page layout, so a site redesign doesn't break it.
2. **Extract.** Claude turns each chunk (about 12k characters, roughly 60 listings) into typed records: time, venue, category, price, a 1–10 interest score and a one-line "why". Each re-read keeps events that earlier runs found on the same page, since a single pass can miss some. Today's page is only re-read when its events change; running the ingest workflow by hand with **fresh** re-reads it anyway. Pages for later days are re-read at most every 3 days, so a normal daily run sends only a page or two to Claude.
3. **Merge.** Listings with similar titles on the same day, at most 2 hours apart, are combined into one event. Each event keeps the list of sites that listed it, so `source_count` shows how many sources confirm it.
4. **Curate.** For each day, Claude gets that day's events plus the weather. It merges duplicates the title matching missed and chooses up to 5 top picks, each with a reason. Today's events that have already started are left out.
5. **Geocode.** Venue names are looked up with Photon, trying name variants ("Shubert Theatre at the Boch Center" → "Shubert Theatre", "Boch Center"). Street addresses go to Nominatim. Venues that still can't be found are sent to Claude once, in a daily batch, for a street address, which is then looked up the same way. Lookups run in spare seconds during each 10-minute collection, are cached in `venues`, and respect both services' one-request-per-second limit.

`EVENTS_MODEL` sets the model (default `claude-haiku-4-5`). Each run's page counts, errors and token usage are saved in `ingest_runs`.

## Push notifications

Tap the bell in the app to turn on alerts. On iPhone this only works once the app has been added to the Home Screen (iOS 16.4+).

- **Morning digest:** today's top 3 picks, sent after the daily event run.
- **Surges near me:** strong surges within 5 km of your last known location (baseline score ≥ 3, or an MBTA event alert). Sent at most once per place per day, and only between 8 AM and 10 PM.

Notifications use Web Push with VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`). Subscriptions are stored in `push_subscriptions`, and `push_log` keeps the same alert from going out twice.


## Project layout

```
src/
  cities/         everything city-specific; see "Adding a city"
    boston/       city.ts (time zone, map, neighborhoods, names, colors), Logo.tsx, sources.ts, venues.ts, server.ts
    theme.ts      palette → CSS variables, and the default look for new cities
  app/            Next.js pages and API routes (thin: validate input, call server code)
  server/         server-only code (import "server-only")
    db/           Postgres/PGlite client, versioned migrations, batch helpers
    feeds/        bike share (GBFS), NWS weather, TomTom traffic
    pulse/        snapshots, bike flow, running baselines, surge scoring, health checks
    ingest/       listing sources, HTML/JSON-LD parsing, Claude extraction, matching, geocoding
    events/       event store, taste, Plan my night
    transit/      the TransitProvider interface, getting-out advice, and adapters (mbta/)
    notify/       Web Push and alert rules
    env.ts        every setting in one place
    http.ts       request helpers: scheduler auth, validation, safe errors
  shared/         pure helpers used by both sides (grid, city-local time)
  client/         browser-side API calls, formatting, small stores
  components/     React UI (now/, events/, map/, shared ui.tsx)
  test/           test helpers and integration tests
```

## Cities

One app at https://my-city-pulse.vercel.app serves every city. The city on screen is picked by tapping the logo (remembered on the device; the first time, it's the city you're in), and links can name one (`/?city=nyc`). Every API call carries `?city=`; on the server, `withCity` runs the request as that city, so its database, time zone, feeds and transit are used. Each city has its own Postgres database on the same server (Boston: the one in `DATABASE_URL`; New York: `pulse_nyc`; Milan: `pulse_milan`; each created on first use).

| City | Id | Transit | Bike share | Notes |
|---|---|---|---|---|
| Boston | `boston` | MBTA v3 API: vehicles with crowding, alerts with causes, schedules | Bluebikes | |
| New York | `nyc` | MTA GTFS-realtime subway feeds (no key), alerts JSON, optional Bus Time (`MTA_BUSTIME_KEY`) for bus crowding | Citi Bike | Subway trains report no crowding, so without Bus Time surges come from bikes and alerts. Departures for "Getting out" appear about an hour ahead (live feeds only). Bus-only event alerts have no location yet. |
| Milan | `milan` | ATM metro from the city's open GTFS timetable (no live data exists): `scripts/milan-metro.ts` builds `src/cities/milan/metro.json`, refreshed weekly by `milan-metro.yml`. Scheduled departures and single-seat metro directions; no vehicles, crowding or alerts | BikeMi (GBFS 2.3) | Weather from Open-Meteo, in °C. Listings are in Italian: titles stay as listed, notes are in English. Surges come from BikeMi and events. Events update at 6 AM Milan time. |

## Adding a city

To add one, say Chicago:

1. Copy `src/cities/nyc/` to `src/cities/chicago/` and fill in `city.ts`: time zone, center
   and bounding box, neighborhoods, the NWS forecast grid (from
   `api.weather.gov/points/<lat>,<lon>`; outside the US use Open-Meteo), the bike share's
   GBFS URL, the agency's name and whether it has live data and alerts, and its own
   `database` (e.g. `pulse_chicago`).
2. `sources.ts`: the city's listing sites. Any web page works (the model reads it); Localist
   and Bibliocommons calendars have structured readers.
3. Optionally a `theme` and `Logo.tsx` (otherwise the neutral default).
4. `venues.ts`: big venues and their stations, for "Getting out" (can start empty).
5. Transit: an adapter implementing `TransitProvider` (`src/server/transit/types.ts`).
   Options so far: the MBTA's API (`transit/mbta/`), GTFS-realtime feeds (`transit/mta/`,
   decoded by `transit/gtfs-rt.ts`), or a published timetable only (`transit/timetable/`,
   fed by a build script like `scripts/milan-metro.ts`). All plan trips with `transit/plan.ts`.
6. List the city in `src/cities/index.ts` and `src/cities/server.ts` (and in
   `src/cities/cities.test.ts`, which checks its settings hang together).
7. Add it to the `matrix` in the three scheduled workflows. Deploy; its database is created
   on the first request. Surge baselines take about two weeks to mature.

Look: a city's `theme` in `city.ts` sets its colors (written into the page as CSS
variables), and a mark in `src/cities/<id>/Logo.tsx` listed in `src/components/Logo.tsx`
sets its logo. A city without either gets a neutral slate palette and a plain pulse mark.

## Tests

`npm test` runs the Node test runner (via `tsx`) on every `*.test.ts`:

- **Unit tests:** page parsing, event matching, venue name variants, the grid and Boston time, bike-flow clipping, surge scoring, transit trip ranking, alert rules, request validation, the push-endpoint allowlist, the concurrency gate, and SQL array/batch helpers.
- **Integration tests** (`src/test/integration`): the real API route handlers against an embedded Postgres, with every outside service stubbed (Bluebikes, MBTA, NWS, listing sites, OpenStreetMap, Claude). They cover the scheduler → snapshot → `/api/pulse` loop, and ingest → events, saved, taste, push and plan, including auth, validation and the spending cap.

No test reaches the real internet or the real database. CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests and build on every push.

## Production notes

- **Migrations** live in `src/server/db/migrations.ts`. Each runs once and is recorded in `schema_migrations`. Add new entries; never edit old ones.
- **Scheduler endpoints** (`/api/collect`, `/api/ingest`, `/api/health`) require `CRON_SECRET`, compared in constant time. A deployment without it refuses them.
- **Errors** are logged on the server; responses carry a plain message, never internals.
- **Spending:** Claude runs once a day for events plus on-demand plans. Plans are capped per device and per day, with the slot reserved before the model call.
- **Outbound requests** all have timeouts. Push notifications only go to real browser push services.
- **Security headers:** nosniff, frame denial, HSTS, referrer policy, and a permissions policy that allows only location.



`npm test` runs the Node test runner (via `tsx`) on `src/**/*.test.ts`: page parsing, event matching, venue name variants, the grid and Boston time slots, bike-flow clipping, and baseline folding against an embedded Postgres. CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests and build on every push.

## Run locally

```bash
npm install
npm run dev            # http://localhost:3000
npm run collect:loop   # in a second terminal: snapshot every 10 minutes
```

With no `DATABASE_URL`, data goes to an embedded Postgres (PGlite) in `.data/pglite`. Opening the page also takes a snapshot if the newest one is more than 12 minutes old.

## Deploy to Vercel

1. Add a Postgres database: **Vercel → Storage → Neon** (the free tier is enough). This sets `DATABASE_URL`.
2. Set `CRON_SECRET` to any random string and `ANTHROPIC_API_KEY` for the event pipeline. Optionally set `MBTA_API_KEY` and `TICKETMASTER_API_KEY` (see `.env.example`).
3. Schedule `/api/collect` every 30 minutes. Vercel Hobby crons only run daily, so choose one of these:
   - **GitHub Actions** (free): push to GitHub and add the repo secrets `COLLECT_URL` and `CRON_SECRET`. Each workflow runs once per city (`?city=` in a matrix). `.github/workflows/collect.yml` (snapshots every 30 min, plus the hourly health check) and `ingest.yml` (events, daily) handle the rest.
   - **Vercel Pro**: add `{"crons":[{"path":"/api/collect","schedule":"*/10 * * * *"}]}` to `vercel.json`.

## Taste

Thumbs up or down on any event, and hide whole categories under **Tune** on the Events tab. Hidden categories disappear from the lists right away. The next daily curation leaves out hidden categories and thumbed-down events, and gets your recent likes and dislikes as context (`event_feedback`, `taste`).

## Plans and getting there

- **Save.** Star any event. Starred events show under "Your plans" for their day and are tied to the browser by a random device id (`saved_events`). If alerts are on, a reminder arrives about an hour before the event starts; it goes out during the 10-minute collection run.
- **Get there.** `/api/directions?from=lat,lon&to=lat,lon` finds one-seat T and bus rides using live MBTA predictions near you. It then checks, with one schedules request, which of those trips stop near the venue, and estimates walk, ride and arrival times. Rides that would arrive later than just walking are dropped. Trips that need a transfer fall back to a transit-directions link in Apple or Google Maps. This takes 3 MBTA requests per lookup; set `MBTA_API_KEY` to raise the rate limit above 20 requests a minute.

## Plan my night

On the Events tab, **Plan it** (optionally Lively, Low-key or Free) sends up to 60 of that evening's events, plus the weather and your taste, to Claude. It strings 2–3 of them into an evening, using only listed events and never invented venues. The server then adds walking times between stops and, for a first stop starting soon, live T options from you (`/api/plan`). Plans are stored in `plans`. Each costs about a cent, so the app caps them at 15 per device and 40 in total per day.

## Fast and offline

The service worker (`public/sw.js`) keeps the app shell, static assets and the last response for each tab and date. On launch the app first asks for the cached copy (`x-bp-cache: only`), paints it right away, then replaces it with fresh data. With no connection, it keeps showing the last saved view.

## Storage and health

- **Storage.** Each snapshot is about 450 rows (roughly 70 KB). Once a snapshot is 2 hours old, it's folded into `cell_baselines`: a running mean and variance for each cell, weekday/weekend and half-hour slot (about 43k rows, a fixed size). Raw snapshots are deleted after 10 days, so the database stays around 100 MB instead of growing about 10 MB a day.
- **Health.** `collect.yml` calls `/api/health` every hour, right after the top-of-the-hour snapshot so it doesn't wake the database separately (`health.yml` runs it by hand). It sends a push notification, at most once a day per problem, when snapshots stop, a live source fails three times in a row, the daily event update doesn't run, or an event update reports errors. If the app itself is unreachable, the workflow fails and GitHub emails you.
