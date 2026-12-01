// Fuel prices from Tankerkönig (#68): stations from the registry, the cheapest open one, the choice of stations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { fuelStations, fuelPrefs, cheapestFuel, pickedStations, fuelChipText, fuelPrice } = await import(LIB + "fuel.js");
const { buildModel } = await import(LIB + "model.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");
const { CAT_DEFAULTS, CAT_ORDER } = await import(LIB + "layouts.js");

const station = (dev, prices, open = "on", platform = "tankerkoenig") => {
  const states = {};
  const entities = {};
  for (const [k, v] of Object.entries(prices)) {
    states[`sensor.${dev}_${k}`] = { state: String(v), attributes: { unit_of_measurement: "€" } };
    entities[`sensor.${dev}_${k}`] = { device_id: dev, platform, translation_key: k };
  }
  states[`binary_sensor.${dev}_status`] = { state: open, attributes: { device_class: "opening" } };
  entities[`binary_sensor.${dev}_status`] = { device_id: dev, platform, translation_key: "status" };
  return { states, entities };
};
const house = (...parts) => {
  const hass = fakeHass({
    states: Object.assign({}, ...parts.map((p) => p.states)),
    entities: Object.assign({}, ...parts.map((p) => p.entities)),
    devices: { aral: { name: "ARAL Hauptstr. 1" }, shell: { name: "Shell Ring 5" }, jet: { name: "JET Weg 2", name_by_user: "JET" }, other: { name: "Other" } },
  });
  return hass;
};

test("stations come from the registry, one per device, with their prices and open sensor", () => {
  const hass = house(station("aral", { e5: 1.799, e10: 1.739, diesel: 1.659 }), station("jet", { e10: 1.719 }), station("other", { e10: 1.5 }, "on", "some_other"));
  const list = fuelStations(hass);
  assert.deepEqual(list.map((s) => s.name), ["ARAL Hauptstr. 1", "JET"]);
  assert.deepEqual(list[0].prices, { e5: "sensor.aral_e5", e10: "sensor.aral_e10", diesel: "sensor.aral_diesel" });
  assert.equal(list[0].open, "binary_sensor.aral_status");
});

test("the cheapest open station; closed and unavailable ones do not count", () => {
  const hass = house(station("aral", { e10: 1.739 }), station("jet", { e10: 1.699 }, "off"), station("shell", { e10: 1.749 }));
  const all = fuelStations(hass);
  assert.deepEqual(cheapestFuel(hass, all, "e10"), { dev: "aral", name: "ARAL Hauptstr. 1", price: 1.739 });
  hass.states["sensor.aral_e10"].state = "unavailable";
  assert.equal(fuelPrice(hass, "sensor.aral_e10"), null);
  assert.equal(cheapestFuel(hass, all, "e10").dev, "shell");
  // No price of that fuel anywhere, or everything closed: nothing.
  assert.equal(cheapestFuel(hass, all, "diesel"), null);
  hass.states["binary_sensor.shell_status"].state = "off";
  assert.equal(cheapestFuel(hass, all, "e10"), null);
  assert.ok(fuelChipText(hass, fuelPrefs({})).length > 0);
});

test("the choice of fuel and stations; E10 and all stations by default; a chip that starts off", () => {
  const hass = house(station("aral", { e5: 1.8, e10: 1.7 }), station("shell", { e5: 1.75, e10: 1.69 }));
  assert.deepEqual(fuelPrefs({}), { kind: "e10", stations: null });
  assert.deepEqual(fuelPrefs({ fuel: { kind: "diesel", stations: [] } }), { kind: "diesel", stations: null });
  assert.equal(fuelPrefs({ fuel: { kind: "lpg" } }).kind, "e10");
  const p = fuelPrefs({ fuel: { kind: "e5", stations: ["aral"] } });
  assert.deepEqual(pickedStations(hass, p).map((s) => s.dev), ["aral"]);
  assert.equal(cheapestFuel(hass, pickedStations(hass, p), p.kind).price, 1.8);
  assert.ok(HOUSE_KEYS.includes("fuel"));
  assert.equal(CAT_DEFAULTS.fuel, false);
  assert.ok(CAT_ORDER.includes("fuel"));
});

test("a station's open sensor is not a door in the security list", () => {
  const hass = house(station("aral", { e10: 1.7 }));
  hass.states["binary_sensor.door"] = { state: "on", attributes: { device_class: "door" } };
  hass.entities["binary_sensor.door"] = { device_id: "d", platform: "zha" };
  const m = buildModel(hass);
  assert.ok(m.security.includes("binary_sensor.door"));
  assert.ok(!m.security.includes("binary_sensor.aral_status"));
});
