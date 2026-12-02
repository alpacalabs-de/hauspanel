// Devices with a power meter only (#44): a power sensor shown as a device that is on above a threshold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { powerRun, powerThreshold, powerDeviceText, todayKwh, powerStatus, POWER_ON_DEFAULT, isPowerSensor } = await import(LIB + "powerdevice.js");
const { editToggle } = await import(LIB + "tile.js");
const { meterSensors } = await import(LIB + "usage.js");
const { HOUSE_KEYS, Settings } = await import(LIB + "store.js");

const MIN = 60000;
const T0 = Date.UTC(2026, 10, 25, 12, 0);
const at = (min, w) => ({ t: T0 + min * MIN, w });

test("power device: on above the threshold, a short dip stays on, a long pause goes off (#44)", () => {
  // 2 kW, a 1-minute dip to 5 W, back up: still on, running since the first reading.
  const pts = [at(0, 0), at(5, 2000), at(20, 5), at(21, 2000)];
  assert.deepEqual(powerRun(pts, 20, T0 + 30 * MIN), { on: true, since: T0 + 5 * MIN, offAt: null });
  // Down to 5 W at minute 40: still on for under 2 minutes, then off.
  const down = [...pts, at(40, 5)];
  const r = powerRun(down, 20, T0 + 41 * MIN);
  assert.equal(r.on, true);
  assert.equal(r.offAt, T0 + 42 * MIN);
  assert.deepEqual(powerRun(down, 20, T0 + 43 * MIN), { on: false, since: null, offAt: null });
  // Exactly at the threshold is not above it.
  assert.equal(powerRun([at(0, 20)], 20, T0).on, false);
  // Nothing at all: off.
  assert.deepEqual(powerRun([], 20, T0), { on: false, since: null, offAt: null });
});

test("power device: 'since' over an oven that cycles its heating (#44)", () => {
  // Preheat at minute 10, then the element cycles: 1 min off, 3 min on, … for half an hour.
  const pts = [at(0, 1), at(10, 2400)];
  for (let m = 14; m < 40; m += 4) pts.push(at(m, 3), at(m + 1, 2400));
  const r = powerRun(pts, 20, T0 + 40 * MIN);
  assert.equal(r.on, true);
  assert.equal(r.since, T0 + 10 * MIN, "the cycling does not restart the run");
  // An earlier run that ended with a long pause does not count: since is the new start.
  const two = [at(0, 2000), at(10, 2), at(30, 2000)];
  assert.equal(powerRun(two, 20, T0 + 35 * MIN).since, T0 + 30 * MIN);
  // A pause that ends just under 2 minutes keeps the old start.
  const near = [at(0, 2000), at(10, 2), at(11.9, 2000)];
  assert.equal(powerRun(near, 20, T0 + 15 * MIN).since, T0);
});

test("power device: threshold from the setting, else the default (#44)", () => {
  assert.equal(POWER_ON_DEFAULT, 20);
  assert.equal(powerThreshold(undefined), 20);
  assert.equal(powerThreshold({}), 20);
  assert.equal(powerThreshold({ on: 50 }), 50);
  assert.equal(powerThreshold({ on: 0 }), 20);
  assert.equal(powerThreshold({ on: "x" }), 20);
  // A heater at 35 W: on with the default, off with a threshold of 50 W.
  assert.equal(powerRun([at(0, 35)], powerThreshold({}), T0).on, true);
  assert.equal(powerRun([at(0, 35)], powerThreshold({ on: 50 }), T0).on, false);
  // The store keeps it per sensor, and it travels with the house settings.
  const s = new Settings(() => {});
  s.togglePowerDevice("sensor.oven_power");
  assert.deepEqual(s.s.powerDevices, { "sensor.oven_power": {} });
  s.setPowerThreshold("sensor.oven_power", 60);
  assert.equal(powerThreshold(s.s.powerDevices["sensor.oven_power"]), 60);
  s.togglePowerDevice("sensor.oven_power");
  assert.deepEqual(s.s.powerDevices, {});
  assert.ok(HOUSE_KEYS.includes("powerDevices"));
});

