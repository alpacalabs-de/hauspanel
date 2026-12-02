// Wallboxes: which devices count as one, and what a SolaX HAC's Run Mode says about the car.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { wallboxes, wbSlots, wallboxText, runModeState, wallboxName, wallboxLabel, useModes, chargeMinutes, limitStep, evccVehicle, wallboxCar } = await import(LIB + "wallbox.js");
const { t } = await import(LIB + "i18n.js");

const w = (v) => ({ state: String(v), attributes: { unit_of_measurement: "W", device_class: "power" } });
const kwh = (v) => ({ state: String(v), attributes: { unit_of_measurement: "kWh", device_class: "energy" } });

/** The options the HAC's Charger Use Mode select offers. */
const USE = ["Stop", "Fast", "ECO", "Green"];

/**
 * A SolaX HAC as the solax_modbus integration builds it: no plug and no charging binary sensor.
 * With `use` it also brings its Charger Use Mode select, sitting on that option.
 */
const solax = ({ platform = "solax_modbus", power = 0, mode = "Available", use = null } = {}) => {
  const ids = ["charge_power_total", "charge_added", "charge_added_cumulative", "run_mode"];
  const entities = Object.fromEntries(ids.map((k) => [`sensor.hac_${k}`, { device_id: "hac", platform }]));
  const states = {
    "sensor.hac_charge_power_total": w(power),
    "sensor.hac_charge_added": kwh(12.3),
    "sensor.hac_charge_added_cumulative": kwh(1234.5),
    "sensor.hac_run_mode": mode,
  };
  if (use) {
    entities["select.hac_charger_use_mode"] = { device_id: "hac", platform };
    states["select.hac_charger_use_mode"] = { state: use, attributes: { options: [...USE] } };
  }
  return fakeHass({ devices: { hac: { name: "SolaX HAC" } }, entities, states });
};

test("a SolaX HAC is found and its sensors land in the right slots", () => {
  const hass = solax({ power: 7400, mode: "Charging" });
  assert.deepEqual(wallboxes(hass), ["hac"]);
  assert.deepEqual(wbSlots(hass, "hac"), {
    power: "sensor.hac_charge_power_total",
    session: "sensor.hac_charge_added",
    total: "sensor.hac_charge_added_cumulative",
    runmode: "sensor.hac_run_mode",
  });
  // Watts become kilowatts like everywhere else.
  assert.equal(wallboxText(hass, "hac"), `${t("car_charging")} · 7.4 kW`);
});

test("the same sensor names from another integration are not a wallbox", () => {
  const hass = solax({ platform: "template", power: 7400, mode: "Charging" });
  assert.deepEqual(wallboxes(hass), []);
  assert.deepEqual(wbSlots(hass, "hac"), {});
});

test("Run Mode says whether the car is charging, plugged in or gone", () => {
  // No power, so the state can only come from Run Mode.
  const text = (mode) => wallboxText(solax({ mode }), "hac");
  assert.equal(text("Charging"), `${t("car_charging")} · 0.0 kW`);
  assert.equal(text("Available"), t("wb_ready"));
  assert.equal(text("Suspended EV"), t("car_plugged"));
  assert.equal(text("Charge Paused"), t("car_plugged"));
  assert.equal(text("Finishing"), t("car_plugged"));
  // A mode that says nothing about a car falls back to the sensors, which are still reporting.
  assert.equal(text("Faulted"), t("wb_ready"));
});

test("Run Mode on its own: case and spelling don't matter, unknown values say nothing", () => {
  assert.equal(runModeState("charging"), "charging");
  assert.equal(runModeState("CHARGING"), "charging");
  assert.equal(runModeState("Available"), "ready");
  assert.equal(runModeState("suspended_evse"), "plugged");
  assert.equal(runModeState(" Charge Paused "), "plugged");
  assert.equal(runModeState("unavailable"), null);
  assert.equal(runModeState("unknown"), null);
  assert.equal(runModeState(undefined), null);
  assert.equal(runModeState(""), null);
});

