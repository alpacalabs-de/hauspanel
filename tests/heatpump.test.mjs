// Heat pumps: which devices count as one, and what an EMS-ESP compressor activity says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { heatPumps, heatPumpOf, hpSlots, heatPumpText, activityState, chargeSwitch, runningParts, circuitSpread, setRegisters, hpState, partOn, boostCall } = await import(LIB + "heatpump.js");
const { t } = await import(LIB + "i18n.js");

const deg = (v) => ({ state: String(v), attributes: { unit_of_measurement: "°C", device_class: "temperature" } });
const w = (v) => ({ state: String(v), attributes: { unit_of_measurement: "W", device_class: "power" } });

/** A Buderus boiler as EMS-ESP builds it over MQTT discovery: no water heater, no water pumps. */
const ems = ({ platform = "mqtt", activity = "off", dhw = false } = {}) => {
  const p = dhw ? "dhw_" : "ww";
  const sensors = {
    [`sensor.boiler_curflowtemp`]: deg(38.5),
    [`sensor.boiler_rettemp`]: deg(32.1),
    [`sensor.boiler_outdoortemp`]: deg(4),
    [`sensor.boiler_${p}curtemp2`]: deg(51),
    [`sensor.boiler_hpcompspd`]: { state: "42", attributes: { unit_of_measurement: "%" } },
    [`sensor.boiler_hpcurrpower`]: w(1800),
    [`sensor.boiler_hpactivity`]: String(activity),
  };
  const bin = { [`binary_sensor.boiler_${p}3wayvalve`]: "off" };
  return fakeHass({
    devices: { boiler: { name: "Boiler" } },
    entities: Object.fromEntries(Object.keys({ ...sensors, ...bin }).map((id) => [id, { device_id: "boiler", platform }])),
    states: { ...sensors, ...bin },
  });
};

test("an EMS-ESP boiler without a water heater is a heat pump", () => {
  const hass = ems({ activity: "heating" });
  assert.deepEqual(heatPumps(hass), [{ dev: "boiler", wh: null, climate: null }]);
  assert.deepEqual(hpSlots(hass, "boiler"), {
    flow: "sensor.boiler_curflowtemp",
    ret: "sensor.boiler_rettemp",
    outside: "sensor.boiler_outdoortemp",
    tank: "sensor.boiler_wwcurtemp2",
    demand: "sensor.boiler_hpcompspd",
    valve3: "binary_sensor.boiler_ww3wayvalve",
    power: "sensor.boiler_hpcurrpower",
    activity: "sensor.boiler_hpactivity",
  });
  // Any of its entities opens the popup.
  assert.deepEqual(heatPumpOf(hass, "sensor.boiler_hpactivity"), { dev: "boiler", wh: null, climate: null });
});

/** An EMS-ESP boiler that also reports its heating circuit pump and its hot water circulation. */
const emsPumps = ({ platform = "mqtt", pc1 = "off", circ = "off", demand = 0, dhw = false } = {}) => {
  const p = dhw ? "dhw_" : "ww";
  const states = {
    "sensor.boiler_curflowtemp": deg(38.5),
    "sensor.boiler_hpcompspd": { state: String(demand), attributes: { unit_of_measurement: "%" } },
    "sensor.boiler_hpcurrpower": w(1800),
    "sensor.boiler_hpactivity": "heating",
    "binary_sensor.boiler_pc1on": pc1,
    [`switch.boiler_${p}circ`]: circ,
  };
  return fakeHass({
    devices: { boiler: { name: "Boiler" } },
    entities: Object.fromEntries(Object.keys(states).map((id) => [id, { device_id: "boiler", platform }])),
    states,
  });
};

test("EMS-ESP: the heating circuit pump and the hot water circulation are found", () => {
  const s = hpSlots(emsPumps(), "boiler");
  assert.equal(s.pc1, "binary_sensor.boiler_pc1on");
  assert.equal(s.circ, "switch.boiler_wwcirc");
  assert.equal(hpSlots(emsPumps({ dhw: true }), "boiler").circ, "switch.boiler_dhw_circ");
  // Same names from another integration are not a heat pump's pumps.
  const other = hpSlots(emsPumps({ platform: "template" }), "boiler");
  assert.equal(other.pc1, undefined);
  assert.equal(other.circ, undefined);
});

