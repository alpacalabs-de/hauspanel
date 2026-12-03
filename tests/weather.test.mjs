// The heads-up in Leaving home and Good night: open windows and rain, a storm or frost coming.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { weatherWarning, openWindows, Weather, ownTemp, tempSensors } = await import(LIB + "weather.js");

const hours = (list) => list.map((x, i) => ({ datetime: new Date(Date.now() + i * 3600e3).toISOString(), temperature: 10, precipitation_probability: 0, condition: "cloudy", ...x }));
const ctx = (windowOpen, hourly, unit) => ({
  hass: fakeHass({ unit, states: {
    "binary_sensor.kitchen_window": { state: windowOpen ? "on" : "off", attributes: { device_class: "window" } },
    "binary_sensor.front_door": { state: "on", attributes: { device_class: "door" } },
  } }),
  weather: { hourly },
});

test("only windows count, not doors", () => {
  assert.deepEqual(openWindows(ctx(true, []).hass), ["binary_sensor.kitchen_window"]);
  assert.deepEqual(openWindows(ctx(false, []).hass), []);
});

test("no open window, no warning", () => {
  assert.equal(weatherWarning(ctx(false, hours([{ precipitation_probability: 90 }]))), null);
});

test("rain coming: a likely shower or a rainy hour", () => {
  assert.match(weatherWarning(ctx(true, hours([{}, { precipitation_probability: 70 }]))).text, /Rain/);
  assert.match(weatherWarning(ctx(true, hours([{}, {}, { condition: "pouring" }]))).text, /Rain/);
  assert.equal(weatherWarning(ctx(true, hours([{ precipitation_probability: 40 }]))), null, "40 % is not enough");
});

test("a thunderstorm comes before rain", () => {
  const w = weatherWarning(ctx(true, hours([{ precipitation_probability: 80 }, { condition: "lightning-rainy" }])));
  assert.match(w.text, /Thunderstorm/);
});

test("frost below 0 °C, or 32 °F", () => {
  assert.match(weatherWarning(ctx(true, hours([{}, { temperature: -1 }]))).text, /Frost/);
  assert.equal(weatherWarning(ctx(true, hours([{ temperature: 1 }]))), null);
  assert.match(weatherWarning(ctx(true, hours([{ temperature: 30 }]), "°F")).text, /Frost/);
  assert.equal(weatherWarning(ctx(true, hours([{ temperature: 40 }]), "°F")), null);
});

test("only the next 12 hours count", () => {
  const later = hours(Array.from({ length: 20 }, (_, i) => (i === 15 ? { precipitation_probability: 95 } : {})));
  assert.equal(weatherWarning(ctx(true, later)), null);
});

test("the number of open windows is in the text", () => {
  assert.match(weatherWarning(ctx(true, hours([{ precipitation_probability: 90 }]))).text, /: 1$/);
});

// An own temperature sensor for the weather on top: it replaces the temperature only, and only while it has a reading.
const wx = (states, weatherTemp, entities = {}) => {
  const hass = fakeHass({ states: { "weather.home": { state: "rainy", attributes: { temperature: 7.4, temperature_unit: "°C", humidity: 80, friendly_name: "Home" } }, ...states }, entities });
  const w = new Weather({ hass, settings: { s: { weather: null, weatherTemp } }, model: { weather: ["weather.home"] } }, () => {});
  w.daily = [{ temperature: 9, templow: 2, condition: "rainy" }];
  return w;
};
const outside = (state) => ({ "sensor.garden_temperature": { state, attributes: { device_class: "temperature", unit_of_measurement: "°C", friendly_name: "Garden temperature" } } });

test("own temperature sensor: replaces the weather's temperature only", () => {
  const plain = wx(outside("3.2"), null).current();
  assert.equal(plain.temperature, 7.4, "nothing picked: the weather's");
  const own = wx(outside("3.2"), "sensor.garden_temperature").current();
  assert.equal(own.temperature, 3.2);
  assert.equal(own.unit, "°C");
  assert.deepEqual([own.condition, own.high, own.low, own.humidity], ["rainy", 9, 2, 80], "icon, high, low and the rest stay with the weather");
});

test("own temperature sensor: unavailable, unknown or gone falls back to the weather", () => {
  for (const s of ["unavailable", "unknown", ""]) assert.equal(wx(outside(s), "sensor.garden_temperature").current().temperature, 7.4, s);
  assert.equal(wx({}, "sensor.garden_temperature").current().temperature, 7.4, "sensor gone");
  assert.equal(ownTemp(fakeHass(), null), null);
  // Without any weather there is nothing on top to put it in.
  const none = new Weather({ hass: fakeHass({ states: outside("3") }), settings: { s: { weatherTemp: "sensor.garden_temperature" } }, model: { weather: [] } }, () => {});
  assert.equal(none.current(), null);
});

