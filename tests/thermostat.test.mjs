// The thermostat popup: which humidity it shows, and where that comes from (#106).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { climateHumidity } = await import(LIB + "climate.js");

const hum = (v) => ({ state: String(v), attributes: { device_class: "humidity" } });

const house = () => fakeHass({
  states: {
    "climate.living": { state: "heat", attributes: { current_humidity: 77 } },
    "sensor.living_hum": hum(64),
    "sensor.wall_hum": hum(72),
    "climate.bath": { state: "heat", attributes: { current_humidity: 55 } },
    "climate.hall": { state: "heat", attributes: {} },
  },
  devices: { d_knx: {} },
  entities: {
    "climate.living": { device_id: "d_knx" },
    "sensor.wall_hum": { device_id: "d_knx" },
  },
});

test("A157: the room's own sensor first, then one on the thermostat, its own number last (#106)", () => {
  const hass = house();
  // The room has its own sensor: that is what the room popup shows, so the thermostat shows it too.
  assert.deepEqual(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living"),
    { value: 64, id: "sensor.living_hum", from: "room" });
  // No room sensor: a humidity sensor on the thermostat's own device comes next.
  assert.deepEqual(climateHumidity(hass, {}, "climate.living"),
    { value: 72, id: "sensor.wall_hum", from: "device" });
  // Neither: the thermostat's own number, which is what it used to show first — and which read 77 %
  // at the wall while the room sensor said 64 % in the middle of the room.
  assert.deepEqual(climateHumidity(hass, {}, "climate.bath"), { value: 55, id: null, from: "climate" });
  // Nothing anywhere: nothing to show, rather than a number that is not a reading.
  assert.deepEqual(climateHumidity(hass, {}, "climate.hall"), { value: null, id: null, from: null });
  assert.deepEqual(climateHumidity(hass, null, "climate.gone"), { value: null, id: null, from: null });
});

test("A157: a sensor that says nothing usable is passed over (#106)", () => {
  for (const bad of ["unavailable", "unknown", "", 130, -5]) {
    const hass = house();
    hass.states["sensor.living_hum"] = hum(bad);
    assert.equal(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living").from, "device", String(bad));
  }
  // And with nothing else around, down to the thermostat's own number.
  const hass = house();
  hass.states["sensor.living_hum"] = hum("unavailable");
  delete hass.entities["sensor.wall_hum"];
  assert.equal(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living").from, "climate");
});