test("EMS-ESP: Running now names the compressor, the circuit pump and the circulation", () => {
  const labels = (hass, running) => runningParts(hass, hpSlots(hass, "boiler"), [], running).map(([, l]) => l);
  // It heats: without the compressor the list would be empty, since EMS-ESP has no water pumps.
  assert.deepEqual(labels(emsPumps(), true), [t("hp_compressor")]);
  // A compressor that still reports a speed counts as running as well.
  assert.deepEqual(labels(emsPumps({ demand: 42 }), false), [t("hp_compressor")]);
  // Everything that is on, in order.
  assert.deepEqual(labels(emsPumps({ pc1: "on", circ: "on" }), true),
    [t("hp_compressor"), t("hp_circuit_pump"), t("hp_circ")]);
  assert.deepEqual(labels(emsPumps({ pc1: "on" }), false), [t("hp_circuit_pump")]);
  // Resting, with no speed: nothing runs.
  assert.deepEqual(labels(emsPumps(), false), []);
});

test("heat pumps with water pumps keep their old Running now list", () => {
  const hass = fakeHass({
    devices: { hp: { name: "Heat pump" } },
    entities: {
      "binary_sensor.hp_wasserpumpe_1": { device_id: "hp", platform: "modbus" },
      "binary_sensor.hp_wasserpumpe_2": { device_id: "hp", platform: "modbus" },
      "binary_sensor.hp_3_wege_ventil": { device_id: "hp", platform: "modbus" },
      "binary_sensor.hp_heizstab": { device_id: "hp", platform: "modbus" },
      "sensor.hp_nachfrageanteil": { device_id: "hp", platform: "modbus" },
    },
    states: {
      "binary_sensor.hp_wasserpumpe_1": "on",
      "binary_sensor.hp_wasserpumpe_2": "off",
      "binary_sensor.hp_3_wege_ventil": "on",
      "binary_sensor.hp_heizstab": "off",
      "sensor.hp_nachfrageanteil": { state: "80", attributes: { unit_of_measurement: "%" } },
    },
  });
  const s = hpSlots(hass, "hp");
  const pumpIds = ["binary_sensor.hp_wasserpumpe_1", "binary_sensor.hp_wasserpumpe_2"];
  // No compressor line here, even though it runs and reports a demand: it has no activity sensor.
  assert.deepEqual(runningParts(hass, s, pumpIds, true).map(([, l]) => l),
    [t("hp_pump_n", { n: 1 }), t("hp_valve")]);
});

test("newer EMS-ESP writes dhw where older ones wrote ww", () => {
  const s = hpSlots(ems({ dhw: true }), "boiler");
  assert.equal(s.tank, "sensor.boiler_dhw_curtemp2");
  assert.equal(s.valve3, "binary_sensor.boiler_dhw_3wayvalve");
});

test("the same sensor names from another integration are not a heat pump", () => {
  const hass = ems({ platform: "template", activity: "heating" });
  assert.deepEqual(heatPumps(hass), []);
  assert.deepEqual(hpSlots(hass, "boiler"), {});
});

test("the compressor activity says what it is doing", () => {
  const text = (activity) => heatPumpText(ems({ activity }), { dev: "boiler", wh: null, climate: null });
  assert.equal(text("heating"), `${t("hp_heating")} · 51° ${t("hp_tank_short")}`);
  assert.equal(text("hot water"), `${t("hp_hot_water")} · 51° ${t("hp_tank_short")}`);
  assert.equal(text("off"), `${t("hp_idle")} · 51° ${t("hp_tank_short")}`);
  // Defrosting says so instead of "heating", a compressor fault instead of "resting".
  assert.equal(text("defrost"), `${t("hp_defrost")} · 51° ${t("hp_tank_short")}`);
  assert.equal(text("compressor alarm"), `${t("hp_alarm")} · 51° ${t("hp_tank_short")}`);
});