test("power device: the state reads the current power, in kW too (#44)", () => {
  const hass = fakeHass({ states: { "sensor.oven_power": { state: "2.1", attributes: { device_class: "power", unit_of_measurement: "kW" }, last_updated: new Date(Date.now() - 5 * MIN).toISOString() } } });
  hass.callWS = () => new Promise(() => {}); // history still loading
  const s = powerStatus(hass, "sensor.oven_power", 20);
  assert.equal(s.on, true);
  assert.equal(s.w, 2100);
});

test("power device: today's energy only with an energy sensor on the same device (#44)", () => {
  const hass = fakeHass({
    states: {
      "sensor.oven_power": { state: "0", attributes: { device_class: "power", unit_of_measurement: "W" } },
      "sensor.lamp_power": { state: "0", attributes: { device_class: "power", unit_of_measurement: "W" } },
      "sensor.oven_energy": { state: "12.5", attributes: { device_class: "energy", unit_of_measurement: "kWh" } },
    },
    entities: {
      "sensor.oven_power": { device_id: "oven" },
      "sensor.oven_energy": { device_id: "oven" },
      "sensor.lamp_power": { device_id: "lamp" },
    },
  });
  assert.equal(meterSensors(hass, "sensor.oven_power").energy, "sensor.oven_energy");
  assert.equal(meterSensors(hass, "sensor.lamp_power").energy, null);
  let asked = 0;
  hass.callWS = () => { asked++; return new Promise(() => {}); };
  assert.equal(todayKwh(hass, null), null);
  assert.equal(asked, 0, "nothing asked without an energy sensor");
  assert.equal(powerDeviceText(hass, { on: false }, null), "Off");
  assert.equal(powerDeviceText(hass, { on: false }, 1.2), "Off · today 1.2 kWh");
  assert.match(powerDeviceText(hass, { on: true, w: 2100, since: Date.now() - 35 * MIN }, 1.2), /^On · 2\.1 kW · for 35 min$/);
});

test("power device: only a power sensor gets the Device button (#44)", () => {
  const hass = fakeHass({
    states: {
      "sensor.oven_power": { state: "0", attributes: { device_class: "power" } },
      "sensor.oven_energy": { state: "1", attributes: { device_class: "energy" } },
      "sensor.kitchen_temperature": { state: "21", attributes: { device_class: "temperature" } },
      "sensor.plain": "5",
    },
  });
  const ctx = { hass, settings: { s: {} } };
  assert.equal(editToggle(ctx, "sensor.oven_power"), "power");
  assert.equal(editToggle(ctx, "sensor.oven_energy"), null);
  assert.equal(editToggle(ctx, "sensor.kitchen_temperature"), null);
  assert.equal(editToggle(ctx, "sensor.plain"), null);
  assert.equal(isPowerSensor(hass, "sensor.oven_power"), true);
  assert.equal(isPowerSensor(hass, "switch.oven"), false);
});

// ---- "On now" lists power devices that are on, with the tile's own state (#44)
const { runningPowerDevices } = await import(LIB + "powerdevice.js");