test("the Charger Use Mode select gets its own slot, and only from solax_modbus", () => {
  const hass = solax({ use: "ECO" });
  assert.deepEqual(wbSlots(hass, "hac"), {
    power: "sensor.hac_charge_power_total",
    session: "sensor.hac_charge_added",
    total: "sensor.hac_charge_added_cumulative",
    runmode: "sensor.hac_run_mode",
    usemode: "select.hac_charger_use_mode",
  });
  // A select with the same name from somewhere else must not become the charge mode.
  assert.equal(wbSlots(solax({ platform: "template", use: "ECO" }), "hac").usemode, undefined);
  // Without the select, nothing changes for the wallbox.
  assert.equal(wbSlots(solax({}), "hac").usemode, undefined);
});

test("the charge modes come from the select, with the current one marked", () => {
  const hass = solax({ use: "ECO" });
  assert.deepEqual(useModes(hass, "select.hac_charger_use_mode"), [
    { value: "Stop", label: "Stop", active: false },
    { value: "Fast", label: "Fast", active: false },
    { value: "ECO", label: "ECO", active: true },
    { value: "Green", label: "Green", active: false },
  ]);
  // Nothing to pick from, nothing to report, nothing there: no modes at all.
  const bare = solax({ use: "ECO" });
  delete bare.states["select.hac_charger_use_mode"].attributes.options;
  assert.equal(useModes(bare, "select.hac_charger_use_mode"), null);
  const empty = solax({ use: "ECO" });
  empty.states["select.hac_charger_use_mode"].attributes.options = [];
  assert.equal(useModes(empty, "select.hac_charger_use_mode"), null);
  for (const dead of ["unavailable", "unknown"]) assert.equal(useModes(solax({ use: dead }), "select.hac_charger_use_mode"), null);
  assert.equal(useModes(hass, "select.nope"), null);
  assert.equal(useModes(hass, undefined), null);
});

test("a charger that reports nothing at all says so", () => {
  const hass = solax({ mode: "unavailable" });
  for (const id of ["sensor.hac_charge_power_total", "sensor.hac_charge_added"]) hass.states[id].state = "unavailable";
  assert.equal(wallboxText(hass, "hac"), t("wb_no_data"));
});

test("a wallbox with the usual names works as before", () => {
  const ids = {
    "binary_sensor.wb_plug": { device_id: "wb" },
    "binary_sensor.wb_charging_state": { device_id: "wb" },
    "sensor.wb_charging_power": { device_id: "wb" },
    "sensor.wb_session_energy": { device_id: "wb" },
  };
  const hass = fakeHass({
    devices: { wb: { name: "Wallbox" } },
    entities: ids,
    states: {
      "binary_sensor.wb_plug": "on",
      "binary_sensor.wb_charging_state": "off",
      "sensor.wb_charging_power": w(0),
      "sensor.wb_session_energy": kwh(5),
    },
  });
  assert.deepEqual(wallboxes(hass), ["wb"]);
  const s = wbSlots(hass, "wb");
  assert.equal(s.power, "sensor.wb_charging_power");
  assert.equal(s.runmode, undefined);
  assert.equal(wallboxText(hass, "wb"), t("car_plugged"));
  hass.states["binary_sensor.wb_charging_state"].state = "on";
  hass.states["sensor.wb_charging_power"].state = "3500";
  assert.equal(wallboxText(hass, "wb"), `${t("car_charging")} · 3.5 kW`);
});

const kW = (v) => ({ state: String(v), attributes: { unit_of_measurement: "kW", device_class: "power" } });
const unit = (v, u) => ({ state: String(v), attributes: { unit_of_measurement: u } });

/** The options evcc's mode select offers (older versions say pv and minpv, newer ones smart). */
const EVCC_MODES = ["off", "pv", "minpv", "now"];

/**
 * The vehicle select evcc puts on a charge point. Given a title, its state is evcc's own slug of it
 * and the title sits in the "vehicle" attribute; given null, it says "null" as evcc does while it
 * knows of no car; given a string in `state`, it has no attribute at all.
 */
const vsel = (v) => {
  if (v === null) return { state: "null", attributes: { options: ["null"] } };
  if (typeof v === "object") return { state: v.state, attributes: { options: ["null", v.state] } };
  const key = v.toLowerCase().replace(/\s+/g, "_");
  return { state: key, attributes: { options: ["null", key], vehicle: { name: v, id: key } } };
};

/**
 * evcc as the ha-evcc integration builds it: one device per charge point, named after evcc's own
 * values, plus the site device that holds grid, pv and the house battery. With `vehicle` the charge
 * point also carries its vehicle select, with `cars` there are cars in Home Assistant as well
 * (the old way: a range sensor, a charge level and a tracker).
 */
