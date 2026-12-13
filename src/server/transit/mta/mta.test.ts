import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, parseAlerts } from "./alerts";
import { busLoad, parseVehicles } from "./buses";
import { departuresFrom, rideOptions, type Network } from "../plan";
import { routeStyle, stationOf, type SubwayStation } from "./subway";

test("reads the cause from the alert's wording", () => {
  assert.deepEqual(classify("SIM10 buses will not make the 5th Ave/W 51st Stop due to the Rockefeller Center Holiday Events."), {
    cause: "SPECIAL_EVENT",
    label: "Rockefeller Center Holiday Events",
  });
  assert.equal(classify("Q46 buses are detoured due to the Thanksgiving Day Parade").cause, "PARADE");
  assert.equal(classify("B buses detoured due to a rally in Foley Square").cause, "DEMONSTRATION");
  assert.equal(classify("Trains run local due to construction at Dean St").cause, "OTHER_CAUSE");
  assert.equal(classify("Delays due to an earlier power-related signal problem").cause, "OTHER_CAUSE");
  assert.equal(classify("Buses are running with delays due to traffic").cause, "TRAFFIC");
  assert.deepEqual(classify("Uptown 1 trains skip 28 St"), { cause: "OTHER_CAUSE", label: null });
});

test("keeps alerts in effect now, with subway stops without their direction", () => {
  const now = Date.parse("2026-12-12T20:00:00Z");
  const s = (iso: string) => Date.parse(iso) / 1000;
  const alerts = parseAlerts(
    {
      entity: [
        {
          id: "lucky",
          alert: {
            active_period: [{ start: s("2026-12-12T18:00:00Z"), end: s("2026-12-12T23:00:00Z") }],
            informed_entity: [{ stop_id: "127N" }, { stop_id: "127S" }, { route_id: "1" }],
            header_text: { translation: [{ text: "1 trains skip 42 St due to the\nNew Year's Eve celebration.", language: "en" }, { text: "<p>…</p>", language: "en-html" }] },
            "transit_realtime.mercury_alert": { alert_type: "Stops Skipped" },
          },
        },
        { id: "later", alert: { active_period: [{ start: s("2026-12-13T00:00:00Z") }], header_text: { translation: [{ text: "Later" }] } } },
        { id: "blank", alert: { header_text: { translation: [] } } },
      ],
    },
    now,
  );
  assert.equal(alerts.length, 1);
  assert.deepEqual(alerts[0], {
    id: "mta:lucky",
    cause: "SPECIAL_EVENT",
    effect: "Stops Skipped",
    severity: 5,
    header: "1 trains skip 42 St due to the New Year's Eve celebration.",
    label: "New Year's Eve celebration",
    stops: ["127"],
    endsAt: "2026-12-12T23:00:00.000Z",
    delayMinutes: 0,
  });
});

