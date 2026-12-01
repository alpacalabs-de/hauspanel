// Rules for everyone (A95): devices and features an admin keeps from people who are not admins, per dashboard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { adminRules, panelRules, allRules, userRules, hasOwnRules, withUserRules, featureOff, ruleOff, mayView, hiddenFor, blockedCall, moreInfoOff, ruledHass } = await import(LIB + "rules.js");
const { buildModel } = await import(LIB + "model.js");
const { babyCamera } = await import(LIB + "baby.js");
const { takeSettings, HOUSE_KEYS } = await import(LIB + "store.js");

const S = { adminRules: { exclude: ["camera.garden", "lock.shed"], off: ["locks", "energy"] } };
const house = () => {
  const hass = fakeHass({
    states: { "camera.garden": "idle", "camera.baby_room": "idle", "lock.shed": "locked", "lock.front": "locked", "light.hall": "on",
      "cover.garage": { state: "closed", attributes: { device_class: "garage" } }, "cover.blind": "open", "alarm_control_panel.home": "armed_away" },
    areas: { hall: { area_id: "hall", name: "Hall" } },
    entities: { "camera.garden": { area_id: "hall" }, "camera.baby_room": { area_id: "hall" }, "lock.shed": { area_id: "hall" }, "lock.front": { area_id: "hall" },
      "light.hall": { area_id: "hall" }, "cover.garage": { area_id: "hall" }, "cover.blind": { area_id: "hall" }, "alarm_control_panel.home": { area_id: "hall" } },
  });
  hass.calls = [];
  hass.callService = (d, s, data) => { hass.calls.push([d, s, data?.entity_id]); return Promise.resolve("sent"); };
  return hass;
};
const as = (hass, admin) => ({ ...hass, user: { id: "u", is_admin: admin } });

test("the rules are tidied: unknown features and broken ids fall out", () => {
  assert.deepEqual(adminRules({}), { exclude: [], off: [] });
  assert.deepEqual(adminRules({ adminRules: { exclude: ["light.a", "light.a", "nonsense", 3], off: ["cameras", "fly", "cameras"] } }), { exclude: ["light.a"], off: ["cameras"] });
});

test("a feature is never off for an admin, and no cameras means no baby monitor", () => {
  assert.equal(featureOff(S, true, "locks"), false);
  assert.equal(featureOff(S, false, "locks"), true);
  assert.equal(featureOff(S, false, "remote"), false);
  assert.equal(featureOff({ adminRules: { off: ["cameras"] } }, false, "baby"), true);
  assert.equal(featureOff({ adminRules: { off: ["baby"] } }, false, "cameras"), false);
  assert.equal(featureOff({}, false, "energy"), false);
  assert.equal(ruleOff({ settings: { s: S }, hass: { user: { is_admin: false } } }, "energy"), true);
  assert.equal(ruleOff({ settings: { s: S }, hass: { user: { is_admin: true } } }, "energy"), false);
});

test("which entities a non-admin may see: excluded ones not, and with cameras off no camera at all", () => {
  assert.equal(mayView(S, false, "camera.garden"), false);
  assert.equal(mayView(S, false, "camera.baby_room"), true);
  assert.equal(mayView(S, true, "camera.garden"), true);
  const off = { adminRules: { off: ["cameras"] } };
  assert.equal(mayView(off, false, "camera.baby_room"), false);
  assert.equal(mayView(off, false, "light.hall"), true);
  assert.deepEqual([...hiddenFor(S, false, ["camera.garden", "lock.shed", "light.hall"])], ["camera.garden", "lock.shed"]);
  assert.deepEqual([...hiddenFor(S, true, ["camera.garden"])], []);
});