test("power device: listed under On now while on, not when off, a short dip stays listed (#44)", async () => {
  const now = Date.now();
  const iso = (min) => new Date(now - min * MIN).toISOString();
  const pw = (state, min, extra = {}) => ({ state, attributes: { device_class: "power", unit_of_measurement: "W", ...extra }, last_updated: iso(min) });
  const hass = fakeHass({
    states: {
      "sensor.run_oven_power": pw("2400", 3),
      "sensor.run_dip_power": pw("4", 1), // dropped a minute ago, after half an hour on
      "sensor.run_off_power": pw("3", 10), // dropped ten minutes ago: off
      "sensor.run_idle_power": pw("0", 60),
      "sensor.run_lamp_power": pw("60", 5), // above the threshold, but not set as a device
      "sensor.run_temp": { state: "200", attributes: { device_class: "temperature" } },
    },
    devices: { oven: { id: "oven", name: "Oven" }, dip: { id: "dip", name: "Kettle" }, off: { id: "off", name: "Heater" } },
    entities: { "sensor.run_oven_power": { device_id: "oven" }, "sensor.run_dip_power": { device_id: "dip" }, "sensor.run_off_power": { device_id: "off" } },
  });
  const hist = {
    "sensor.run_oven_power": [{ s: "1", lu: (now - 40 * MIN) / 1000 }, { s: "2400", lu: (now - 35 * MIN) / 1000 }],
    "sensor.run_dip_power": [{ s: "2000", lu: (now - 30 * MIN) / 1000 }, { s: "4", lu: (now - 1 * MIN) / 1000 }],
    "sensor.run_off_power": [{ s: "1800", lu: (now - 30 * MIN) / 1000 }, { s: "3", lu: (now - 10 * MIN) / 1000 }],
    "sensor.run_idle_power": [{ s: "0", lu: (now - 60 * MIN) / 1000 }],
  };
  hass.callWS = (m) => Promise.resolve(m.type === "history/history_during_period" ? { [m.entity_ids[0]]: hist[m.entity_ids[0]] || [] } : {});
  const conf = { "sensor.run_oven_power": {}, "sensor.run_dip_power": {}, "sensor.run_off_power": {}, "sensor.run_idle_power": { on: 10 }, "sensor.run_temp": {} };
  let loaded = 0;
  runningPowerDevices(hass, conf, () => loaded++);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(loaded >= 4, "the history loads once per device");
  const list = runningPowerDevices(hass, conf);
  assert.deepEqual(list.map((d) => d.id), ["sensor.run_oven_power", "sensor.run_dip_power"]);
  const [oven, dip] = list;
  assert.equal(oven.name, "Oven");
  assert.equal(oven.icon, "mdi:stove");
  assert.equal(oven.status.since, now - 35 * MIN, "running since the history says, like the tile");
  assert.equal(powerDeviceText(hass, oven.status, null), "On · 2.4 kW · for 35 min");
  // The dip: still on (the tile's hysteresis), going off two minutes after it began.
  assert.equal(dip.status.on, true);
  assert.equal(dip.status.offAt, now - 1 * MIN + 2 * MIN);
  assert.equal(dip.icon, "mdi:kettle");
  // No setting, nothing listed.
  assert.deepEqual(runningPowerDevices(hass, undefined), []);
});

// #50: a power sensor picked by hand for a room shows at the top of its room popup.
const { roomPowerOf, roomPowerCandidates, roomPowerText } = await import(LIB + "powerdevice.js");

function circuits() {
  const pw = (v, name, unit = "W") => ({ state: String(v), attributes: { device_class: "power", unit_of_measurement: unit, friendly_name: name } });
  return fakeHass({
    areas: { office: { area_id: "office", name: "Office" }, upstairs: { area_id: "upstairs", name: "Upstairs" } },
    devices: { meter: { id: "meter", area_id: "office", name: "Circuit meter" }, plug: { id: "plug", area_id: "upstairs", name: "Plug" } },
    entities: {
      "sensor.circuit_office_power": { device_id: "meter" },
      "sensor.circuit_office_energy": { device_id: "meter" },
      "sensor.zz_desk_power": { device_id: null, area_id: "office" },
      "sensor.plug_power": { device_id: "plug" },
      "sensor.hidden_power": { device_id: "plug", hidden: true },
      "sensor.off_power": { device_id: "plug", disabled_by: "user" },
    },
    states: {
      "sensor.circuit_office_power": pw(1234, "Circuit office power"),
      "sensor.circuit_office_energy": { state: "12.5", attributes: { device_class: "energy", unit_of_measurement: "kWh" } },
      "sensor.zz_desk_power": pw(0.35, "Desk power", "kW"),
      "sensor.plug_power": pw(5, "A plug power"),
      "sensor.hidden_power": pw(1, "Hidden power"),
      "sensor.off_power": pw(1, "Off power"),
      "sensor.office_temperature": { state: "21", attributes: { device_class: "temperature" } },
      "sensor.no_registry_power": pw(7, "B loose power"),
    },
  });
}

test("power per room: the room's own power sensors first, then the others, no hidden or disabled ones (#50)", () => {
  const hass = circuits();
  assert.deepEqual(roomPowerCandidates(hass, "office"), [
    { id: "sensor.circuit_office_power", here: true }, { id: "sensor.zz_desk_power", here: true },
    { id: "sensor.plug_power", here: false }, { id: "sensor.no_registry_power", here: false },
  ]);
  // The same sensor may serve another room too (a meter for the whole upstairs).
  assert.deepEqual(roomPowerCandidates(hass, "upstairs").map((x) => x.id).slice(0, 1), ["sensor.plug_power"]);
  assert.ok(roomPowerCandidates(hass, "upstairs").some((x) => x.id === "sensor.circuit_office_power"));
});

