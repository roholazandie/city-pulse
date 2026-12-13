import assert from "node:assert/strict";
import { test } from "node:test";
import { fromOpenMeteo, wmoText } from "./weather";

test("an Open-Meteo forecast becomes now, today and tomorrow", () => {
  const periods = fromOpenMeteo(
    {
      current: { temperature_2m: 6.6, weather_code: 3 },
      daily: {
        weather_code: [61, 1],
        temperature_2m_max: [8.2, 10.4],
        temperature_2m_min: [2.4, 1.6],
        precipitation_probability_max: [70, 10],
      },
    },
    "C",
  );
  assert.deepEqual(
    periods.map((p) => [p.name, p.temperature, p.unit, p.short]),
    [
      ["Now", 7, "C", "Overcast"],
      ["Today", 8, "C", "Rain"],
      ["Tomorrow", 10, "C", "Mostly clear"],
    ],
  );
  assert.equal(periods[0].detail, "Today: Rain, high 8°, low 2°, 70% chance of rain. Tomorrow: Mostly clear, high 10°, low 2°.");
  assert.equal(wmoText(42), "Mixed");
});