const evcc = ({ platform = "evcc_intg", lps = ["lp1"], power = 0, connected = "off", charging = "off", mode = null, limit = null, left = null, vehicle, cars = {} } = {}) => {
  const entities = { "sensor.evcc_pv_power": { device_id: "evcc", platform }, "sensor.evcc_grid_power": { device_id: "evcc", platform } };
  const states = { "sensor.evcc_pv_power": kW(3), "sensor.evcc_grid_power": kW(1) };
  for (const lp of lps) {
    const own = {
      [`sensor.evcc_${lp}_charge_power`]: kW(power),
      [`sensor.evcc_${lp}_session_energy`]: kwh(6.2),
      [`sensor.evcc_${lp}_charge_total_import`]: kwh(912.5),
      [`sensor.evcc_${lp}_charged_energy`]: kwh(6.2),
      [`sensor.evcc_${lp}_charge_duration`]: unit(42, "min"),
      [`sensor.evcc_${lp}_vehicle_soc`]: unit(64, "%"),
      [`sensor.evcc_${lp}_vehicle_range`]: unit(310, "km"),
      [`binary_sensor.evcc_${lp}_connected`]: connected,
      [`binary_sensor.evcc_${lp}_charging`]: charging,
    };
    if (mode) {
      own[`select.evcc_${lp}_mode`] = { state: mode, attributes: { options: [...EVCC_MODES] } };
      // The other selects a charge point carries. None of them is the charge mode.
      own[`select.evcc_${lp}_always_charge`] = { state: "off", attributes: { options: ["off", "on", "once"] } };
      own[`select.evcc_${lp}_phases_configured`] = { state: "0", attributes: { options: ["0", "1", "3"] } };
      own[`select.evcc_${lp}_max_current`] = { state: "16", attributes: { options: ["6", "16"] } };
      own[`select.evcc_${lp}_limit_soc`] = { state: "80", attributes: { options: ["70", "80"] } };
    }
    if (limit != null) own[`number.evcc_${lp}_limit_soc`] = { state: String(limit), attributes: { min: 20, max: 100, step: 5, unit_of_measurement: "%" } };
    if (left) own[`sensor.evcc_${lp}_charge_remaining_duration`] = unit(left[0], left[1]);
    if (vehicle !== undefined) own[`select.evcc_${lp}_vehicle_name`] = vsel(vehicle);
    for (const id of Object.keys(own)) entities[id] = { device_id: lp, platform };
    Object.assign(states, own);
  }
  for (const [dev, car] of Object.entries(cars)) {
    const own = {
      [`sensor.${dev}_range`]: unit(car.range, "km"),
      [`sensor.${dev}_battery_level`]: unit(car.battery, "%"),
      [`device_tracker.${dev}`]: "home",
    };
    for (const id of Object.keys(own)) entities[id] = { device_id: dev, platform: "some_car" };
    Object.assign(states, own);
  }
  return fakeHass({
    devices: {
      evcc: { name: "evcc" },
      ...Object.fromEntries(lps.map((lp, i) => [lp, { name: `Carport ${i + 1}` }])),
      ...Object.fromEntries(Object.entries(cars).map(([dev, car]) => [dev, { name: car.name }])),
    },
    entities,
    states,
  });
};

test("an evcc charge point is found and its sensors land in the right slots", () => {
  const hass = evcc({ power: 7.4, connected: "on", charging: "on" });
  assert.deepEqual(wallboxes(hass), ["lp1"]);
  assert.deepEqual(wbSlots(hass, "lp1"), {
    power: "sensor.evcc_lp1_charge_power",
    session: "sensor.evcc_lp1_session_energy",
    total: "sensor.evcc_lp1_charge_total_import",
    plug: "binary_sensor.evcc_lp1_connected",
    charging: "binary_sensor.evcc_lp1_charging",
    vsoc: "sensor.evcc_lp1_vehicle_soc",
    vrange: "sensor.evcc_lp1_vehicle_range",
  });
  // evcc reports kilowatts, so nothing is converted.
  assert.equal(wallboxText(hass, "lp1"), `${t("car_charging")} · 7.4 kW`);
  assert.equal(wallboxName(hass, "lp1"), "Carport 1");
});