test("power per room: the picked sensor, only while it is a power sensor that exists (#50)", () => {
  const hass = circuits();
  const pick = { office: "sensor.circuit_office_power", upstairs: "sensor.circuit_office_power", gone: "sensor.nope_power", bad: "sensor.office_temperature" };
  assert.equal(roomPowerOf(hass, pick, "office"), "sensor.circuit_office_power");
  assert.equal(roomPowerOf(hass, pick, "upstairs"), "sensor.circuit_office_power");
  assert.equal(roomPowerOf(hass, pick, "gone"), null);
  assert.equal(roomPowerOf(hass, pick, "bad"), null);
  assert.equal(roomPowerOf(hass, pick, "kitchen"), null);
  assert.equal(roomPowerOf(hass, undefined, "office"), null);
  assert.ok(HOUSE_KEYS.includes("roomPower"), "a house setting, copied with the house");
});

test("power per room: power now, and today's use only with an energy sensor on the same device (#50)", () => {
  const hass = circuits();
  assert.deepEqual(roomPowerText(hass, "sensor.circuit_office_power", 3.42), { value: "1.23 kW", sub: "Power now · Today 3.4 kWh" });
  assert.deepEqual(roomPowerText(hass, "sensor.zz_desk_power", null), { value: "350 W", sub: "Power now" });
  assert.equal(meterSensors(hass, "sensor.circuit_office_power").energy, "sensor.circuit_office_energy");
  assert.equal(meterSensors(hass, "sensor.zz_desk_power").energy, null, "no device: no today");
});

// #50 follow-up: several power sensors per room, summed.
const { roomPowerIds, roomPowerWith, roomWatts, roomEnergyIds, roomTodayKwh } = await import(LIB + "powerdevice.js");

function twoMeters() {
  const hass = circuits();
  const pw = (v, name) => ({ state: String(v), attributes: { device_class: "power", unit_of_measurement: "W", friendly_name: name } });
  hass.devices.meter2 = { id: "meter2", area_id: "office", name: "Second meter" };
  for (const id of ["sensor.meter2_power", "sensor.meter2_energy", "sensor.meter2_l2_power"]) hass.entities[id] = { entity_id: id, device_id: "meter2" };
  Object.assign(hass.states, {
    "sensor.meter2_power": pw(500, "Second meter power"),
    "sensor.meter2_l2_power": pw("unavailable", "Second meter L2 power"),
    "sensor.meter2_energy": { state: "3", attributes: { device_class: "energy", unit_of_measurement: "kWh" } },
  });
  return hass;
}

test("power per room: one id (as before) or a list, gone ones drop out, each once (#50)", () => {
  const hass = twoMeters();
  const pick = { office: ["sensor.circuit_office_power", "sensor.nope_power", "sensor.meter2_power", "sensor.circuit_office_power"], old: "sensor.zz_desk_power", empty: [] };
  assert.deepEqual(roomPowerIds(hass, pick, "office"), ["sensor.circuit_office_power", "sensor.meter2_power"]);
  assert.deepEqual(roomPowerIds(hass, pick, "old"), ["sensor.zz_desk_power"]);
  assert.deepEqual(roomPowerIds(hass, pick, "empty"), []);
  assert.deepEqual(roomPowerIds(hass, undefined, "office"), []);
  assert.equal(roomPowerOf(hass, pick, "office"), "sensor.circuit_office_power");
});

