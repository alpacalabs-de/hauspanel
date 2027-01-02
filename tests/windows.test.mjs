// A window that knows it is tilted: who speaks for it, and how the views count it (#95).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { windowState, windowsOf, windowCounts, windowAjar, isWindowSensor, isWindowEnum, windowIcon } = await import(LIB + "windows.js");

const contact = (state) => ({ state, attributes: { device_class: "window" } });
const ENUM = ["closed", "tilted", "open"];

test("a plain window contact works exactly as before: on is open, off is closed", () => {
  const hass = fakeHass({
    states: {
      "binary_sensor.living_window": contact("on"),
      "binary_sensor.kitchen_window": contact("off"),
      "binary_sensor.hall_opening": { state: "on", attributes: { device_class: "opening" } },
      "binary_sensor.front_door": { state: "on", attributes: { device_class: "door" } },
      "sensor.outside_temp": { state: "7.4", attributes: { device_class: "temperature" } },
    },
  });
  assert.equal(windowState(hass, "binary_sensor.living_window"), "open");
  assert.equal(windowState(hass, "binary_sensor.kitchen_window"), "closed");
  assert.equal(windowState(hass, "binary_sensor.hall_opening"), "open");
  assert.equal(windowState(hass, "binary_sensor.front_door"), null, "a door is no window");
  assert.equal(windowState(hass, "sensor.outside_temp"), null);
  assert.equal(windowState(hass, "binary_sensor.nope"), null);
  assert.equal(windowState(hass, undefined), null);
  // Three windows, nothing tilted: the counting is the old counting.
  const c = windowCounts(hass);
  assert.deepEqual([c.open, c.tilted, c.closed], [2, 0, 1]);
});

test("a state sensor on the same device speaks for its contacts, so the window stands there once", () => {
  const hass = fakeHass({
    states: {
      // KNX: two contacts on one device plus a template sensor that says which it is.
      "binary_sensor.living_window_tilted": contact("on"),
      "binary_sensor.living_window_open": contact("off"),
      "sensor.living_window_state": { state: "tilted" },
      "binary_sensor.kitchen_window": contact("on"),
    },
    devices: { d_living: { area_id: "living" }, d_kitchen: { area_id: "kitchen" } },
    entities: {
      "binary_sensor.living_window_tilted": { device_id: "d_living" },
      "binary_sensor.living_window_open": { device_id: "d_living" },
      "sensor.living_window_state": { device_id: "d_living" },
      "binary_sensor.kitchen_window": { device_id: "d_kitchen" },
    },
  });
  assert.equal(isWindowSensor(hass, "sensor.living_window_state"), true);
  assert.equal(windowState(hass, "sensor.living_window_state"), "tilted");

  const list = windowsOf(hass);
  assert.deepEqual(list.map((w) => w.id).sort(), ["binary_sensor.kitchen_window", "sensor.living_window_state"]);
  const win = list.find((w) => w.id === "sensor.living_window_state");
  assert.deepEqual(win.speaks.sort(), ["binary_sensor.living_window_open", "binary_sensor.living_window_tilted"]);
  // One open, one tilted — not three open, which is what the contacts alone would have said.
  const c = windowCounts(hass);
  assert.deepEqual([c.open, c.tilted], [1, 1]);
});

test("a sensor with closed, tilted and open as its options is a window on its own", () => {
  const hass = fakeHass({
    states: {
      "sensor.bath_window": { state: "open", attributes: { options: ENUM } },
      "sensor.shed_window": { state: "closed", attributes: { options: ["Closed", "Tilted", "Open"] } },
      "sensor.washer_state": { state: "open", attributes: { options: ["open", "closed", "running", "done"] } },
      "sensor.lid": { state: "open", attributes: { options: ["open", "closed"] } },
    },
  });
  assert.equal(isWindowEnum(hass, "sensor.bath_window"), true);
  assert.equal(isWindowEnum(hass, "sensor.shed_window"), true, "upper case options count too");
  assert.equal(isWindowEnum(hass, "sensor.washer_state"), false, "four options: not a window");
  assert.equal(isWindowEnum(hass, "sensor.lid"), false, "two options: not a window");
  assert.equal(windowState(hass, "sensor.bath_window"), "open");
  assert.equal(windowState(hass, "sensor.shed_window"), "closed");
  assert.equal(windowState(hass, "sensor.washer_state"), null);
  assert.deepEqual(windowsOf(hass).map((w) => w.id).sort(), ["sensor.bath_window", "sensor.shed_window"]);
});

test("the state is read whatever the case, as Homematic writes it", () => {
  const hass = fakeHass({
    states: {
      "binary_sensor.living_window": contact("off"),
      "sensor.living_window_state": { state: "TILTED" },
      "sensor.bath_window_state": { state: "Open", attributes: { options: ENUM } },
    },
    devices: { d_living: {} },
    entities: {
      "binary_sensor.living_window": { device_id: "d_living" },
      "sensor.living_window_state": { device_id: "d_living" },
    },
  });
  assert.equal(windowState(hass, "sensor.living_window_state"), "tilted");
  assert.equal(windowState(hass, "sensor.bath_window_state"), "open");
});