test("activityState knows idle, hot water and everything in between", () => {
  // Spelling from EMS-ESP: underscores, capitals and extra spaces all mean the same.
  assert.equal(activityState("Hot Water"), "hot_water");
  assert.equal(activityState("hot_water"), "hot_water");
  assert.equal(activityState("heating & dhw"), "hot_water");
  assert.equal(activityState("heating"), "running");
  assert.equal(activityState("cooling"), "running");
  assert.equal(activityState("pool heating"), "running");
  // Defrosting is the compressor working, a fault is not.
  assert.equal(activityState("defrost"), "defrost");
  assert.equal(activityState("Defrosting"), "defrost");
  assert.equal(activityState("compressor alarm"), "alarm");
  assert.equal(activityState("Alarm"), "alarm");
  assert.equal(activityState("alarming system"), "running");
  assert.equal(activityState(" OFF "), "idle");
  assert.equal(activityState("none"), "idle");
  assert.equal(activityState("not installed"), "idle");
  assert.equal(activityState("unavailable"), "idle");
  assert.equal(activityState("unknown"), "idle");
  // No sensor at all: the pumps and the valve decide, as before.
  assert.equal(activityState(undefined), null);
  assert.equal(activityState(null), null);
});

/** The kind of heat pump HausPanel already knew: a water heater plus German register names. */
const classic = ({ pump = "off", valve = "off" } = {}) =>
  fakeHass({
    devices: { hp: { name: "Heat pump" } },
    entities: {
      "water_heater.wp": { device_id: "hp", platform: "weishaupt" },
      "sensor.wp_vorlauftemperatur": { device_id: "hp", platform: "weishaupt" },
      "sensor.wp_speichertemperatur": { device_id: "hp", platform: "weishaupt" },
      "binary_sensor.wp_wasserpumpe_1": { device_id: "hp", platform: "weishaupt" },
      "binary_sensor.wp_3_wege_ventil": { device_id: "hp", platform: "weishaupt" },
      "climate.heizkreis": { device_id: "zone", platform: "weishaupt" },
    },
    states: {
      "water_heater.wp": "heat_pump",
      "sensor.wp_vorlauftemperatur": deg(40),
      "sensor.wp_speichertemperatur": deg(48),
      "binary_sensor.wp_wasserpumpe_1": pump,
      "binary_sensor.wp_3_wege_ventil": valve,
      "climate.heizkreis": "heat",
    },
  });

test("a water heater heat pump keeps working the way it did", () => {
  const hass = classic({ pump: "on" });
  assert.deepEqual(heatPumps(hass), [{ dev: "hp", wh: "water_heater.wp", climate: "climate.heizkreis" }]);
  const p = heatPumps(hass)[0];
  assert.equal(heatPumpText(hass, p), `${t("hp_heating")} · 48° ${t("hp_tank_short")}`);
  assert.equal(heatPumpText(classic({ pump: "on", valve: "on" }), p), `${t("hp_hot_water")} · 48° ${t("hp_tank_short")}`);
  assert.equal(heatPumpText(classic(), p), `${t("hp_idle")} · 48° ${t("hp_tank_short")}`);
});

/** EMS-ESP puts the hot water charge switch on the thermostat, a device of its own. */
const charged = (opts = {}, { switches = ["switch.thermostat_wwcharge"], platform = "mqtt" } = {}) => {
  const hass = ems(opts);
  hass.devices.thermostat = { name: "Thermostat" };
  for (const id of switches) {
    hass.entities[id] = { entity_id: id, device_id: "thermostat", platform };
    hass.states[id] = { entity_id: id, state: "off", attributes: {} };
  }
  return hass;
};
const add = (hass, dev, states, platform = "mqtt") => {
  for (const [id, v] of Object.entries(states)) {
    hass.entities[id] = { entity_id: id, device_id: dev, platform };
    hass.states[id] = { entity_id: id, ...v };
  }
  return hass;
};