test("own temperature sensor: the choice lists temperature sensors by name, not device-internal ones", () => {
  const hass = fakeHass({
    states: { ...outside("3"), "sensor.attic": { state: "20", attributes: { device_class: "temperature", friendly_name: "Attic" } },
      "sensor.plug_chip": { state: "41", attributes: { device_class: "temperature", friendly_name: "Plug chip" } },
      "sensor.garden_humidity": { state: "70", attributes: { device_class: "humidity" } } },
    entities: { "sensor.plug_chip": { entity_category: "diagnostic" } },
  });
  assert.deepEqual(tempSensors(hass), ["sensor.attic", "sensor.garden_temperature"]);
});

// Moon phase (A91): the Moon integration's sensor, found by platform, its state as icon and shape.
const { moonSensor, moonPhase, moonPath, MOON_PHASES } = await import(LIB + "weather.js");
const moonHass = (state = "waxing_crescent", platform = "moon") => fakeHass({
  entities: { "sensor.mond": { entity_id: "sensor.mond", platform, translation_key: "phase" } },
  states: { "sensor.mond": { state, attributes: { device_class: "enum" } } },
});

test("moon: the sensor is found by its platform, whatever it is called", () => {
  assert.equal(moonSensor(moonHass()), "sensor.mond");
  assert.equal(moonSensor(moonHass("full_moon", "template")), null);
});

test("moon: each of HA's eight phases has its icon; an unknown state is no phase", () => {
  assert.deepEqual(Object.keys(MOON_PHASES), ["new_moon", "waxing_crescent", "first_quarter", "waxing_gibbous", "full_moon", "waning_gibbous", "last_quarter", "waning_crescent"]);
  assert.deepEqual(moonPhase(moonHass("waxing_crescent")), { id: "sensor.mond", phase: "waxing_crescent", icon: "mdi:moon-waxing-crescent", share: 0.15 });
  assert.equal(moonPhase(moonHass("full_moon")).icon, "mdi:moon-full");
  assert.equal(moonPhase(moonHass("last_quarter")).icon, "mdi:moon-last-quarter");
  assert.equal(moonPhase(moonHass("unavailable")), null);
});

test("moon: without the Moon integration nothing changes", () => {
  assert.equal(moonSensor(fakeHass({})), null);
  assert.equal(moonPhase(fakeHass({})), null);
});

test("moon: the shape, lit on the right while waxing, on the left while waning", () => {
  assert.equal(moonPath(0), "");
  assert.match(moonPath(0.5), /^M20 0A20 20 0 1 1 20 40/);
  assert.match(moonPath(0.25), /^M20 0A20 20 0 0 1 20 40A0 20 0 0 [01] 20 0Z$/); // half: straight edge
  assert.match(moonPath(0.15), /A20 20 0 0 1 20 40A[\d.]+ 20 0 0 0 20 0Z$/); // waxing crescent: right, edge bulges right
  assert.match(moonPath(0.65), /A20 20 0 0 0 20 40A[\d.]+ 20 0 0 0 20 0Z$/); // waning gibbous: left, edge bulges right
});

test("the weather heads-up leaves out fuel stations, NINA and hidden windows (#81)", () => {
  const hass = fakeHass({
    states: {
      "binary_sensor.kitchen_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.cellar_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.attic_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.aral_status": { state: "on", attributes: { device_class: "opening" } },
      "binary_sensor.nina_1": { state: "on", attributes: { device_class: "opening" } },
    },
    entities: {
      "binary_sensor.aral_status": { platform: "tankerkoenig" },
      "binary_sensor.nina_1": { platform: "nina" },
      "binary_sensor.attic_window": { platform: "zha", hidden: true },
    },
  });
  assert.deepEqual(openWindows(hass).sort(), ["binary_sensor.cellar_window", "binary_sensor.kitchen_window"]);
  assert.deepEqual(openWindows(hass, { entities: ["binary_sensor.cellar_window"] }), ["binary_sensor.kitchen_window"]);
});

// --- A145 (#95): rain and frost do not care how far a window stands open ------------------------
test("A145: a tilted window counts as an open window for the weather hint (#95)", () => {
  const mk = (state) => fakeHass({
    states: {
      "binary_sensor.kitchen_window": { state: "off", attributes: { device_class: "window" } },
      "sensor.kitchen_window_state": { state },
      "binary_sensor.cellar_window": { state: "on", attributes: { device_class: "window" } },
    },
    devices: { d_k: {} },
    entities: {
      "binary_sensor.kitchen_window": { device_id: "d_k" },
      "sensor.kitchen_window_state": { device_id: "d_k" },
    },
  });
  assert.deepEqual(openWindows(mk("tilted")).sort(), ["binary_sensor.cellar_window", "sensor.kitchen_window_state"]);
  assert.deepEqual(openWindows(mk("open")).sort(), ["binary_sensor.cellar_window", "sensor.kitchen_window_state"]);
  assert.deepEqual(openWindows(mk("closed")), ["binary_sensor.cellar_window"]);
});
