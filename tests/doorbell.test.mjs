// A144 (#94): a Reolink doorbell has no event entity — its ring is the "visitor" binary sensor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { doorbells, rangAt } = await import(LIB + "doorbell.js");

const ev = (state) => ({ state, attributes: { device_class: "doorbell" } });
const bs = (state, last_changed) => ({ state, last_changed, attributes: {} });

const reolink = ({ platform = "reolink", key = "visitor", state = "off", disabled_by = null } = {}) =>
  fakeHass({
    devices: { bell: { name: "Front door" } },
    entities: {
      "binary_sensor.front_door_visitor": { device_id: "bell", platform, translation_key: key, disabled_by },
      "camera.front_door": { device_id: "bell", platform },
    },
    states: {
      "binary_sensor.front_door_visitor": bs(state, "2026-12-02T20:00:00+00:00"),
      "camera.front_door": { state: "idle", attributes: {} },
    },
  });

test("a Reolink visitor sensor counts as a doorbell", () => {
  assert.deepEqual(doorbells(reolink()), ["binary_sensor.front_door_visitor"]);
});

test("the same key from another integration does not", () => {
  assert.deepEqual(doorbells(reolink({ platform: "some_other" })), []);
  assert.deepEqual(doorbells(reolink({ key: "person" })), []);
});

test("a disabled visitor sensor is not a doorbell", () => {
  assert.deepEqual(doorbells(reolink({ disabled_by: "integration" })), []);
});

test("an event doorbell is found as before, and only once", () => {
  const hass = fakeHass({
    entities: { "binary_sensor.front_door_visitor": { device_id: "bell", platform: "reolink", translation_key: "visitor" } },
    states: { "event.chime": ev("2026-12-02T20:00:00+00:00"), "binary_sensor.front_door_visitor": bs("off", "2026-12-02T19:00:00+00:00") },
  });
  assert.deepEqual(doorbells(hass).sort(), ["binary_sensor.front_door_visitor", "event.chime"]);
});

test("a binary doorbell rings on off to on, and stays quiet on on to off", () => {
  const id = "binary_sensor.front_door_visitor";
  const when = "2026-12-02T20:00:00+00:00";
  assert.equal(rangAt(id, bs("on", when), "off"), Date.parse(when));
  // Going off again is the all-clear, not a second ring.
  assert.equal(rangAt(id, bs("off", when), "on"), null);
  // Nothing changed, nothing known, nothing there.
  assert.equal(rangAt(id, bs("on", when), "on"), null);
  assert.equal(rangAt(id, bs("on", when), undefined), null);
  assert.equal(rangAt(id, bs("unavailable", when), "on"), null);
  assert.equal(rangAt(id, bs("on", when), "unavailable"), Date.parse(when));
});

test("an event doorbell still rings by the time in its state", () => {
  const when = "2026-12-02T20:00:00+00:00";
  assert.equal(rangAt("event.chime", ev(when), "2026-12-02T18:00:00+00:00"), Date.parse(when));
  // A state that is no date at all must not count as a ring (it used to, as NaN).
  assert.equal(rangAt("event.chime", ev("on"), "off"), null);
});
test("A325: the open button offers scripts and any button, but picks only the bell's own by itself (#238)", async () => {
  const { openers, autoOpener, pressOpener } = await import(LIB + "doorbell.js");
  const st = (friendly_name, a = {}) => ({ state: "x", attributes: { friendly_name, ...a } });
  const hass = {
    entities: { "event.bell": { device_id: "bell" }, "button.bell_relay_1": { device_id: "bell" }, "button.bell_reset_favourites": { device_id: "bell" }, "button.other_restart": { device_id: "o", entity_category: "config" }, "button.other_push": { device_id: "o" }, "cover.gate": { area_id: "yard" } },
    devices: {}, areas: {},
    states: { "event.bell": st("Bell"), "script.open_door": st("Open the door"), "input_button.buzz": st("Buzz"), "button.other_push": st("Push"), "button.other_restart": st("Restart"), "button.bell_relay_1": st("Relay 1"),
      "button.bell_reset_favourites": st("Reset favourites"), "lock.front": st("Front"), "cover.gate": st("Gate", { device_class: "gate" }), "cover.blind": st("Blind", { device_class: "shutter" }) },
  };
  assert.deepEqual(openers(hass), ["lock.front", "cover.gate", "input_button.buzz", "button.other_push", "button.bell_relay_1", "button.bell_reset_favourites", "script.open_door"]);
  assert.equal(autoOpener(hass, "event.bell"), "button.bell_relay_1");
  delete hass.states["button.bell_relay_1"];
  assert.equal(autoOpener(hass, "event.bell"), null, "never a script or someone else's button");
  hass.entities["event.bell"].area_id = "yard";
  assert.equal(autoOpener(hass, "event.bell"), "cover.gate");
  const calls = [];
  hass.callService = (...a) => calls.push(a);
  for (const id of ["cover.gate", "lock.front", "button.a", "input_button.b", "script.c", "light.d"]) pressOpener(hass, id);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(".")), ["cover.open_cover", "lock.unlock", "button.press", "input_button.press", "script.turn_on"]);
  assert.deepEqual(calls[4][2], { entity_id: "script.c" });
});
