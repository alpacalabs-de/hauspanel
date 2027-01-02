// The robot vacuum popup: rooms to clean (A216, #145).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { cleanAreas, pickedAreas, CLEAN_AREA, vacuumSlots } = await import(LIB + "vacuum.js");
const { durationMin } = await import(LIB + "popkit.js");

test("A216: the mapped areas of a robot that can clean by area, in Home Assistant's order", () => {
  const hass = fakeHass({ areas: { kitchen: { area_id: "kitchen", name: "Kitchen" }, bath: { area_id: "bath", name: "Bath" }, hall: { area_id: "hall", name: "Hall" } } });
  const st = { attributes: { supported_features: CLEAN_AREA | 8192 } };
  const options = { vacuum: { area_mapping: { bath: ["3"], kitchen: ["1", "2"], hall: [] } } };
  assert.deepEqual(cleanAreas(hass, st, options), [{ id: "kitchen", name: "Kitchen" }, { id: "bath", name: "Bath" }]);
  assert.deepEqual(cleanAreas(hass, { attributes: { supported_features: 8192 } }, options), [], "without the feature: as before");
  assert.deepEqual(cleanAreas(hass, st, {}), [], "nothing mapped yet");
  assert.deepEqual(cleanAreas(hass, st, undefined), []);
});

test("A216: picked areas keep the order they were tapped in, and ones that are gone drop out", () => {
  const areas = [{ id: "kitchen" }, { id: "bath" }];
  assert.deepEqual(pickedAreas(["bath", "kitchen"], areas), ["bath", "kitchen"]);
  assert.deepEqual(pickedAreas(["garage", "kitchen"], areas), ["kitchen"]);
  assert.deepEqual(pickedAreas([], areas), []);
});

test("A228: Roborock and Ecovacs sensors by their keys in any language, English endings as before", () => {
  const hass = fakeHass({
    states: {
      "vacuum.robbi": "docked", "sensor.robbi_reinigungsbereich": "23", "sensor.robbi_reinigungszeit": "1260", "sensor.robbi_status": "charging",
      "sensor.robbi_batterie": "88", "sensor.robbi_gesamtreinigungsbereich": "900",
      "vacuum.x20": "docked", "sensor.x20_cleaning_area": "12", "sensor.x20_cleaning_time": "30", "sensor.x20_filter_life_level": "70",
    },
    entities: {
      "vacuum.robbi": { device_id: "r", platform: "roborock" },
      "sensor.robbi_reinigungsbereich": { device_id: "r", platform: "roborock", translation_key: "cleaning_area" },
      "sensor.robbi_reinigungszeit": { device_id: "r", platform: "roborock", translation_key: "cleaning_time" },
      "sensor.robbi_status": { device_id: "r", platform: "roborock", translation_key: "status" },
      "sensor.robbi_gesamtreinigungsbereich": { device_id: "r", platform: "roborock", translation_key: "total_cleaning_area" },
      "sensor.robbi_batterie": { device_id: "r", platform: "roborock" },
      "vacuum.x20": { device_id: "x", platform: "xiaomi_miot" },
      "sensor.x20_cleaning_area": { device_id: "x", platform: "xiaomi_miot" },
      "sensor.x20_cleaning_time": { device_id: "x", platform: "xiaomi_miot" },
      "sensor.x20_filter_life_level": { device_id: "x", platform: "xiaomi_miot" },
    },
  });
  hass.states["sensor.robbi_batterie"].attributes.device_class = "battery";
  const r = vacuumSlots(hass, "r");
  assert.equal(r.area, "sensor.robbi_reinigungsbereich");
  assert.equal(r.time, "sensor.robbi_reinigungszeit");
  assert.equal(r.status, "sensor.robbi_status");
  assert.equal(r.battery, "sensor.robbi_batterie");
  const x = vacuumSlots(hass, "x");
  assert.equal(x.area, "sensor.x20_cleaning_area");
  assert.equal(x.time, "sensor.x20_cleaning_time");
  assert.equal(x.filter, "sensor.x20_filter_life_level");
});

test("A228: the cleaning time is read by its unit: seconds, minutes, hours, none", () => {
  const hass = fakeHass({ states: { "sensor.s": "1260", "sensor.m": "21", "sensor.h": "0.5", "sensor.n": "21", "sensor.x": "unknown" } });
  hass.states["sensor.s"].attributes.unit_of_measurement = "s";
  hass.states["sensor.m"].attributes.unit_of_measurement = "min";
  hass.states["sensor.h"].attributes.unit_of_measurement = "h";
  assert.equal(durationMin(hass, "sensor.s"), 21);
  assert.equal(durationMin(hass, "sensor.m"), 21);
  assert.equal(durationMin(hass, "sensor.h"), 30);
  assert.equal(durationMin(hass, "sensor.n"), 21);
  assert.equal(durationMin(hass, "sensor.x"), null);
  assert.equal(durationMin(hass, undefined), null);
});