test("the hot water charge switch is found when there is no doubt", () => {
  assert.equal(chargeSwitch(charged()), "switch.thermostat_wwcharge");
  // Newer EMS-ESP spells it dhw here too.
  assert.equal(chargeSwitch(charged({}, { switches: ["switch.thermostat_dhw_charge"] })), "switch.thermostat_dhw_charge");
});

test("an unclear charge switch gets no button", () => {
  // Two switches: there is no telling which heat pump they belong to.
  assert.equal(chargeSwitch(charged({}, { switches: ["switch.thermostat_wwcharge", "switch.thermostat_2_dhwcharge"] })), null);
  // The same name from another integration.
  assert.equal(chargeSwitch(charged({}, { platform: "template" })), null);
  // Two EMS-ESP heat pumps.
  const two = add(charged(), "boiler2", { "sensor.boiler2_curflowtemp": deg(30), "sensor.boiler2_hpcurrpower": w(500) });
  assert.equal(chargeSwitch(two), null);
  // A water heater does the job itself.
  const wh = add(charged(), "boiler", { "water_heater.boiler_dhw": { state: "eco", attributes: {} } });
  assert.equal(chargeSwitch(wh), null);
  // No switch at all.
  assert.equal(chargeSwitch(ems()), null);
});

test("a device is listed once, even with a water heater and EMS-ESP names", () => {
  const hass = ems({ activity: "heating" });
  hass.entities["water_heater.boiler_dhw"] = { entity_id: "water_heater.boiler_dhw", device_id: "boiler", platform: "mqtt" };
  hass.states["water_heater.boiler_dhw"] = { entity_id: "water_heater.boiler_dhw", state: "eco", attributes: {} };
  assert.deepEqual(heatPumps(hass), [{ dev: "boiler", wh: "water_heater.boiler_dhw", climate: null }]);
});

/** A heat pump that also reports the heating circuit behind its tank (#55). */
const withCircuit = (ids, platform = "modbus") => {
  const states = Object.fromEntries(ids.map((id, i) => [id, id.startsWith("water_heater.") ? "heat_pump" : deg(30 + i)]));
  return fakeHass({
    devices: { hp: { name: "Heat pump" } },
    entities: Object.fromEntries(ids.map((id) => [id, { device_id: "hp", platform }])),
    states,
  });
};

test("heating circuit: flow and return are found, and not taken for the heat pump's own", () => {
  const en = hpSlots(withCircuit(["water_heater.hp", "sensor.hp_flow_temperature", "sensor.hp_return_temperature", "sensor.hp_heating_flow_temperature", "sensor.hp_heating_return_temperature"]), "hp");
  assert.equal(en.flow, "sensor.hp_flow_temperature");
  assert.equal(en.ret, "sensor.hp_return_temperature");
  assert.equal(en.hcFlow, "sensor.hp_heating_flow_temperature");
  assert.equal(en.hcReturn, "sensor.hp_heating_return_temperature");
  // Only the circuit's sensors: the heat pump's own flow and return stay empty, whatever comes first.
  const only = hpSlots(withCircuit(["sensor.hp_heating_flow_temperature", "sensor.hp_heating_return_temperature"]), "hp");
  assert.deepEqual(only, { hcFlow: "sensor.hp_heating_flow_temperature", hcReturn: "sensor.hp_heating_return_temperature" });
  // German names, with and without "temperatur", and the S1 supply of some controllers.
  const de = hpSlots(withCircuit(["sensor.wp_vorlauftemperatur", "sensor.wp_rucklauftemperatur", "sensor.wp_heizkreis_vorlauftemperatur", "sensor.wp_heizkreis_rucklauf"]), "hp");
  assert.equal(de.flow, "sensor.wp_vorlauftemperatur");
  assert.equal(de.ret, "sensor.wp_rucklauftemperatur");
  assert.equal(de.hcFlow, "sensor.wp_heizkreis_vorlauftemperatur");
  assert.equal(de.hcReturn, "sensor.wp_heizkreis_rucklauf");
  assert.equal(hpSlots(withCircuit(["sensor.wp_heizkreis_vorlauf"]), "hp").hcFlow, "sensor.wp_heizkreis_vorlauf");
  assert.equal(hpSlots(withCircuit(["sensor.ctrl_supply_temp_s1"]), "hp").hcFlow, "sensor.ctrl_supply_temp_s1");
});

