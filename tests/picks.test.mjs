// Picking the right sensors and cameras: meter totals, own energy picks, second camera streams.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { meterSensors } = await import(LIB + "usage.js");
const { devIndex, devEntities } = await import(LIB + "util.js");
const { withEnergyPicks } = await import(LIB + "energy.js");
const { extraCameras } = await import(LIB + "securityview.js");

test("a three-phase meter gives its total, not phase A", () => {
  const p = (n) => ({ state: "100", attributes: { device_class: "power", friendly_name: n } });
  const hass = fakeHass({
    states: { "sensor.em_phase_a_power": p("EM Phase A power"), "sensor.em_phase_b_power": p("EM Phase B power"), "sensor.em_total_power": p("EM Total power"), "sensor.em_energy": { state: "5", attributes: { device_class: "energy" } } },
    entities: { "sensor.em_phase_a_power": { device_id: "em" }, "sensor.em_phase_b_power": { device_id: "em" }, "sensor.em_total_power": { device_id: "em" }, "sensor.em_energy": { device_id: "em" } },
  });
  assert.equal(meterSensors(hass, "sensor.em_energy").power, "sensor.em_total_power");
});

test("the device index lists every device's entities, and the sensors come out the same with it", () => {
  const p = (n) => ({ state: "100", attributes: { device_class: "power", friendly_name: n } });
  const hass = fakeHass({
    states: { "sensor.em_phase_a_power": p("EM Phase A power"), "sensor.em_total_power": p("EM Total power"), "sensor.em_energy": { state: "5", attributes: { device_class: "energy" } }, "switch.lamp": "on" },
    entities: {
      "sensor.em_phase_a_power": { device_id: "em" }, "sensor.em_total_power": { device_id: "em" }, "sensor.em_energy": { device_id: "em" },
      "switch.lamp": { device_id: "lamp" }, "sensor.loose": {},
    },
  });
  const idx = devIndex(hass);
  assert.deepEqual([...idx.keys()].sort(), ["em", "lamp"], "an entity without a device is in no list");
  assert.deepEqual(idx.get("em").map((e) => e.entity_id).sort(), ["sensor.em_energy", "sensor.em_phase_a_power", "sensor.em_total_power"]);
  // With and without an index, and for a device nobody knows.
  assert.deepEqual(devEntities(hass, "lamp", idx).map((e) => e.entity_id), ["switch.lamp"]);
  assert.deepEqual(devEntities(hass, "lamp").map((e) => e.entity_id), ["switch.lamp"]);
  assert.deepEqual(devEntities(hass, "nothing", idx), []);
  assert.deepEqual(devEntities(hass, null, idx), []);
  // The answer is the same either way (the index only saves the walk through the registry).
  assert.deepEqual(meterSensors(hass, "sensor.em_energy", idx), meterSensors(hass, "sensor.em_energy"));
  assert.equal(meterSensors(hass, "sensor.em_energy", idx).power, "sensor.em_total_power");
});

test("own energy picks replace the power sensors, and a device can be left out", () => {
  const raw = {
    energy_sources: [{ type: "grid", stat_rate: "sensor.wrong", power_config: { stat_rate: "sensor.wrong" } }, { type: "solar", stat_energy_from: "sensor.pv_kwh" }],
    device_consumption: [{ stat_consumption: "sensor.washer_kwh" }, { stat_consumption: "sensor.tv_kwh", stat_rate: "sensor.tv_w" }],
  };
  const out = withEnergyPicks(raw, { grid: "sensor.house_w", solar: "sensor.pv_w", devices: { "sensor.washer_kwh": "sensor.washer_w", "sensor.tv_kwh": "none" } });
  assert.equal(out.energy_sources[0].stat_rate, "sensor.house_w");
  assert.equal(out.energy_sources[0].power_config.stat_rate, "sensor.house_w");
  assert.equal(out.energy_sources[1].stat_rate, "sensor.pv_w");
  assert.deepEqual(out.device_consumption, [{ stat_consumption: "sensor.washer_kwh", stat_rate: "sensor.washer_w" }]);
  assert.equal(raw.energy_sources[0].stat_rate, "sensor.wrong", "Home Assistant's settings stay as they are");
  assert.equal(withEnergyPicks(raw, null), raw, "no picks, nothing changes");
});

test("second streams and still pictures are extra, a camera of its own is not", () => {
  const cam = (n) => ({ state: "idle", attributes: { friendly_name: n } });
  const hass = fakeHass({
    states: {
      "camera.drive_clear": cam("Drive Clear"), "camera.drive_fluent": cam("Drive Fluent"),
      "camera.yard_high": cam("Yard High"), "camera.yard_low": cam("Yard Low"),
      "camera.garden": cam("Garden"), "camera.garden_person": cam("Garden person"),
      "camera.nvr_1": cam("NVR 1"), "camera.nvr_2": cam("NVR 2"),
      "camera.lonely_sub": cam("Lonely sub"),
    },
    entities: {
      "camera.drive_clear": { device_id: "d" }, "camera.drive_fluent": { device_id: "d" },
      "camera.yard_high": { device_id: "y" }, "camera.yard_low": { device_id: "y" },
      "camera.garden": { device_id: "g" }, "camera.nvr_1": { device_id: "n" }, "camera.nvr_2": { device_id: "n" },
      "camera.lonely_sub": { device_id: "l" },
    },
  });
  const extra = extraCameras(hass, Object.keys(hass.states));
  assert.deepEqual([...extra].sort(), ["camera.drive_fluent", "camera.garden_person", "camera.yard_low"]);
});

// Tuya Local (make-all) files a socket's power under Diagnostic: used when the device has no other.
test("a power sensor under Diagnostic counts when the device has no other; config and hidden never", () => {
  const w = (v) => ({ state: String(v), attributes: { device_class: "power", unit_of_measurement: "W" } });
  const kwh = (v) => ({ state: String(v), attributes: { device_class: "energy", unit_of_measurement: "kWh" } });
  const house = (extra = {}, extraStates = {}) => fakeHass({
    states: { "switch.plug": "on", "sensor.plug_power": w(42), "sensor.plug_energy": kwh(3.1), ...extraStates },
    entities: {
      "switch.plug": { device_id: "plug" },
      "sensor.plug_power": { device_id: "plug", entity_category: "diagnostic" },
      "sensor.plug_energy": { device_id: "plug" },
      ...extra,
    },
  });
  // Only the diagnostic one: it is taken.
  assert.deepEqual(meterSensors(house(), "switch.plug"), { power: "sensor.plug_power", energy: "sensor.plug_energy" });
  // One without a category as well: that one wins, whatever the order.
  const both = house({ "sensor.plug_current_power": { device_id: "plug" } }, { "sensor.plug_current_power": w(40) });
  assert.equal(meterSensors(both, "switch.plug").power, "sensor.plug_current_power");
  // Configuration never counts.
  const cfg = house({ "sensor.plug_power": { device_id: "plug", entity_category: "config" } });
  assert.equal(meterSensors(cfg, "switch.plug").power, null);
  // Hidden never counts, under Diagnostic either.
  const hid = house({ "sensor.plug_power": { device_id: "plug", entity_category: "diagnostic", hidden: true } });
  assert.equal(meterSensors(hid, "switch.plug").power, null);
  // An energy sensor under Diagnostic too.
  const en = house({ "sensor.plug_energy": { device_id: "plug", entity_category: "diagnostic" } });
  assert.equal(meterSensors(en, "switch.plug").energy, "sensor.plug_energy");
});