test("the evcc site device is not a wallbox, and neither is a charge point without a meter", () => {
  const hass = evcc({ power: 7.4 });
  assert.ok(!wallboxes(hass).includes("evcc"));
  for (const id of ["sensor.evcc_lp1_session_energy", "sensor.evcc_lp1_charge_total_import"]) {
    delete hass.states[id];
    delete hass.entities[id];
  }
  assert.deepEqual(wallboxes(hass), []);
});

test("two evcc charge points are two wallboxes", () => {
  const hass = evcc({ lps: ["lp1", "lp2"], power: 11 });
  assert.deepEqual(wallboxes(hass).sort(), ["lp1", "lp2"]);
  assert.equal(wbSlots(hass, "lp2").power, "sensor.evcc_lp2_charge_power");
  assert.equal(wallboxName(hass, "lp2"), "Carport 2");
});

test("the same evcc names from another integration are not a wallbox", () => {
  const hass = evcc({ platform: "template", power: 7.4, connected: "on" });
  assert.deepEqual(wallboxes(hass), []);
  // Above all, a plain _connected or _charging sensor must not become plug or charging.
  assert.deepEqual(wbSlots(hass, "lp1"), { session: "sensor.evcc_lp1_session_energy" });
});

test("evcc says whether the car is plugged in or charging", () => {
  // No power, so it can only come from the two binary sensors.
  assert.equal(wallboxText(evcc({}), "lp1"), t("wb_ready"));
  assert.equal(wallboxText(evcc({ connected: "on" }), "lp1"), t("car_plugged"));
  assert.equal(wallboxText(evcc({ connected: "on", charging: "on" }), "lp1"), `${t("car_charging")} · 0.0 kW`);
  const dead = evcc({ connected: "unavailable" });
  for (const id of ["sensor.evcc_lp1_charge_power", "sensor.evcc_lp1_session_energy"]) dead.states[id].state = "unavailable";
  assert.equal(wallboxText(dead, "lp1"), t("wb_no_data"));
});

test("a wallbox without a device is named after its entities", () => {
  const hass = fakeHass({});
  assert.equal(wallboxName(hass, "pfx:keba_p30"), "KEBA P30");
  assert.equal(wallboxName(hass, "nosuchdevice"), t("wb_title"));
});

test("tiles say just Wallbox with one, the device's name with several", () => {
  // One wallbox: the plain title, as it was before.
  assert.equal(wallboxLabel(evcc({ power: 7.4 }), "lp1"), t("wb_title"));
  // Two: each is named after its device, so they can be told apart.
  const two = evcc({ lps: ["lp1", "lp2"], power: 11 });
  assert.equal(wallboxLabel(two, "lp1"), "Carport 1");
  assert.equal(wallboxLabel(two, "lp2"), "Carport 2");
  // A name the owner gave it in Home Assistant wins over the integration's own.
  two.devices.lp2.name_by_user = "Carport right";
  assert.equal(wallboxLabel(two, "lp2"), "Carport right");
  // Wallboxes without a device (KEBA) keep their entity prefix.
  const pfx = fakeHass({
    states: {
      "sensor.keba_p30_charging_power": w(0),
      "sensor.keba_p30_session_energy": kwh(5),
      "sensor.garage_charging_power": w(0),
      "sensor.garage_session_energy": kwh(5),
    },
  });
  assert.deepEqual(wallboxes(pfx).sort(), ["pfx:garage", "pfx:keba_p30"]);
  assert.equal(wallboxLabel(pfx, "pfx:keba_p30"), "KEBA P30");
  delete pfx.states["sensor.garage_charging_power"];
  assert.equal(wallboxLabel(pfx, "pfx:keba_p30"), t("wb_title"));
});

test("evcc's charge mode, charge limit and remaining time get their own slots", () => {
  const hass = evcc({ mode: "pv", limit: 80, left: [42, "min"] });
  const s = wbSlots(hass, "lp1");
  // Of all the selects on a charge point, only the one ending in _mode is the charge mode.
  assert.equal(s.usemode, "select.evcc_lp1_mode");
  // The charge limit is the number, never the vehicle's limit_soc select of the same name.
  assert.equal(s.vlimit, "number.evcc_lp1_limit_soc");
  assert.equal(s.vleft, "sensor.evcc_lp1_charge_remaining_duration");
  // The same names from another integration must not be picked up.
  const other = evcc({ platform: "template", mode: "pv", limit: 80, left: [42, "min"] });
  for (const k of ["usemode", "vlimit", "vleft"]) assert.equal(wbSlots(other, "lp1")[k], undefined);
  // A charge point that has none of them stays as it was.
  for (const k of ["usemode", "vlimit", "vleft"]) assert.equal(wbSlots(evcc({}), "lp1")[k], undefined);
});