test("the panel's view drops excluded devices from states, registry and the model, for non-admins only", () => {
  const raw = house();
  const admin = as(raw, true);
  assert.equal(ruledHass(admin, S), admin);
  const view = ruledHass(as(raw, false), S);
  assert.ok(!view.states["camera.garden"] && !view.entities["camera.garden"] && !view.states["lock.shed"]);
  assert.ok(view.states["camera.baby_room"] && view.states["lock.front"]);
  assert.equal(view.user.is_admin, false);
  const all = buildModel(view, {}).all;
  assert.ok(!all.includes("camera.garden") && !all.includes("lock.shed") && all.includes("lock.front"));
  assert.ok(buildModel(admin, {}).all.includes("camera.garden"));
  // No rules: Home Assistant's own object, untouched.
  const plain = as(raw, false);
  assert.equal(ruledHass(plain, {}), plain);
});

test("the filtered registry stays the same object while nothing changes, so the model isn't rebuilt each time", () => {
  const raw = as(house(), false);
  const cache = {};
  const a = ruledHass(raw, S, cache);
  const b = ruledHass({ ...raw, states: { ...raw.states } }, S, cache);
  assert.equal(a.entities, b.entities);
  assert.notEqual(a.states, b.states);
  const c = ruledHass(raw, { adminRules: { exclude: ["light.hall"] } }, cache);
  assert.notEqual(c.entities, a.entities);
  assert.ok(!c.entities["light.hall"] && c.entities["camera.garden"]);
});

test("opening locks, gates and garages and the alarm are turned away; locking and closing still go", async () => {
  const raw = house();
  const st = raw.states;
  assert.equal(blockedCall(S, false, raw, "lock", "unlock", { entity_id: "lock.front" }), "locks");
  assert.equal(blockedCall(S, false, raw, "lock", "open", { entity_id: "lock.front" }), "locks");
  assert.equal(blockedCall(S, false, raw, "lock", "lock", { entity_id: "lock.front" }), null);
  assert.equal(blockedCall(S, false, raw, "cover", "open_cover", { entity_id: ["cover.garage"] }), "locks");
  assert.equal(blockedCall(S, false, raw, "cover", "close_cover", { entity_id: "cover.garage" }), null);
  assert.equal(blockedCall(S, false, raw, "cover", "open_cover", { entity_id: "cover.blind" }), null);
  assert.equal(blockedCall(S, true, raw, "lock", "unlock", { entity_id: "lock.front" }), null);
  const alarm = { adminRules: { off: ["alarm"] } };
  assert.equal(blockedCall(alarm, false, raw, "alarm_control_panel", "alarm_disarm", {}), "alarm");
  assert.equal(blockedCall(S, false, raw, "alarm_control_panel", "alarm_disarm", {}), null);
  assert.ok(st);
  const why = [];
  const view = ruledHass(as(raw, false), S, {}, (w) => why.push(w));
  await view.callService("lock", "unlock", { entity_id: "lock.front" });
  await view.callService("lock", "lock", { entity_id: "lock.front" });
  assert.deepEqual(raw.calls, [["lock", "lock", "lock.front"]]);
  assert.deepEqual(why, ["locks"]);
});

test("the baby monitor is gone when it or the cameras are off for this person", () => {
  const hass = as(house(), false);
  const ctx = (s) => ({ settings: { s }, hass: ruledHass(hass, s) });
  assert.equal(babyCamera(ctx({})), "camera.baby_room");
  assert.equal(babyCamera(ctx({ adminRules: { off: ["baby"] } })), null);
  assert.equal(babyCamera(ctx({ adminRules: { off: ["cameras"] } })), null);
  assert.equal(babyCamera({ settings: { s: { adminRules: { off: ["baby"] } } }, hass: as(house(), true) }), "camera.baby_room");
});

test("the rules are a house setting: taking the house from another panel takes them along", () => {
  assert.ok(HOUSE_KEYS.includes("adminRules"));
  assert.deepEqual(takeSettings({ look: {} }, S, "house").adminRules, S.adminRules);
  assert.equal(takeSettings({ adminRules: S.adminRules }, {}, "house").adminRules, undefined);
});

