// Window open while the heating runs: which rooms, and what counts as heating.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { windowHeatRooms, isHeating } = await import(LIB + "notices.js");

const heat = (action, extra = {}) => ({ state: "heat", attributes: { hvac_action: action, ...extra } });

test("heating means hvac_action heating, or heat mode below the target when there is no action", () => {
  assert.equal(isHeating(heat("heating")), true);
  assert.equal(isHeating(heat("preheating")), true);
  assert.equal(isHeating(heat("idle")), false);
  assert.equal(isHeating({ state: "off", attributes: { hvac_action: "heating" } }), false);
  assert.equal(isHeating({ state: "heat", attributes: { current_temperature: 19, temperature: 21 } }), true);
  assert.equal(isHeating({ state: "heat", attributes: { current_temperature: 22, temperature: 21 } }), false);
  assert.equal(isHeating({ state: "auto", attributes: { current_temperature: 19, temperature: 21 } }), false, "auto without an action: unknown, so no");
});

test("a room shows when one of its windows is open and its heating runs", () => {
  const hass = fakeHass({
    states: {
      "binary_sensor.living_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.living_door": { state: "on", attributes: { device_class: "door" } },
      "binary_sensor.bath_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.kitchen_window": { state: "off", attributes: { device_class: "window" } },
      "binary_sensor.hidden_window": { state: "on", attributes: { device_class: "opening" } },
      "climate.living": heat("heating"),
      "climate.bath": heat("idle"),
      "climate.kitchen": heat("heating"),
      "climate.hidden": heat("heating"),
    },
    devices: { d_bath: { area_id: "bath" } },
    entities: {
      "binary_sensor.living_window": { area_id: "living" },
      "binary_sensor.living_door": { area_id: "living" },
      "climate.living": { area_id: "living" },
      "binary_sensor.bath_window": { device_id: "d_bath" },
      "climate.bath": { device_id: "d_bath" },
      "binary_sensor.kitchen_window": { area_id: "kitchen" },
      "climate.kitchen": { area_id: "kitchen" },
      "binary_sensor.hidden_window": { area_id: "attic", hidden: true },
      "climate.hidden": { area_id: "attic" },
    },
  });
  const rooms = windowHeatRooms(hass);
  assert.deepEqual(rooms.map((r) => r.area), ["living"], "bath doesn't heat, kitchen window is shut, the attic window is hidden");
  assert.deepEqual(rooms[0].windows, ["binary_sensor.living_window"], "doors don't count");
  assert.deepEqual(rooms[0].climates, ["climate.living"]);
});

// --- A145 (#95): a window that knows it is tilted -----------------------------------------------
test("A145: a tilted window counts as open while the heating runs, and counts once (#95)", () => {
  const mk = (state) => fakeHass({
    states: {
      // One window, three entities: two contacts and the sensor that says which state it is in.
      "binary_sensor.living_window_tilt": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.living_window_full": { state: "off", attributes: { device_class: "window" } },
      "sensor.living_window_state": { state },
      "climate.living": heat("heating"),
    },
    devices: { d_win: { area_id: "living" }, d_cl: { area_id: "living" } },
    entities: {
      "binary_sensor.living_window_tilt": { device_id: "d_win" },
      "binary_sensor.living_window_full": { device_id: "d_win" },
      "sensor.living_window_state": { device_id: "d_win" },
      "climate.living": { device_id: "d_cl" },
    },
    areas: { living: { name: "Living room" } },
  });
  // Tilted: the heat still goes out, so the room is listed — once, through its state sensor.
  const tilted = windowHeatRooms(mk("tilted"));
  assert.equal(tilted.length, 1);
  assert.deepEqual(tilted[0].windows, ["sensor.living_window_state"], "one window, not two contacts");
  // Wide open: listed as well.
  assert.equal(windowHeatRooms(mk("open")).length, 1);
  // Shut: nothing to say, even though one contact is still on (the contacts alone used to decide).
  assert.deepEqual(windowHeatRooms(mk("closed")), []);
});
test("A311: an open laptop in a heated room raises no notice (#223)", () => {
  const make = (platform) => fakeHass({
    areas: { office: { area_id: "office", name: "Office" } },
    entities: { "binary_sensor.lid": { area_id: "office", platform }, "climate.office": { area_id: "office" } },
    states: { "binary_sensor.lid": { state: "on", attributes: { device_class: "opening" } }, "climate.office": { state: "heat", attributes: { hvac_action: "heating" } } },
  });
  assert.equal(windowHeatRooms(make("mobile_app")).length, 0);
  assert.equal(windowHeatRooms(make("zha")).length, 1);
});