test("evcc's charge modes come from its mode select, with the current one marked", () => {
  assert.deepEqual(useModes(evcc({ mode: "pv" }), "select.evcc_lp1_mode"), [
    { value: "off", label: "off", active: false },
    { value: "pv", label: "pv", active: true },
    { value: "minpv", label: "minpv", active: false },
    { value: "now", label: "now", active: false },
  ]);
  for (const dead of ["unavailable", "unknown"]) assert.equal(useModes(evcc({ mode: dead }), "select.evcc_lp1_mode"), null);
});

test("how long a charge still needs, whatever unit it comes in", () => {
  const id = "sensor.evcc_lp1_charge_remaining_duration";
  const left = (v, u) => chargeMinutes(evcc({ left: [v, u] }), id);
  assert.equal(left(42, "min"), 42);
  assert.equal(left(1800, "s"), 30);
  assert.equal(left(1.5, "h"), 90);
  // evcc sends a huge placeholder when it has no idea what to say.
  assert.equal(left(9.223372036854776e18, "s"), null);
  // Nothing left, a negative value, or longer than a day: no time of day worth showing.
  assert.equal(left(0, "min"), null);
  assert.equal(left(-5, "min"), null);
  assert.equal(left(1440, "min"), null);
  assert.equal(left(1439, "min"), 1439);
  // A unit we don't read, no value, no sensor at all.
  assert.equal(left(42, "d"), null);
  assert.equal(left("later", "min"), null);
  assert.equal(chargeMinutes(evcc({}), id), null);
  assert.equal(chargeMinutes(evcc({}), undefined), null);
});

test("minus and plus walk the charge limit along its own steps", () => {
  const hass = evcc({ limit: 80 });
  const id = "number.evcc_lp1_limit_soc";
  assert.equal(limitStep(hass, id, 1), 85);
  assert.equal(limitStep(hass, id, -1), 75);
  // A tap that hasn't gone out yet is where the next one carries on from.
  assert.equal(limitStep(hass, id, 1, 85), 90);
  // Both ends hold.
  hass.states[id].state = "100";
  assert.equal(limitStep(hass, id, 1), null);
  assert.equal(limitStep(hass, id, -1), 95);
  hass.states[id].state = "20";
  assert.equal(limitStep(hass, id, -1), null);
  assert.equal(limitStep(hass, id, 1), 25);
  // A value that sits between two steps snaps onto them.
  hass.states[id].state = "83";
  assert.equal(limitStep(hass, id, 1), 90);
  assert.equal(limitStep(hass, id, -1), 80);
  // Not reachable, not a number, not there at all.
  for (const dead of ["unavailable", "unknown", "soon"]) {
    hass.states[id].state = dead;
    assert.equal(limitStep(hass, id, 1), null);
  }
  assert.equal(limitStep(hass, "number.nope", 1), null);
  assert.equal(limitStep(hass, undefined, 1), null);
});

/** Two cars in Home Assistant, each with its own charge level and range. */
const CARS = { passat: { name: "Passat GTE", battery: 62, range: 520 }, id3: { name: "ID.3", battery: 74, range: 310 } };

test("evcc's vehicle select says which car stands at the charge point", () => {
  const sel = "select.evcc_lp1_vehicle_name";
  // The title from the attribute, whatever evcc's own slug of it looks like.
  assert.equal(evccVehicle(evcc({ vehicle: "Passat GTE" }), sel), "Passat GTE");
  // Without that attribute, evcc's own name is all there is.
  assert.equal(evccVehicle(evcc({ vehicle: { state: "passat_gte" } }), sel), "passat_gte");
  // evcc says "null" while it knows of no car there.
  assert.equal(evccVehicle(evcc({ vehicle: null }), sel), null);
  for (const dead of ["unavailable", "unknown", ""]) assert.equal(evccVehicle(evcc({ vehicle: { state: dead } }), sel), null);
  // No select, no entity.
  assert.equal(evccVehicle(evcc({}), sel), null);
  assert.equal(evccVehicle(evcc({ vehicle: "Passat GTE" }), undefined), null);
});