test("Home Assistant's own dialog stays shut for what is out of sight or switched off", async () => {
  const { moreInfoOff } = await import(LIB + "rules.js");
  const raw = house();
  assert.equal(moreInfoOff(S, false, raw, "camera.garden"), true);
  assert.equal(moreInfoOff(S, false, raw, "lock.front"), true);
  assert.equal(moreInfoOff(S, false, raw, "cover.garage"), true);
  assert.equal(moreInfoOff(S, false, raw, "cover.blind"), false);
  assert.equal(moreInfoOff(S, false, raw, "alarm_control_panel.home"), false);
  assert.equal(moreInfoOff({ adminRules: { off: ["alarm"] } }, false, raw, "alarm_control_panel.home"), true);
  assert.equal(moreInfoOff(S, true, raw, "lock.front"), false);
});

// A96: rules for all dashboards at once (`adminRulesAll`) count together with the ones for this dashboard.
const BOTH = { adminRules: { exclude: ["lock.shed"], off: ["energy"] }, adminRulesAll: { exclude: ["camera.garden", "lock.shed"], off: ["locks", "nonsense"] } };

test("both sets together: devices hidden in either, features off in either; each set stays apart for the settings", () => {
  assert.deepEqual(adminRules(BOTH), { exclude: ["camera.garden", "lock.shed"], off: ["locks", "energy"] });
  assert.deepEqual(allRules(BOTH), { exclude: ["camera.garden", "lock.shed"], off: ["locks"] });
  assert.deepEqual(panelRules(BOTH), { exclude: ["lock.shed"], off: ["energy"] });
  assert.deepEqual(adminRules({ adminRulesAll: { off: ["cameras"] } }), { exclude: [], off: ["cameras"] });
  assert.deepEqual(adminRules({ adminRulesAll: null, adminRules: { exclude: ["light.a"] } }), { exclude: ["light.a"], off: [] });
  assert.deepEqual(allRules({ adminRulesAll: "broken" }), { exclude: [], off: [] });
});

test("the rules for all dashboards hide and switch off for non-admins, never for admins", () => {
  const all = { adminRulesAll: { exclude: ["camera.garden"], off: ["cameras", "alarm"] } };
  assert.equal(mayView(all, false, "camera.garden"), false);
  assert.equal(mayView(all, false, "camera.baby_room"), false, "cameras off for all dashboards");
  assert.equal(mayView(all, true, "camera.garden"), true);
  assert.equal(featureOff(all, false, "baby"), true);
  assert.equal(featureOff(all, true, "alarm"), false);
  assert.equal(ruleOff({ settings: { s: BOTH }, hass: { user: { is_admin: false } } }, "locks"), true);
  assert.equal(ruleOff({ settings: { s: BOTH }, hass: { user: { is_admin: false } } }, "energy"), true);
  assert.deepEqual([...hiddenFor(BOTH, false, ["camera.garden", "lock.shed", "lock.front"])], ["camera.garden", "lock.shed"]);
  const raw = house();
  assert.equal(blockedCall(BOTH, false, raw, "lock", "unlock", { entity_id: "lock.front" }), "locks");
  assert.equal(blockedCall(all, false, raw, "alarm_control_panel", "alarm_disarm", { entity_id: "alarm_control_panel.home" }), "alarm");
  assert.equal(moreInfoOff(all, false, raw, "camera.garden"), true);
  assert.equal(moreInfoOff(all, true, raw, "camera.garden"), false);
});

test("the panel's view drops devices hidden for all dashboards too, and changes when only those change", () => {
  const raw = as(house(), false);
  const cache = {};
  const view = ruledHass(raw, BOTH, cache);
  assert.ok(!view.states["camera.garden"] && !view.states["lock.shed"] && view.states["lock.front"]);
  const more = { ...BOTH, adminRulesAll: { exclude: ["camera.garden", "lock.front"], off: [] } };
  const again = ruledHass(raw, more, cache);
  assert.ok(!again.states["lock.front"] && !again.states["lock.shed"], "the new set counts at once");
  assert.ok(again.states["camera.baby_room"]);
  assert.equal(ruledHass(as(house(), true), BOTH).states["camera.garden"].state, "idle");
});