test("power per room: adding and taking out keeps one id plain and several as a list (#50)", () => {
  assert.equal(roomPowerWith({}, "a", "sensor.x_power"), "sensor.x_power");
  assert.deepEqual(roomPowerWith({ a: "sensor.x_power" }, "a", "sensor.y_power"), ["sensor.x_power", "sensor.y_power"]);
  assert.deepEqual(roomPowerWith({ a: ["sensor.x_power", "sensor.y_power"] }, "a", "sensor.x_power"), ["sensor.y_power", "sensor.x_power"], "picked again: moves to the end, not twice");
  assert.equal(roomPowerWith({ a: ["sensor.x_power", "sensor.y_power"] }, "a", "sensor.x_power", true), "sensor.y_power");
  assert.equal(roomPowerWith({ a: "sensor.x_power" }, "a", "sensor.x_power", true), null);
});

test("power per room: several sensors add up, one without a number leaves out, kW and W mix (#50)", () => {
  const hass = twoMeters();
  assert.equal(roomWatts(hass, ["sensor.circuit_office_power", "sensor.meter2_power", "sensor.zz_desk_power"]), 1234 + 500 + 350);
  assert.equal(roomWatts(hass, ["sensor.meter2_power", "sensor.meter2_l2_power"]), 500);
  assert.equal(roomWatts(hass, ["sensor.meter2_l2_power"]), null);
  assert.equal(roomWatts(hass, []), null);
  assert.deepEqual(roomPowerText(hass, ["sensor.circuit_office_power", "sensor.meter2_power"], 4.5), { value: "1.73 kW", sub: "Power now · Today 4.5 kWh" });
});

test("power per room: today only when every sensor has its energy sensor, a shared one counts once (#50)", async () => {
  const hass = twoMeters();
  assert.deepEqual(roomEnergyIds(hass, ["sensor.circuit_office_power", "sensor.meter2_power", "sensor.meter2_l2_power"]), ["sensor.circuit_office_energy", "sensor.meter2_energy"]);
  assert.equal(roomEnergyIds(hass, ["sensor.circuit_office_power", "sensor.zz_desk_power"]), null, "the desk has no meter: no today");
  assert.equal(roomEnergyIds(hass, []), null);
  const change = { "sensor.circuit_office_energy": 3.25, "sensor.meter2_energy": 1.5 };
  hass.callWS = async (msg) => ({ change: change[msg.statistic_id] });
  const ids = ["sensor.circuit_office_energy", "sensor.meter2_energy"];
  let loads = 0;
  assert.equal(roomTodayKwh(hass, ids, () => loads++), null, "not loaded yet");
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(loads >= 1);
  assert.equal(roomTodayKwh(hass, ids), 4.75);
  assert.equal(roomTodayKwh(hass, null), null);
});


// --- A142 (#98): a meter with several channels --------------------------------------------------
// A Meross EM06P has six pairs on one device, and meross_lan hangs the channel number on the end
// ("..._power_2"), which no phase pattern catches. Taking the first energy sensor handed every
// channel the same one, so "today" was another channel's kWh.

const { matchEnergy } = await import(LIB + "usage.js");
const { energyForPower, energyCandidates } = await import(LIB + "powerdevice.js");

function em06p({ channels = 3, energies = true } = {}) {
  const hass = fakeHass({ areas: { office: { area_id: "office", name: "Office" } }, devices: { em: { id: "em", area_id: "office", name: "EM06P" } }, entities: {}, states: {} });
  for (let i = 1; i <= channels; i++) {
    const p = `sensor.em06p_power_${i}`;
    hass.entities[p] = { entity_id: p, device_id: "em" };
    hass.states[p] = { state: String(100 * i), attributes: { device_class: "power", unit_of_measurement: "W", friendly_name: `EM06P power ${i}` } };
    if (!energies) continue;
    const e = `sensor.em06p_energy_${i}`;
    hass.entities[e] = { entity_id: e, device_id: "em" };
    hass.states[e] = { state: String(i / 10), attributes: { device_class: "energy", unit_of_measurement: "kWh", friendly_name: `EM06P energy ${i}` } };
  }
  return hass;
}

test("A142: every channel of a multi-channel meter gets its own energy sensor (#98)", () => {
  const hass = em06p();
  for (let i = 1; i <= 3; i++) {
    assert.equal(meterSensors(hass, `sensor.em06p_power_${i}`).energy, `sensor.em06p_energy_${i}`, `channel ${i}`);
  }
  // And the room adds them up as three different sensors, not three times the same one.
  assert.deepEqual(roomEnergyIds(hass, ["sensor.em06p_power_1", "sensor.em06p_power_2", "sensor.em06p_power_3"]),
    ["sensor.em06p_energy_1", "sensor.em06p_energy_2", "sensor.em06p_energy_3"]);
});