test("a sensor that says nothing right now leaves the contacts to speak again", () => {
  const mk = (state) => fakeHass({
    states: {
      "binary_sensor.living_window": contact("on"),
      "sensor.living_window_state": { state },
    },
    devices: { d_living: {} },
    entities: {
      "binary_sensor.living_window": { device_id: "d_living" },
      "sensor.living_window_state": { device_id: "d_living" },
    },
  });
  for (const bad of ["unavailable", "unknown", "", "ajar"]) {
    const hass = mk(bad);
    assert.equal(windowState(hass, "sensor.living_window_state"), null, bad);
    // The window is still there, through its contact, and still counts as open.
    assert.deepEqual(windowsOf(hass).map((w) => w.id), ["binary_sensor.living_window"], bad);
    assert.equal(windowCounts(hass).open, 1, bad);
  }
});

test("a gate or a valve that reports open and closed stays what it is", () => {
  const hass = fakeHass({
    states: {
      // No window contact on this device and no options: the bare value must not make it a window.
      "cover.garage": { state: "open", attributes: { device_class: "garage" } },
      "sensor.garage_state": { state: "open" },
      "sensor.heating_valve": { state: "closed" },
      "binary_sensor.garage_door": { state: "on", attributes: { device_class: "garage_door" } },
    },
    devices: { d_garage: {} },
    entities: {
      "sensor.garage_state": { device_id: "d_garage" },
      "binary_sensor.garage_door": { device_id: "d_garage" },
    },
  });
  assert.equal(isWindowSensor(hass, "sensor.garage_state"), false, "a garage door contact is no window contact");
  assert.equal(windowState(hass, "sensor.garage_state"), null);
  assert.equal(windowState(hass, "sensor.heating_valve"), null);
  assert.equal(windowState(hass, "cover.garage"), null);
  assert.deepEqual(windowsOf(hass), []);
});

test("the caller's own filter decides, and a speaking sensor passes with its contacts", () => {
  const hass = fakeHass({
    states: {
      "binary_sensor.living_window": contact("off"),
      "sensor.living_window_state": { state: "tilted" },
      "binary_sensor.shed_window": contact("on"),
    },
    devices: { d_living: {} },
    entities: {
      "binary_sensor.living_window": { device_id: "d_living" },
      "sensor.living_window_state": { device_id: "d_living" },
    },
  });
  // The sensor itself is in no room; its contact is. Asking for the room must still find the window.
  const inLiving = (id) => id === "binary_sensor.living_window";
  assert.deepEqual(windowsOf(hass, inLiving).map((w) => w.id), ["sensor.living_window_state"]);
  // A filter that takes neither leaves the window out.
  assert.deepEqual(windowsOf(hass, (id) => id === "binary_sensor.shed_window").map((w) => w.id), ["binary_sensor.shed_window"]);
  assert.deepEqual(windowsOf(hass, () => false), []);
});

test("airing and the heating notice count a tilted window as open, the icon tells them apart", () => {
  assert.equal(windowAjar("open"), true);
  assert.equal(windowAjar("tilted"), true);
  assert.equal(windowAjar("closed"), false);
  assert.equal(windowAjar(null), false);
  assert.notEqual(windowIcon("tilted"), windowIcon("open"));
  assert.notEqual(windowIcon("tilted"), windowIcon("closed"));
});

test("security popup and room page count tilted windows apart from open ones (#95)", async () => {
  const { openCountText } = await import(LIB + "overviews.js");
  const { roomWindowChip } = await import(LIB + "layouts.js");
  const { t } = await import(LIB + "i18n.js");
  assert.equal(openCountText(2, 0), t("n_open", { n: 2 }));
  assert.equal(openCountText(2, 1), t("n_open_tilted", { n: 1, k: 1 }));
  assert.equal(openCountText(1, 1), t("n_tilted", { n: 1 }));
  const hass = fakeHass({ states: {
    "binary_sensor.bath_window": { state: "off", attributes: { device_class: "window" } },
    "binary_sensor.kitchen_window": { state: "on", attributes: { device_class: "window" } },
  } });
  assert.equal(roomWindowChip(hass, ["binary_sensor.bath_window"]), null, "all closed: no chip");
  const chip = roomWindowChip(hass, ["binary_sensor.bath_window", "binary_sensor.kitchen_window"]);
  assert.deepEqual([chip[0], chip[2]], [windowIcon("open"), "warn"]);
  assert.equal(chip[1], t("th_n_open", { n: 1 }));
});
test("A311: a laptop lid from the Companion app and diagnostic contacts are no windows (#223)", async () => {
  const { isWindowContact, windowsOf: all, contactDevices } = await import(LIB + "windows.js");
  const on = { state: "on", attributes: { device_class: "opening" } };
  const hass = { states: { "binary_sensor.lid": on, "binary_sensor.diag": on, "binary_sensor.browser": on, "binary_sensor.window": on },
    entities: { "binary_sensor.lid": { platform: "mobile_app", device_id: "l" }, "binary_sensor.diag": { platform: "zha", entity_category: "diagnostic" },
      "binary_sensor.browser": { platform: "browser_mod" }, "binary_sensor.window": { platform: "zha", device_id: "w" } } };
  assert.deepEqual(Object.keys(hass.states).filter((id) => isWindowContact(hass, id)), ["binary_sensor.window"]);
  assert.deepEqual(all(hass).map((w) => w.id), ["binary_sensor.window"]);
  assert.deepEqual([...contactDevices(hass)], ["w"]);
});