// A97: own rules per person for all dashboards (`adminRulesUsers`, only in an admin's settings).
test("own rules per person: tidied, null means none, and a copy of the default to start from", () => {
  const s = { adminRulesAll: { exclude: ["camera.garden"], off: ["energy"] },
    adminRulesUsers: { u1: { exclude: ["lock.shed", "nonsense"], off: ["locks", "fly"] }, u2: null, u3: "broken" } };
  assert.deepEqual(userRules(s), { u1: { exclude: ["lock.shed"], off: ["locks"] } });
  assert.deepEqual(userRules({}), {});
  assert.equal(hasOwnRules(s, "u1"), true);
  assert.equal(hasOwnRules(s, "u2"), false);
  assert.equal(hasOwnRules(s, ""), false);
  const m = withUserRules(s, "u4", allRules(s));
  assert.deepEqual(m.u4, { exclude: ["camera.garden"], off: ["energy"] });
  m.u4.exclude.push("light.a");
  assert.deepEqual(allRules(s).exclude, ["camera.garden"], "a copy, the default stays");
  assert.deepEqual(Object.keys(withUserRules(s, "u1", null)), [], "back to the default");
});

test("an admin who also gets the map of own rules is never affected; a non-admin gets their set as the rules for all", () => {
  const admin = { adminRulesAll: { off: ["cameras"] }, adminRulesUsers: { u1: { exclude: ["light.hall"], off: ["locks"] } } };
  assert.equal(featureOff(admin, true, "locks"), false);
  assert.equal(mayView(admin, true, "light.hall"), true);
  assert.deepEqual(adminRules(admin), { exclude: [], off: ["cameras"] }, "the map itself never counts");
  const raw = as(house(), true);
  assert.equal(ruledHass(raw, admin), raw);
  // What the backend sends u1: their own set as the rules for all dashboards, the dashboard's own rules on top.
  const u1 = { adminRulesAll: { exclude: ["light.hall"], off: ["locks"] }, adminRules: { off: ["energy"] } };
  assert.equal(mayView(u1, false, "light.hall"), false);
  assert.equal(mayView(u1, false, "camera.garden"), true, "the default's cameras off does not hold for them");
  assert.equal(featureOff(u1, false, "energy"), true);
});

test("thermostats can be switched off for people who are not admins; admins keep them (#70)", async () => {
  const s = { adminRules: { off: ["climate"] } };
  for (const svc of ["set_temperature", "set_preset_mode", "set_hvac_mode", "turn_off"]) {
    assert.equal(blockedCall(s, false, {}, "climate", svc, { entity_id: "climate.kids" }), "climate", svc);
    assert.equal(blockedCall(s, true, {}, "climate", svc, { entity_id: "climate.kids" }), null);
  }
  assert.equal(blockedCall({}, false, {}, "climate", "set_temperature", { entity_id: "climate.kids" }), null);
  // Other features are not touched by it; the values stay visible, Home Assistant's dialog stays shut.
  assert.equal(blockedCall(s, false, {}, "light", "turn_on", { entity_id: "light.x" }), null);
  assert.equal(mayView(s, false, "climate.kids"), true);
  assert.equal(moreInfoOff(s, false, {}, "climate.kids"), true);
  assert.equal(moreInfoOff(s, true, {}, "climate.kids"), false);
  const { thermostatPresets } = await import(LIB + "climate.js");
  assert.deepEqual(thermostatPresets({ preset_modes: ["none", "eco", "comfort", "boost"] }), ["eco", "comfort", "boost"]);
  assert.deepEqual(thermostatPresets({}), []);
});