test("A142: no clear partner on a multi-channel meter means no today at all (#98)", () => {
  const hass = em06p();
  // Energy sensors that say nothing about their channel: better no number than the wrong one.
  for (let i = 1; i <= 3; i++) {
    delete hass.entities[`sensor.em06p_energy_${i}`];
    delete hass.states[`sensor.em06p_energy_${i}`];
  }
  for (const n of ["a", "b"]) {
    const e = `sensor.em06p_total_${n}`;
    hass.entities[e] = { entity_id: e, device_id: "em" };
    hass.states[e] = { state: "5", attributes: { device_class: "energy", unit_of_measurement: "kWh", friendly_name: `EM06P total ${n}` } };
  }
  assert.equal(meterSensors(hass, "sensor.em06p_power_1").energy, null);
  assert.equal(roomEnergyIds(hass, ["sensor.em06p_power_1"]), null);
});

test("A142: a meter with one channel is unchanged (#98)", () => {
  const one = em06p({ channels: 1 });
  assert.equal(meterSensors(one, "sensor.em06p_power_1").energy, "sensor.em06p_energy_1");
  // One power sensor and several energy sensors: still the first sensible one, as before.
  const e = "sensor.em06p_energy_total";
  one.entities[e] = { entity_id: e, device_id: "em" };
  one.states[e] = { state: "9", attributes: { device_class: "energy", unit_of_measurement: "kWh", friendly_name: "EM06P energy total" } };
  assert.ok(meterSensors(one, "sensor.em06p_power_1").energy, "one power sensor still gets a today");
});

test("A142: matchEnergy pairs by the name left once the measuring words are gone (#98)", () => {
  const hass = em06p();
  const three = ["sensor.em06p_energy_1", "sensor.em06p_energy_2", "sensor.em06p_energy_3"];
  assert.equal(matchEnergy(hass, "sensor.em06p_power_2", three), "sensor.em06p_energy_2");
  assert.equal(matchEnergy(hass, "sensor.em06p_power_9", three), null, "no channel 9");
  assert.equal(matchEnergy(hass, "sensor.em06p_power_1", []), null);
  assert.equal(matchEnergy(hass, "sensor.em06p_power_1", ["sensor.whatever"]), "sensor.whatever", "only one: that is the one");
});

test("A142: an energy sensor picked by hand beats the automatic pairing (#98)", () => {
  const hass = em06p();
  const s = { roomPowerEnergy: { "sensor.em06p_power_1": "sensor.em06p_energy_3" } };
  assert.equal(energyForPower(hass, "sensor.em06p_power_1", s), "sensor.em06p_energy_3");
  assert.equal(energyForPower(hass, "sensor.em06p_power_2", s), "sensor.em06p_energy_2", "the others stay automatic");
  assert.deepEqual(roomEnergyIds(hass, ["sensor.em06p_power_1"], s), ["sensor.em06p_energy_3"]);
  // A pick whose sensor is gone gives no today, rather than quietly falling back to another channel.
  assert.equal(energyForPower(hass, "sensor.em06p_power_1", { roomPowerEnergy: { "sensor.em06p_power_1": "sensor.gone" } }), null);
  assert.equal(energyForPower(hass, "sensor.em06p_power_1", undefined), "sensor.em06p_energy_1");
  assert.ok(HOUSE_KEYS.includes("roomPowerEnergy"), "the pick is a house setting, so it is shared");
});

test("A142: the picker offers the sensors of the same device first (#98)", () => {
  const hass = em06p();
  const far = "sensor.elsewhere_energy";
  hass.entities[far] = { entity_id: far, device_id: "other" };
  hass.states[far] = { state: "1", attributes: { device_class: "energy", unit_of_measurement: "kWh" } };
  const { here, other } = energyCandidates(hass, "sensor.em06p_power_1");
  assert.deepEqual(here, ["sensor.em06p_energy_1", "sensor.em06p_energy_2", "sensor.em06p_energy_3"]);
  assert.deepEqual(other, [far]);
});