test("heating circuit: no circuit sensors, nothing changes", () => {
  const s = hpSlots(classic(), "hp");
  assert.equal(s.hcFlow, undefined);
  assert.equal(s.hcReturn, undefined);
  assert.equal(s.flow, "sensor.wp_vorlauftemperatur");
  // EMS-ESP keeps its own names.
  const e = hpSlots(ems(), "boiler");
  assert.equal(e.flow, "sensor.boiler_curflowtemp");
  assert.equal(e.ret, "sensor.boiler_rettemp");
  assert.equal(e.hcFlow, undefined);
});

test("heating circuit: a water heater whose device only reports the circuit's flow is still a heat pump", () => {
  const hass = withCircuit(["water_heater.hp", "sensor.hp_heating_flow_temperature"]);
  assert.deepEqual(heatPumps(hass), [{ dev: "hp", wh: "water_heater.hp", climate: null }]);
});

test("heating circuit: the spread is flow minus return", () => {
  const hass = withCircuit(["sensor.hp_heating_flow_temperature", "sensor.hp_heating_return_temperature"]);
  hass.states["sensor.hp_heating_flow_temperature"] = { state: "35.4", attributes: {} };
  hass.states["sensor.hp_heating_return_temperature"] = { state: "29.9", attributes: {} };
  const s = hpSlots(hass, "hp");
  assert.equal(circuitSpread(hass, s), 5.5);
  hass.states["sensor.hp_heating_return_temperature"] = { state: "unavailable", attributes: {} };
  assert.equal(circuitSpread(hass, s), null);
  assert.equal(circuitSpread(hass, {}), null);
});

/** A Nibe VVM320 (F series with EB101) as nibe_heatpump builds it: entity ids from the coil names, register at the end. */
const NIBE_IDS = {
  "sensor.bt1_outdoor_temperature_40004": deg(3),
  "sensor.bt2_supply_temp_s1_40008": deg(33.5),
  "sensor.bt3_return_temp_40012": deg(28),
  "sensor.bt7_hw_top_40013": deg(49),
  "sensor.eb101_bt12_condenser_out_44058": deg(41),
  "sensor.eb101_bt3_return_temp_44055": deg(35),
  "sensor.fan_speed_41002": { state: "60", attributes: { unit_of_measurement: "%" } },
  "sensor.prio_43086": "Heat",
  "sensor.int_el_add_power_43084": { state: "0", attributes: { unit_of_measurement: "kW" } },
};
const nibe = ({ platform = "nibe_heatpump", prio = "Heat", rod = "0", wh = true, ids = NIBE_IDS } = {}) => {
  const states = { ...ids };
  if (wh) states["water_heater.hot_water"] = { state: "heat_pump", attributes: { operation_list: ["high_demand", "heat_pump"] } };
  const hass = fakeHass({
    devices: { vvm: { name: "VVM320" } },
    entities: Object.fromEntries(Object.keys(states).map((id) => [id, { device_id: "vvm", platform, entity_category: id.startsWith("sensor.") ? "diagnostic" : null }])),
    states,
  });
  const prioId = Object.keys(ids).find((id) => /43086$/.test(id)) || "sensor.prio_43086";
  const rodId = Object.keys(ids).find((id) => /43084$/.test(id)) || "sensor.int_el_add_power_43084";
  if (hass.states[prioId]) hass.states[prioId].state = prio;
  if (hass.states[rodId]) hass.states[rodId].state = rod;
  return hass;
};