test("A238: Roborock's mop intensity, mop mode and cleaning mode, config entities too, only from roborock, in that order", async () => {
  const { roborockSelects } = await import(LIB + "vacuum.js");
  const e = (key, extra = {}) => ({ device_id: "r", platform: "roborock", translation_key: key, entity_category: "config", ...extra });
  const hass = fakeHass({
    states: { "select.robbi_wischmodus": "standard", "select.robbi_wasserstaerke": "moderate", "select.robbi_reinigungsroute": "fast",
      "select.robbi_reinigungsmodus": "vacuum", "select.other_mop": "low" },
    entities: { "select.robbi_wischmodus": e("mop_mode"), "select.robbi_wasserstaerke": e("mop_intensity"), "select.robbi_reinigungsroute": e("cleaning_route"),
      "select.robbi_reinigungsmodus": e("cleaning_mode"), "select.other_mop": { device_id: "r", platform: "dreame_vacuum", translation_key: "mop_intensity" } },
  });
  assert.deepEqual(roborockSelects(hass, "r"), ["select.robbi_wasserstaerke", "select.robbi_wischmodus", "select.robbi_reinigungsmodus"]);
  assert.deepEqual(roborockSelects(hass, "x"), []);
});

test("A258: Dreame and Ecovacs get their cleaning mode and water as chips, by their own keys; nothing guessed from ids", async () => {
  const { vacuumSelects } = await import(LIB + "vacuum.js");
  const e = (dev, platform, key) => ({ device_id: dev, platform, translation_key: key, entity_category: "config" });
  const hass = fakeHass({
    states: { "select.l10_reinigungsmodus": "sweeping", "select.l10_wassermenge": "medium", "select.l10_saugstaerke": "standard",
      "select.deebot_arbeitsmodus": "vacuum_and_mop", "select.deebot_wassermenge": "high", "select.x_cleaning_mode": "a" },
    entities: { "select.l10_reinigungsmodus": e("d", "dreame_vacuum", "cleaning_mode"), "select.l10_wassermenge": e("d", "dreame_vacuum", "water_volume"),
      "select.l10_saugstaerke": e("d", "dreame_vacuum", "suction_level"),
      "select.deebot_arbeitsmodus": e("c", "ecovacs", "work_mode"), "select.deebot_wassermenge": e("c", "ecovacs", "water_amount"),
      "select.x_cleaning_mode": { device_id: "x", platform: "matter" } },
  });
  assert.deepEqual(vacuumSelects(hass, "d"), ["select.l10_reinigungsmodus", "select.l10_wassermenge"]);
  assert.deepEqual(vacuumSelects(hass, "c"), ["select.deebot_wassermenge", "select.deebot_arbeitsmodus"].reverse());
  assert.deepEqual(vacuumSelects(hass, "x"), [], "an id alone is not enough");
});

test("A270: suction levels carry Home Assistant's name, the raw value without one", async () => {
  const { fanLabel } = await import(LIB + "vacuum.js");
  const st = { entity_id: "vacuum.robo", state: "docked", attributes: { fan_speed: "max_plus" } };
  const names = { max_plus: "Max plus", quiet: "Quiet" };
  const hass = { formatEntityAttributeValue: (s, attr, v) => (attr === "fan_speed" ? names[v] : undefined) };
  assert.equal(fanLabel(hass, st, "max_plus"), "Max plus");
  assert.equal(fanLabel(hass, st, "turbo"), "turbo", "no name for this level");
  assert.equal(fanLabel({}, st, "max_plus"), "max_plus", "an older Home Assistant without the helper");
});

test("a robot over Matter gets its clean mode as chips, whatever the brand; other Matter devices' selects don't count", async () => {
  const { vacuumSelects } = await import(LIB + "vacuum.js");
  const hass = fakeHass({
    states: {
      "vacuum.ecodeebot": "docked",
      "select.ecodeebot_reinigungsmodus": { state: "Vacuum & Mop", attributes: { options: ["Vacuum & Mop", "Vacuum-Only", "Mop after Vacuum"] } },
      "select.washer_mode": { state: "Normal", attributes: { options: ["Normal", "Eco"] } },
      "select.dishwasher_clean": { state: "Auto", attributes: { options: ["Auto"] } },
    },
    entities: {
      "vacuum.ecodeebot": { device_id: "rvc", platform: "matter", translation_key: "vacuum" },
      "select.ecodeebot_reinigungsmodus": { device_id: "rvc", platform: "matter", translation_key: "clean_mode" },
      "select.washer_mode": { device_id: "washer", platform: "matter", translation_key: "mode" },
      "select.dishwasher_clean": { device_id: "dish", platform: "matter", translation_key: "mode" },
    },
  });
  assert.deepEqual(vacuumSelects(hass, "rvc"), ["select.ecodeebot_reinigungsmodus"]);
  assert.deepEqual(vacuumSelects(hass, "washer"), []);
  // Switched off in Home Assistant: no chips.
  hass.entities["select.ecodeebot_reinigungsmodus"].disabled_by = "user";
  assert.deepEqual(vacuumSelects(hass, "rvc"), []);
});