test("the vehicle select gets its own slot, and only from evcc", () => {
  assert.equal(wbSlots(evcc({ vehicle: "Passat GTE" }), "lp1").vname, "select.evcc_lp1_vehicle_name");
  assert.equal(wbSlots(evcc({ platform: "template", vehicle: "Passat GTE" }), "lp1").vname, undefined);
  // It must never be taken for the charge mode, which is the select ending in _mode.
  assert.equal(wbSlots(evcc({ vehicle: "Passat GTE" }), "lp1").usemode, undefined);
  assert.equal(wbSlots(evcc({ mode: "pv", vehicle: "Passat GTE" }), "lp1").usemode, "select.evcc_lp1_mode");
});

test("with evcc the ring shows evcc's own car, not the first one in Home Assistant", () => {
  const hass = evcc({ connected: "on", charging: "on", cars: CARS });
  const c = wallboxCar(hass, wbSlots(hass, "lp1"));
  assert.equal(c.evcc, true);
  // Two cars in the house and neither fills the ring: evcc's own numbers do.
  assert.equal(c.dev, null);
  assert.equal(c.battery, "sensor.evcc_lp1_vehicle_soc");
  assert.equal(c.range, "sensor.evcc_lp1_vehicle_range");
  // No car device, so no charging switch belonging to someone else's car either.
  assert.equal(c.sw, undefined);
  // The charge limit and the remaining time belong to the charge point.
  const full = evcc({ limit: 80, left: [42, "min"], cars: CARS });
  const fc = wallboxCar(full, wbSlots(full, "lp1"));
  assert.equal(fc.limit, "number.evcc_lp1_limit_soc");
  assert.equal(fc.left, "sensor.evcc_lp1_charge_remaining_duration");
});

test("a car whose name evcc reports comes along, one with another name does not", () => {
  const car = (vehicle) => {
    const hass = evcc({ connected: "on", vehicle, cars: CARS });
    return wallboxCar(hass, wbSlots(hass, "lp1"));
  };
  // The name matches a device in Home Assistant, so that car comes along.
  assert.equal(car("Passat GTE").dev, "passat");
  assert.equal(car("ID.3").dev, "id3");
  // It does not have to match to the letter: evcc slugifies its own names.
  assert.equal(car({ state: "passat_gte" }).dev, "passat");
  assert.equal(car("passat gte").dev, "passat");
  // Even then, evcc's charge level is the one that counts, and its name is what the ring says.
  assert.equal(car("Passat GTE").battery, "sensor.evcc_lp1_vehicle_soc");
  assert.equal(car("Passat GTE").name, "Passat GTE");
  // A car evcc knows but Home Assistant does not: no device, and no other car's numbers.
  const none = car("Zoe");
  assert.equal(none.dev, null);
  assert.equal(none.name, "Zoe");
  assert.equal(none.battery, "sensor.evcc_lp1_vehicle_soc");
  // Nothing standing there at all.
  assert.equal(car(null).dev, null);
  assert.equal(car(null).name, null);
});

test("without evcc the car at home with its cable in fills the ring; none or two leave it empty (#49)", () => {
  // A charge point without vehicle sensors of its own.
  const hass = evcc({ cars: CARS });
  for (const id of ["sensor.evcc_lp1_vehicle_soc", "sensor.evcc_lp1_vehicle_range"]) {
    delete hass.states[id];
    delete hass.entities[id];
  }
  const plug = (dev, state) => {
    hass.states[`binary_sensor.${dev}_charger_connected`] = { entity_id: `binary_sensor.${dev}_charger_connected`, state, attributes: {} };
    hass.entities[`binary_sensor.${dev}_charger_connected`] = { entity_id: `binary_sensor.${dev}_charger_connected`, device_id: dev, platform: "some_car" };
  };
  // No car reports a cable: no car, not just the first one.
  assert.equal(wallboxCar(hass, wbSlots(hass, "lp1")).dev, null);
  plug("passat", "off");
  plug("id3", "on");
  let c = wallboxCar(hass, wbSlots(hass, "lp1"));
  assert.equal(c.evcc, false);
  assert.equal(c.dev, "id3");
  assert.equal(c.battery, "sensor.id3_battery_level");
  assert.equal(c.name, "ID.3");
  // Both plugged in: which one is at this wallbox can't be told.
  plug("passat", "on");
  assert.equal(wallboxCar(hass, wbSlots(hass, "lp1")).dev, null);
  // One of them away from home does not count.
  hass.states["device_tracker.passat"] = { entity_id: "device_tracker.passat", state: "not_home", attributes: {} };
  assert.equal(wallboxCar(hass, wbSlots(hass, "lp1")).dev, "id3");
  // A SolaX has no car sensors of its own either, and no car in the house: nothing to show.
  const hac = solax({ power: 7400, mode: "Charging" });
  const sc = wallboxCar(hac, wbSlots(hac, "hac"));
  assert.equal(sc.evcc, false);
  assert.equal(sc.dev, null);
  assert.equal(sc.battery, undefined);
});