test("Nibe: the heat pump is found by its register numbers", () => {
  setRegisters({});
  const hass = nibe();
  assert.deepEqual(heatPumps(hass), [{ dev: "vvm", wh: "water_heater.hot_water", climate: null }]);
  assert.deepEqual(hpSlots(hass, "vvm"), {
    outside: "sensor.bt1_outdoor_temperature_40004",
    hcFlow: "sensor.bt2_supply_temp_s1_40008",
    hcReturn: "sensor.bt3_return_temp_40012",
    tank: "sensor.bt7_hw_top_40013",
    flow: "sensor.eb101_bt12_condenser_out_44058",
    ret: "sensor.eb101_bt3_return_temp_44055",
    fan: "sensor.fan_speed_41002",
    prio: "sensor.prio_43086",
    rod: "sensor.int_el_add_power_43084",
  });
  // Without its water heater the registers are enough.
  assert.deepEqual(heatPumps(nibe({ wh: false })), [{ dev: "vvm", wh: null, climate: null }]);
});

test("Nibe: renamed entities are found through the backend's register numbers", () => {
  const ids = { "sensor.aussen": deg(3), "sensor.speicher": deg(49), "sensor.vorlauf_wp": deg(41), "sensor.prioritat": "Heat" };
  setRegisters({ "sensor.aussen": 40004, "sensor.speicher": 40013, "sensor.vorlauf_wp": 44058, "sensor.prioritat": 43086 });
  try {
    const hass = nibe({ ids });
    assert.deepEqual(hpSlots(hass, "vvm"), { outside: "sensor.aussen", tank: "sensor.speicher", flow: "sensor.vorlauf_wp", prio: "sensor.prioritat" });
    assert.equal(heatPumps(hass).length, 1);
  } finally { setRegisters({}); }
});

test("Nibe: the priority drives valve and pump, the rod's power the rod", () => {
  const parts = (hass) => { const s = hpSlots(hass, "vvm"); return runningParts(hass, s, [], hpState(hass, s, []).running).map(([, l]) => l); };
  const heat = nibe({ prio: "Heat" });
  assert.deepEqual(hpState(heat, hpSlots(heat, "vvm"), []), { act: null, running: true, hot: false });
  assert.deepEqual(parts(heat), [t("hp_pump_n", { n: 1 })]);
  for (const prio of ["Hot Water", "HOT WATER", "hot_water"]) {
    const hw = nibe({ prio });
    assert.deepEqual(hpState(hw, hpSlots(hw, "vvm"), []), { act: null, running: true, hot: true }, prio);
  }
  assert.deepEqual(parts(nibe({ prio: "Hot Water" })), [t("hp_pump_n", { n: 1 }), t("hp_valve")]);
  for (const prio of ["Off", "OFF", "unavailable"]) {
    const off = nibe({ prio });
    assert.deepEqual(hpState(off, hpSlots(off, "vvm"), []), { act: null, running: false, hot: false }, prio);
    assert.deepEqual(parts(off), [], prio);
  }
  const rod = nibe({ rod: "2.5" });
  assert.equal(partOn(rod, hpSlots(rod, "vvm"), "rod"), true);
  assert.deepEqual(parts(rod), [t("hp_pump_n", { n: 1 }), t("hp_rod")]);
  assert.equal(heatPumpText(nibe({ prio: "Hot Water" }), heatPumps(nibe())[0]), `${t("hp_hot_water")} · 49° ${t("hp_tank_short")}`);
  assert.equal(heatPumpText(nibe({ prio: "Off" }), heatPumps(nibe())[0]), `${t("hp_idle")} · 49° ${t("hp_tank_short")}`);
});

test("Nibe: the same register endings from another integration are nothing", () => {
  setRegisters({});
  const hass = nibe({ platform: "modbus" });
  assert.deepEqual(heatPumps(hass), []);
  assert.deepEqual(hpSlots(hass, "vvm"), {});
  // Register numbers the backend sent for another platform's entity change nothing either.
  setRegisters({ "sensor.bt7_hw_top_40013": 40013 });
  try { assert.deepEqual(hpSlots(nibe({ platform: "modbus" }), "vvm"), {}); } finally { setRegisters({}); }
});

test("Nibe: EMS-ESP and the other heat pumps are untouched", () => {
  setRegisters({});
  assert.deepEqual(heatPumps(ems({ activity: "heating" })), [{ dev: "boiler", wh: null, climate: null }]);
  const c = classic({ pump: "on", valve: "on" });
  const s = hpSlots(c, "hp");
  assert.equal(s.prio, undefined);
  assert.deepEqual(hpState(c, s, ["binary_sensor.wp_wasserpumpe_1"]), { act: null, running: true, hot: true });
  assert.equal(partOn(c, s, "valve3"), true);
});