test("A303: the robot's map: by hand, its images (the selected one first), else its camera (#218)", async () => {
  const { vacuumMap, mapCandidates } = await import(LIB + "vacuum.js");
  const { buildModel, setMapCameras } = await import(LIB + "model.js");
  const st = (state, name) => ({ state, attributes: { friendly_name: name } });
  const hass = fakeHass({
    devices: { v: { name: "Robot" } },
    entities: {
      "vacuum.r": { device_id: "v" }, "image.r_a": { device_id: "v", entity_category: "diagnostic" }, "image.r_b": { device_id: "v" },
      "camera.r_map": { device_id: "v" }, "select.r_map": { device_id: "v", translation_key: "selected_map" }, "camera.yard": {},
    },
    states: { "vacuum.r": st("docked", "Robot"), "image.r_a": st("2026-12-01", "Robot Downstairs"), "image.r_b": st("2026-12-01", "Robot Upstairs"), "camera.r_map": st("idle", "Robot map"), "select.r_map": st("Upstairs", "Map"), "camera.yard": st("idle", "Yard") },
  });
  for (const [id, e] of Object.entries(hass.entities)) e.entity_id = id;
  assert.deepEqual(vacuumMap(hass, "v"), { id: "image.r_b", all: ["image.r_b", "image.r_a"] });
  assert.deepEqual(vacuumMap(hass, "v", "camera.yard"), { id: "camera.yard", all: ["camera.yard"] });
  assert.equal(vacuumMap(hass, "v", "camera.gone").id, "image.r_b", "a pick that is gone doesn't count");
  assert.deepEqual(mapCandidates(hass, "v").map((x) => x.group), ["device", "device", "device", "camera"]);
  delete hass.states["image.r_a"]; delete hass.states["image.r_b"];
  assert.equal(vacuumMap(hass, "v").id, "camera.r_map");
  assert.equal(vacuumMap(hass, "other"), null);
  setMapCameras({ v: { map: "camera.r_map" } });
  const m = buildModel(hass, {});
  setMapCameras(null);
  assert.ok(m.security.includes("camera.yard") && !m.security.includes("camera.r_map"), "a map is no security camera");
  assert.ok(buildModel(hass, {}).security.includes("camera.r_map"));
});
test("A321: a JONR robot gets its mode and water level, sensors and station switches by their keys (#235)", async () => {
  const { vacuumSlots, vacuumSelects, vacuumSwitches } = await import(LIB + "vacuum.js");
  const e = (id, key, platform = "jonr_vac", device_id = "j", x = {}) => [id, { entity_id: id, platform, device_id, translation_key: key, ...x }];
  const entities = Object.fromEntries([
    e("select.a", "water_level"), e("select.b", "mode"), e("sensor.stand", undefined), e("sensor.zustand", "status"), e("sensor.flaeche", "session_clean_area"), e("sensor.dauer", "session_clean_time"),
    e("sensor.f", "filter_life"), e("sensor.hb", "main_brush_life"), e("sensor.sb", "side_brush_life"), e("sensor.m", "mop_life"), e("sensor.bt", "dust_bag_life"),
    e("switch.staub", "collect_dust"), e("switch.trocknen", "dry_mop"), e("switch.waschen", "wash_mop", "jonr_vac", "j", { disabled_by: "user" }), e("switch.fremd", "wash_mop", "jonr_vac", "other"), e("switch.kind", "child_lock"),
    e("select.r", "mop_mode", "roborock", "r"), e("switch.r", "dry_mop", "roborock", "r"),
  ]);
  const states = Object.fromEntries(Object.keys(entities).map((id) => [id, { state: "1", attributes: id === "sensor.stand" ? { device_class: "battery" } : {} }]));
  const hass = { entities, states };
  assert.deepEqual(vacuumSelects(hass, "j"), ["select.b", "select.a"]);
  assert.deepEqual(vacuumSlots(hass, "j"), { status: "sensor.zustand", area: "sensor.flaeche", time: "sensor.dauer", filter: "sensor.f", brush: "sensor.hb", side: "sensor.sb", mop: "sensor.m", bag: "sensor.bt", battery: "sensor.stand" });
  assert.deepEqual(vacuumSwitches(hass, "j").map((x) => x.id), ["switch.trocknen", "switch.staub"]);
  assert.deepEqual(vacuumSwitches(hass, "r"), []);
  assert.deepEqual(vacuumSelects(hass, "r"), ["select.r"]);
  assert.deepEqual(vacuumSwitches(hass, undefined), []);
});