// #49: a Fronius Wattpilot over mk-maddin/wattpilot-HA: the charge since plugging in and the meter
// count in Wh and are named differently, the plug state is its carConnected sensor, and it brings a
// charge mode, a charging current and start/stop buttons.
const { wattpilotState, chargerState, startStop } = await import(LIB + "wallbox.js");
const wh = (v) => ({ state: String(v), attributes: { unit_of_measurement: "Wh", device_class: "energy" } });

const wattpilot = ({ platform = "wattpilot", power = 0, conn = "no car", car = "Idle", buttons = ["start", "stop", "force"], amps = 16 } = {}) => {
  const p = "wattpilot";
  const states = {
    [`sensor.${p}_charging_power`]: w(power),
    [`sensor.${p}_connection_charged`]: wh(5230),
    [`sensor.${p}_totally_charged`]: wh(1234500),
    [`sensor.${p}_carconnected`]: conn,
    [`sensor.${p}_carstate`]: car,
    [`select.${p}_charging_mode`]: { state: "Eco", attributes: { options: ["Default", "Eco", "Next Trip"] } },
    [`number.${p}_max_charging_current`]: { state: String(amps), attributes: { min: 6, max: 16, step: 1, unit_of_measurement: "A" } },
  };
  if (buttons.includes("start")) states[`button.${p}_start_charging`] = "unknown";
  if (buttons.includes("stop")) states[`button.${p}_stop_charging`] = "unknown";
  if (buttons.includes("force")) states[`button.${p}_start_charging_force`] = "unknown";
  const entities = Object.fromEntries(Object.keys(states).map((id) => [id, { device_id: "wp", platform }]));
  return fakeHass({ devices: { wp: { id: "wp", name: "Wattpilot" } }, entities, states });
};

test("a Wattpilot is found and its entities land in the right slots, the forced start left out", () => {
  const hass = wattpilot();
  assert.deepEqual(wallboxes(hass), ["wp"]);
  assert.deepEqual(wbSlots(hass, "wp"), {
    power: "sensor.wattpilot_charging_power",
    session: "sensor.wattpilot_connection_charged",
    total: "sensor.wattpilot_totally_charged",
    carconn: "sensor.wattpilot_carconnected",
    carstate: "sensor.wattpilot_carstate",
    usemode: "select.wattpilot_charging_mode",
    amps: "number.wattpilot_max_charging_current",
    startbtn: "button.wattpilot_start_charging",
    stopbtn: "button.wattpilot_stop_charging",
  });
  assert.deepEqual(useModes(hass, "select.wattpilot_charging_mode").map((o) => [o.value, o.active]), [["Default", false], ["Eco", true], ["Next Trip", false]]);
});

test("the same Wattpilot names from another integration are not a wallbox", () => {
  const hass = wattpilot({ platform: "something_else" });
  assert.deepEqual(wallboxes(hass), []);
  const s = wbSlots(hass, "wp");
  for (const k of ["session", "total", "carconn", "usemode", "amps", "startbtn", "stopbtn"]) assert.equal(s[k], undefined, k);
});