test("hot water button: starting takes two taps, back to auto one, both ways (#28)", () => {
  // EMS-ESP: the charge switch.
  const off = charged();
  assert.deepEqual(boostCall(off, { dev: "boiler", wh: null }, "switch.thermostat_wwcharge"),
    { start: true, call: ["switch", "turn_on", { entity_id: "switch.thermostat_wwcharge" }] });
  off.states["switch.thermostat_wwcharge"].state = "on";
  assert.deepEqual(boostCall(off, { dev: "boiler", wh: null }, "switch.thermostat_wwcharge"),
    { start: false, call: ["switch", "turn_off", { entity_id: "switch.thermostat_wwcharge" }] });
  // A water heater: force_hot_water and back to auto.
  const wh = classic();
  wh.states["water_heater.wp"].attributes = { operation_list: ["auto", "force_hot_water"], operation_mode: "auto" };
  const p = heatPumps(wh)[0];
  assert.deepEqual(boostCall(wh, p, null), { start: true, call: ["water_heater", "set_operation_mode", { entity_id: "water_heater.wp", operation_mode: "force_hot_water" }] });
  wh.states["water_heater.wp"].attributes.operation_mode = "force_hot_water";
  assert.deepEqual(boostCall(wh, p, null), { start: false, call: ["water_heater", "set_operation_mode", { entity_id: "water_heater.wp", operation_mode: "auto" }] });
});

test("EMS-ESP hot water: the charge length sits in the button, not in a note of the same name (#28)", async () => {
  const { boostLabel } = await import(LIB + "heatpump.js");
  assert.equal(boostLabel(false, 60), `${t("hp_boost")} · 60 min`);
  assert.equal(boostLabel(false, 45, (n) => `${n},0`), `${t("hp_boost")} · 45,0 min`);
  assert.equal(boostLabel(false, null), t("hp_boost"));
  // Running: back to auto, without a length.
  assert.equal(boostLabel(true, 60), t("hp_boost_stop"));
});

/** A ViCare gas boiler (#130): water heater and flow temperature like a heat pump, but a burner. */
const vitodens = ({ tk = true } = {}) =>
  fakeHass({
    devices: { gas: { name: "Vitodens 300W" } },
    entities: {
      "water_heater.vitodens_domestic_hot_water": { device_id: "gas", platform: "vicare" },
      "sensor.vitodens_supply_temperature": { device_id: "gas", platform: "vicare" },
      "sensor.vitodens_flow_temperature": { device_id: "gas", platform: "vicare" },
      [tk ? "binary_sensor.vitodens_aktiv" : "binary_sensor.vitodens_brenner"]: { device_id: "gas", platform: "vicare", ...(tk ? { translation_key: "burner" } : {}) },
      "climate.vitodens_heating": { device_id: "gas", platform: "vicare" },
    },
    states: {
      "water_heater.vitodens_domestic_hot_water": "eco",
      "sensor.vitodens_supply_temperature": deg(52),
      "sensor.vitodens_flow_temperature": deg(52),
      [tk ? "binary_sensor.vitodens_aktiv" : "binary_sensor.vitodens_brenner"]: "on",
      "climate.vitodens_heating": "heat",
    },
  });

test("a gas boiler with a burner is not a heat pump", () => {
  assert.deepEqual(heatPumps(vitodens()), []);
  assert.deepEqual(heatPumps(vitodens({ tk: false })), []);
  assert.equal(heatPumpOf(vitodens(), "climate.vitodens_heating"), null);
});

test("a heat pump without a burner still counts, EMS-ESP stays untouched", () => {
  assert.equal(heatPumps(classic()).length, 1);
  const e = ems();
  e.entities["sensor.boiler_burngas"] = { entity_id: "sensor.boiler_burngas", device_id: "boiler", platform: "mqtt" };
  assert.equal(heatPumps(e).length, 1);
});