test("bus crowding from passenger counts, or the occupancy word", () => {
  const counted = { MonitoredCall: { Extensions: { Capacities: { EstimatedPassengerCount: 60, EstimatedPassengerCapacity: 70 } } } };
  assert.ok(Math.abs(busLoad(counted) - 1.43) < 0.01);
  assert.equal(busLoad({ Occupancy: "full" }), 2);
  assert.equal(busLoad({}), 0);
  const vehicles = parseVehicles({
    Siri: {
      ServiceDelivery: {
        VehicleMonitoringDelivery: [
          {
            VehicleActivity: [
              { MonitoredVehicleJourney: { LineRef: "MTA NYCT_M15", VehicleLocation: { Latitude: 40.75, Longitude: -73.97 }, Occupancy: "standingAvailable" } },
              { MonitoredVehicleJourney: { LineRef: "MTA NYCT_M5" } },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(vehicles, [{ route: "M15", lat: 40.75, lon: -73.97, load: 1 }]);
});

test("line colors, with dark text on the yellow lines", () => {
  assert.deepEqual(routeStyle("Q"), { name: "Q train", color: "FCCC0A", textColor: "000000" });
  assert.deepEqual(routeStyle("6X"), { name: "6 train", color: "00933C" });
  assert.equal(routeStyle("GS").name, "42 St Shuttle");
});

const station = (id: string, name: string, lat: number, lon: number): [string, SubwayStation] => [id, { id, name, lat, lon, routes: [] }];
const STATIONS = new Map([
  station("128", "34 St-Penn Station", 40.750373, -73.991057),
  station("A28", "34 St-Penn Station", 40.752287, -73.993391),
  station("235", "Atlantic Av-Barclays Ctr", 40.684359, -73.977666),
  station("142", "South Ferry", 40.702068, -74.013664),
  station("101", "Van Cortlandt Park-242 St", 40.889248, -73.898583),
]);
const NET: Network = { stations: STATIONS, stationOf, style: routeStyle };
const NOW = Date.parse("2026-12-12T23:00:00Z");
const at = (min: number) => Math.round((NOW + min * 60_000) / 1000);

test("single-seat subway rides, best per line, only when they beat walking", () => {
  const trips = [
    // Leaves Penn in 4 min: too soon for the 2-3 min walk? No: 34 St is ~1 min away, so catchable.
    { tripId: "2a", routeId: "2", stops: [{ stopId: "128S", time: at(4) }, { stopId: "235S", time: at(25) }] },
    // A later 2 train: same line, worse arrival, dropped.
    { tripId: "2b", routeId: "2", stops: [{ stopId: "128S", time: at(12) }, { stopId: "235S", time: at(33) }] },
    // Goes the wrong way: never reaches Barclays.
    { tripId: "1n", routeId: "1", stops: [{ stopId: "128N", time: at(5) }, { stopId: "101N", time: at(40) }] },
    // Already gone.
    { tripId: "3", routeId: "3", stops: [{ stopId: "128S", time: at(-1) }, { stopId: "235S", time: at(20) }] },
  ];
  const opts = rideOptions(trips, NET, { lat: 40.7505, lon: -73.9934 }, { lat: 40.6826, lon: -73.9754 }, NOW, 125);
  assert.deepEqual(
    opts.map((o) => [o.name, o.fromStop, o.toStop, o.rideMin]),
    [["2 train", "34 St-Penn Station", "Atlantic Av-Barclays Ctr", 21]],
  );
  assert.equal(rideOptions(trips, NET, { lat: 40.7505, lon: -73.9934 }, { lat: 40.6826, lon: -73.9754 }, NOW, 20).length, 0);
});

test("departures group stations that span several ids, and skip trains ending there", () => {
  const trips = [
    { tripId: "1s", routeId: "1", stops: [{ stopId: "128S", time: at(5) }, { stopId: "142S", time: at(20) }] },
    { tripId: "1s2", routeId: "1", stops: [{ stopId: "128S", time: at(5) }, { stopId: "142S", time: at(22) }] },
    { tripId: "as", routeId: "A", stops: [{ stopId: "A28S", time: at(8) }, { stopId: "142S", time: at(25) }] },
    { tripId: "end", routeId: "2", stops: [{ stopId: "235N", time: at(1) }, { stopId: "128N", time: at(6) }] },
    { tripId: "late", routeId: "1", stops: [{ stopId: "128S", time: at(90) }, { stopId: "142S", time: at(100) }] },
  ];
  const penn = { id: "A28,128", name: "34 St-Penn Station", lines: "1 2 3 A C E", lat: 0, lon: 0 };
  const out = departuresFrom(trips, NET, [penn], NOW, NOW + 30 * 60_000);
  assert.deepEqual(
    out.get("A28,128")!.map((r) => [r.name, r.headsign, r.times.length]),
    [
      ["1 train", "South Ferry", 1],
      ["A train", "South Ferry", 1],
    ],
  );
});