test("the Wattpilot's plug state: charging, plugged in, no car, no data", () => {
  assert.equal(wattpilotState("charging"), "charging");
  assert.equal(wattpilotState("ready"), "plugged");
  assert.equal(wattpilotState("complete"), "plugged");
  assert.equal(wattpilotState("no car"), "ready");
  assert.equal(wattpilotState("No Car"), "ready", "case does not matter");
  assert.equal(wattpilotState("unavailable"), null);
  assert.equal(wattpilotState(undefined), null);
  // Without carConnected, the car state.
  assert.equal(wattpilotState("unknown", "Charging"), "charging");
  assert.equal(wattpilotState(undefined, "Wait Car"), "plugged");
  assert.equal(wattpilotState(undefined, "Complete"), "plugged");
  assert.equal(wattpilotState(undefined, "Idle"), "ready");
  assert.equal(wattpilotState(undefined, "Error"), null);
  // On the tile.
  assert.equal(wallboxText(wattpilot({ conn: "ready", car: "Wait Car" }), "wp"), t("car_plugged"));
  assert.equal(wallboxText(wattpilot({ conn: "charging", power: 7400 }), "wp"), `${t("car_charging")} · 7.4 kW`);
  assert.equal(wallboxText(wattpilot(), "wp"), t("wb_ready"));
  assert.equal(chargerState(wattpilot({ conn: "complete" }), wbSlots(wattpilot(), "wp")), "plugged");
});

test("Wattpilot start and stop: only with both buttons, the one that fits what it does now", () => {
  const idle = wattpilot({ conn: "ready" });
  assert.deepEqual(startStop(idle, wbSlots(idle, "wp")), { stop: false, id: "button.wattpilot_start_charging" });
  const busy = wattpilot({ conn: "charging" });
  assert.deepEqual(startStop(busy, wbSlots(busy, "wp")), { stop: true, id: "button.wattpilot_stop_charging" });
  for (const buttons of [["start", "force"], ["stop"], []]) {
    const hass = wattpilot({ buttons });
    assert.equal(startStop(hass, wbSlots(hass, "wp")), null, buttons.join("+") || "none");
  }
  // Other wallboxes have no buttons of their own.
  assert.equal(startStop(evcc({}), wbSlots(evcc({}), "lp1")), null);
});

test("minus and plus walk the Wattpilot's charging current between 6 and 16 A", () => {
  const id = "number.wattpilot_max_charging_current";
  assert.equal(limitStep(wattpilot({ amps: 16 }), id, 1), null);
  assert.equal(limitStep(wattpilot({ amps: 16 }), id, -1), 15);
  assert.equal(limitStep(wattpilot({ amps: 6 }), id, -1), null);
  assert.equal(limitStep(wattpilot({ amps: 6 }), id, 1), 7);
});

test("the wallbox icon comes from its power entity when one is set in Home Assistant (#49)", async () => {
  const { wallboxIcon } = await import(LIB + "wallbox.js");
  const hass = evcc({});
  const s = wbSlots(hass, "lp1");
  assert.equal(wallboxIcon(hass, s), "mdi:ev-station");
  hass.entities[s.power] = { ...hass.entities[s.power], icon: "mdi:ev-plug-type2" };
  assert.equal(wallboxIcon(hass, s), "mdi:ev-plug-type2");
});

test("without evcc the wallbox takes the Kia that is plugged in, not the smart that says False (#49)", async () => {
  const { pluggedCar } = await import(LIB + "wallbox.js");
  const { fakeHass } = await import("./fake.mjs");
  const pct = (v) => ({ state: String(v), attributes: { unit_of_measurement: "%" } });
  const km = (v) => ({ state: String(v), attributes: { unit_of_measurement: "km" } });
  const e = (key) => ({ device_id: "ev3", platform: "kia_uvo", translation_key: key });
  const hass = fakeHass({
    states: { "sensor.ev3_ev_battery_level": pct(71), "sensor.ev3_total_driving_range": km(400), "binary_sensor.ev3_ev_battery_plug": "on", "device_tracker.ev3_location": "home",
      "sensor.smart_battery_level": pct(40), "sensor.smart_range": km(120), "sensor.smart_charger_connected": "False", "device_tracker.smart": "home" },
    entities: { "sensor.ev3_ev_battery_level": e("ev_battery_percentage"), "sensor.ev3_total_driving_range": e("total_driving_range"),
      "binary_sensor.ev3_ev_battery_plug": e("ev_battery_is_plugged_in"), "device_tracker.ev3_location": e("location"),
      "sensor.smart_battery_level": { device_id: "smart" }, "sensor.smart_range": { device_id: "smart" }, "sensor.smart_charger_connected": { device_id: "smart" }, "device_tracker.smart": { device_id: "smart" } },
  });
  assert.equal(pluggedCar(hass), "ev3");
});
