// The person popup (#63): from the person to the phone of the Companion app and its sensors,
// distance from Proximity, and the tile maths for the optional map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { personInfo, pickTracker, phoneSensors, proximityOf, personRegIds, batteryTone, streetOf, distanceParts, tileXY, mapTiles, metersPerPixel, tileUrl } = await import(LIB + "person.js");

const st = (state, attributes = {}, last_updated = "2026-11-30T12:00:00Z") => ({ state, attributes, last_updated, last_changed: last_updated });

/**
 * A person with an Android phone (entity ids in German, as the app names them in that language),
 * the router's tracker beside it, and the app's sensors, some of them diagnostic.
 */
function android({ person = "not_home", extra = {}, extraEnts = {} } = {}) {
  return fakeHass({
    states: {
      "person.anna": st(person, { friendly_name: "Anna", device_trackers: ["device_tracker.router_anna", "device_tracker.pixel"], source: "device_tracker.pixel" }),
      "device_tracker.pixel": st(person, { latitude: 52.52, longitude: 13.405, gps_accuracy: 12 }),
      "device_tracker.router_anna": st("home"),
      "sensor.pixel_akkustand": st("64", { device_class: "battery", unit_of_measurement: "%" }),
      "sensor.pixel_akkustatus": st("charging", { device_class: "enum" }),
      "sensor.pixel_erkannte_aktivitat": st("in_vehicle"),
      "sensor.pixel_geokodierter_standort": st("Hauptstraße 12, 12345 Musterstadt, Deutschland", { thoroughfare: "Hauptstraße" }),
      "sensor.pixel_wlan_verbindung": st("<not connected>"),
      "sensor.pixel_schritte": st("6240", { unit_of_measurement: "steps" }),
      "sensor.pixel_klingelmodus": st("vibrate"),
      "sensor.router_uptime": st("12"),
      "zone.home": st("0", { friendly_name: "Zuhause" }),
      ...extra,
    },
    devices: { pixel: { name: "Pixel 8" }, router: { name: "Router" } },
    entities: {
      "person.anna": { platform: "person" },
      "device_tracker.pixel": { platform: "mobile_app", device_id: "pixel" },
      "device_tracker.router_anna": { platform: "fritz", device_id: "router" },
      "sensor.pixel_akkustand": { platform: "mobile_app", device_id: "pixel" },
      "sensor.pixel_akkustatus": { platform: "mobile_app", device_id: "pixel", entity_category: "diagnostic" },
      "sensor.pixel_erkannte_aktivitat": { platform: "mobile_app", device_id: "pixel" },
      "sensor.pixel_geokodierter_standort": { platform: "mobile_app", device_id: "pixel" },
      "sensor.pixel_wlan_verbindung": { platform: "mobile_app", device_id: "pixel", entity_category: "diagnostic" },
      "sensor.pixel_schritte": { platform: "mobile_app", device_id: "pixel" },
      "sensor.pixel_klingelmodus": { platform: "mobile_app", device_id: "pixel" },
      "sensor.router_uptime": { platform: "fritz", device_id: "router" },
      ...extraEnts,
    },
  });
}
// What config/entity_registry/get_entries gives back: the app's sensor id behind the webhook id.
const androidReg = {
  "sensor.pixel_akkustand": { unique_id: "abc123_battery_level" },
  "sensor.pixel_akkustatus": { unique_id: "abc123_battery_state" },
  "sensor.pixel_erkannte_aktivitat": { unique_id: "abc123_detected_activity" },
  "sensor.pixel_geokodierter_standort": { unique_id: "abc123_geocoded_location" },
  "sensor.pixel_wlan_verbindung": { unique_id: "abc123_wifi_connection" },
  "sensor.pixel_schritte": { unique_id: "abc123_steps_sensor" },
  "sensor.pixel_klingelmodus": { unique_id: "abc123_audio_sensor" },
  "person.anna": { id: "reg-person-anna", unique_id: "anna" },
};

test("person → Companion app tracker → the sensors of that phone, diagnostic ones included", () => {
  const hass = android();
  const info = personInfo(hass, "person.anna", androidReg);
  assert.equal(info.tracker, "device_tracker.pixel");
  assert.equal(info.deviceName, "Pixel 8");
  assert.equal(info.tone, "away");
  assert.equal(info.street, "Hauptstraße");
  assert.equal(info.address, "Hauptstraße 12, 12345 Musterstadt, Deutschland");
  assert.equal(info.activity, "car");
  assert.deepEqual(info.battery, { level: 64, state: "charging", charging: true, tone: "green" });
  assert.equal(info.wifi, null, "not connected means mobile data");
  assert.equal(info.steps, 6240);
  assert.equal(info.ringer, "vibrate");
  assert.equal(info.lat, 52.52);
  assert.equal(info.acc, 12);
  assert.equal(info.sensors.batteryState, "sensor.pixel_akkustatus", "the diagnostic battery state counts");
});

test("a tracker of another platform (a router) gives no sensors", () => {
  const hass = android();
  hass.states["person.anna"].attributes.device_trackers = ["device_tracker.router_anna"];
  hass.states["person.anna"].attributes.source = "device_tracker.router_anna";
  const info = personInfo(hass, "person.anna", androidReg);
  assert.equal(info.tracker, null);
  assert.equal(info.battery, undefined);
  assert.equal(info.wifi, undefined);
  assert.deepEqual(info.sensors, {});
});

test("without a Companion app: only state, zone and since", () => {
  const hass = fakeHass({ states: { "person.ben": st("home", { friendly_name: "Ben", device_trackers: [] }), "zone.home": st("0", { friendly_name: "Home" }) }, entities: { "person.ben": { platform: "person" } } });
  const info = personInfo(hass, "person.ben");
  assert.equal(info.tone, "home");
  assert.equal(info.zone, "Home");
  assert.ok(info.since);
  assert.equal(info.tracker, null);
  for (const k of ["battery", "wifi", "steps", "ringer", "activity", "distance", "address"]) assert.equal(info[k], undefined, k);
});

test("another zone is its own tone with the zone's name", () => {
  const info = personInfo(android({ person: "Work" }), "person.anna", androidReg);
  assert.equal(info.tone, "zone");
  assert.equal(info.zone, "Work");
});

test("Android names in English work without registry entries too", () => {
  const hass = fakeHass({
    states: {
      "person.anna": st("home", { device_trackers: ["device_tracker.pixel"] }),
      "device_tracker.pixel": st("home"),
      "sensor.pixel_battery_level": st("50", { unit_of_measurement: "%" }),
      "sensor.pixel_battery_state": st("discharging"),
      "sensor.pixel_detected_activity": st("still"),
      "sensor.pixel_wifi_connection": st("Heimnetz"),
      "sensor.pixel_wifi_bssid": st("aa:bb:cc:dd:ee:ff"),
      "sensor.pixel_daily_steps": st("3112"),
      "sensor.pixel_ringer_mode": st("silent"),
    },
    entities: Object.fromEntries(["device_tracker.pixel", "sensor.pixel_battery_level", "sensor.pixel_battery_state", "sensor.pixel_detected_activity", "sensor.pixel_wifi_connection", "sensor.pixel_wifi_bssid", "sensor.pixel_daily_steps", "sensor.pixel_ringer_mode"].map((id) => [id, { platform: "mobile_app", device_id: "p" }])),
  });
  const info = personInfo(hass, "person.anna");
  assert.equal(info.battery.state, "discharging");
  assert.equal(info.activity, "still");
  assert.equal(info.wifi, "Heimnetz");
  assert.equal(info.steps, 3112);
  assert.equal(info.ringer, "silent");
});

test("iOS names: activity, SSID, pedometer and its battery state words", () => {
  const ids = { "device_tracker.iphone": "", "sensor.iphone_akku": "battery_level", "sensor.iphone_akkuzustand": "battery_state", "sensor.iphone_aktivitat": "activity", "sensor.iphone_ssid": "connectivity_ssid", "sensor.iphone_schritte": "pedometer_steps", "sensor.iphone_ort": "geocoded_location" };
  const hass = fakeHass({
    states: {
      "person.ben": st("not_home", { device_trackers: ["device_tracker.iphone"] }),
      "device_tracker.iphone": st("not_home"),
      "sensor.iphone_akku": st("12", { device_class: "battery" }),
      "sensor.iphone_akkuzustand": st("Not Charging"),
      "sensor.iphone_aktivitat": st("Automotive"),
      "sensor.iphone_ssid": st("Not Connected"),
      "sensor.iphone_schritte": st("800"),
      "sensor.iphone_ort": st("1 Infinite Loop, Cupertino, CA 95014, United States"),
    },
    entities: Object.fromEntries(Object.keys(ids).map((id) => [id, { platform: "mobile_app", device_id: "i" }])),
  });
  const reg = Object.fromEntries(Object.entries(ids).filter(([, k]) => k).map(([id, k]) => [id, { unique_id: `F00D-BEEF_${k}` }]));
  const info = personInfo(hass, "person.ben", reg);
  assert.deepEqual(info.battery, { level: 12, state: "not_charging", charging: false, tone: "red" });
  assert.equal(info.activity, "car");
  assert.equal(info.wifi, null);
  assert.equal(info.steps, 800);
  assert.equal(info.street, "Infinite Loop", "the leading house number goes");
  assert.equal(info.ringer, undefined, "iOS has no ringer sensor");
});

test("battery colour: green, from 30 % amber, from 15 % red; the charging contact as fallback", () => {
  assert.equal(batteryTone(64), "green");
  assert.equal(batteryTone(30), "green");
  assert.equal(batteryTone(29), "amber");
  assert.equal(batteryTone(15), "amber");
  assert.equal(batteryTone(14), "red");
  const hass = android({ extra: { "sensor.pixel_akkustatus": st("unknown"), "binary_sensor.pixel_is_charging": st("on") }, extraEnts: { "binary_sensor.pixel_is_charging": { platform: "mobile_app", device_id: "pixel" } } });
  const info = personInfo(hass, "person.anna", { ...androidReg, "binary_sensor.pixel_is_charging": { unique_id: "abc123_is_charging" } });
  assert.equal(info.battery.state, "charging");
  assert.equal(info.battery.charging, true);
});

test("with several phones: the source, else one in the person's state, else the freshest", () => {
  const hass = android();
  hass.states["device_tracker.tab"] = st("home", {}, "2026-11-30T13:00:00Z");
  hass.entities["device_tracker.tab"] = { entity_id: "device_tracker.tab", platform: "mobile_app", device_id: "tab" };
  hass.states["person.anna"].attributes.device_trackers.push("device_tracker.tab");
  assert.equal(pickTracker(hass, "person.anna"), "device_tracker.pixel");
  delete hass.states["person.anna"].attributes.source;
  assert.equal(pickTracker(hass, "person.anna"), "device_tracker.pixel", "the one in the person's state");
  hass.states["person.anna"].state = "Work";
  assert.equal(pickTracker(hass, "person.anna"), "device_tracker.tab", "the freshest");
});

test("distance and direction from Proximity, matched by unique id", () => {
  const hass = android({
    extra: {
      "sensor.home_anna_distanz": st("12400", { unit_of_measurement: "m", device_class: "distance" }),
      "sensor.home_anna_richtung": st("towards"),
      "sensor.home_ben_distanz": st("300", { unit_of_measurement: "m" }),
      "sensor.home_nachste_distanz": st("300", { unit_of_measurement: "m" }),
    },
    extraEnts: {
      "sensor.home_anna_distanz": { platform: "proximity", translation_key: "dist_to_zone" },
      "sensor.home_anna_richtung": { platform: "proximity", translation_key: "dir_of_travel" },
      "sensor.home_ben_distanz": { platform: "proximity", translation_key: "dist_to_zone" },
      "sensor.home_nachste_distanz": { platform: "proximity", translation_key: "nearest_dist_to_zone" },
    },
  });
  const reg = { ...androidReg,
    "sensor.home_anna_distanz": { unique_id: "entry1_reg-person-anna_dist_to_zone" },
    "sensor.home_anna_richtung": { unique_id: "entry1_reg-person-anna_dir_of_travel" },
    "sensor.home_ben_distanz": { unique_id: "entry1_reg-person-ben_dist_to_zone" },
    "sensor.home_nachste_distanz": { unique_id: "entry1_dist_to_zone" } };
  assert.ok(personRegIds(hass, "person.anna").includes("sensor.home_anna_distanz"));
  assert.deepEqual(proximityOf(hass, ["person.anna", "device_tracker.pixel"], reg), { dist: "sensor.home_anna_distanz", dir: "sensor.home_anna_richtung" });
  const info = personInfo(hass, "person.anna", reg);
  assert.deepEqual(info.distance, { value: 12400, unit: "m", dir: "towards" });
  assert.deepEqual(distanceParts(info.distance), { v: 12.4, unit: "km", digits: 1 });
  assert.deepEqual(distanceParts({ value: 450, unit: "m" }), { v: 450, unit: "m", digits: 0 });
  // Without Proximity there is no distance.
  assert.equal(personInfo(android(), "person.anna", androidReg).distance, undefined);
});

test("the street of an address", () => {
  assert.equal(streetOf("Gartenweg 3, Musterstadt"), "Gartenweg");
  assert.equal(streetOf("123 Main St, Springfield"), "Main St");
  assert.equal(streetOf("x", { Thoroughfare: "Elm Road" }), "Elm Road");
});

test("map tiles: the point lands where it should, only the tiles the box shows", () => {
  // Zoom 0 is one tile for the whole world: 0°/0° sits in its middle.
  const c = tileXY(0, 0, 0);
  assert.ok(Math.abs(c.x - 0.5) < 1e-9 && Math.abs(c.y - 0.5) < 1e-9);
  // Berlin at zoom 15, a known tile.
  const b = tileXY(52.52, 13.405, 15);
  assert.equal(Math.floor(b.x), 17604);
  assert.equal(Math.floor(b.y), 10746);
  const tiles = mapTiles(52.52, 13.405, 15, 520, 150, 450, 75);
  assert.ok(tiles.length >= 3 && tiles.length <= 6, `few tiles: ${tiles.length}`);
  // The tile under the point, placed so that the point is at (450, 75).
  const under = tiles.find((tl) => tl.x === Math.floor(b.x) && tl.y === Math.floor(b.y));
  assert.ok(under);
  assert.ok(Math.abs(under.left + (b.x % 1) * 256 - 450) <= 1);
  assert.ok(Math.abs(under.top + (b.y % 1) * 256 - 75) <= 1);
  for (const tl of tiles) assert.ok(tl.left < 520 && tl.left + 256 > 0 && tl.top < 150 && tl.top + 256 > 0, "every tile is on screen");
  assert.equal(tileUrl(under), "https://tile.openstreetmap.org/15/17604/10746.png");
  assert.ok(Math.abs(metersPerPixel(0, 15) - 4.777) < 0.01);
});

test("the big map: tile ↔ position, the middle of the box, zones as circles (#75)", async () => {
  const { tileXY, tileToLatLon, pixelOf, zoneCircles, metersPerPixel } = await import(LIB + "person.js");
  const p = tileXY(52.52, 13.405, 15);
  const back = tileToLatLon(p.x, p.y, 15);
  assert.ok(Math.abs(back.lat - 52.52) < 1e-9 && Math.abs(back.lon - 13.405) < 1e-9);
  const mid = pixelOf(52.52, 13.405, p.x, p.y, 15, 400, 300);
  assert.ok(Math.abs(mid.left - 200) < 1e-6 && Math.abs(mid.top - 150) < 1e-6);
  const hass = { states: {
    "zone.home": { attributes: { latitude: 52.52, longitude: 13.405, radius: 100, friendly_name: "Home" } },
    "zone.away": { attributes: { latitude: 52.53, longitude: 13.41, radius: 200, passive: true } },
    "zone.broken": { attributes: {} },
  } };
  const zs = zoneCircles(hass, p.x, p.y, 15, 400, 300);
  assert.deepEqual(zs.map((z) => z.id), ["zone.home"]);
  assert.ok(Math.abs(zs[0].r - 100 / metersPerPixel(52.52, 15)) < 1e-6);
});

// Travel time home (#126): a Waze or Google travel time sensor picked for a person.
{
  const { travelSensors, travelTime, durationMinutes, travelText } = await import(LIB + "person.js");
  const mk = (personState, wazeState = "23", extra = {}) => ({
    states: {
      "person.anna": { state: personState, attributes: { friendly_name: "Anna" } },
      "sensor.anna_waze": { state: wazeState, attributes: { unit_of_measurement: "min", device_class: "duration" } },
      "sensor.anna_google": { state: "1500", attributes: { unit_of_measurement: "s", device_class: "duration" } },
      "sensor.other_duration": { state: "12", attributes: { unit_of_measurement: "min", device_class: "duration" } },
    },
    entities: {
      "sensor.anna_waze": { entity_id: "sensor.anna_waze", platform: "waze_travel_time" },
      "sensor.anna_google": { entity_id: "sensor.anna_google", platform: "google_travel_time" },
      "sensor.other_duration": { entity_id: "sensor.other_duration", platform: "template" },
      ...extra,
    },
  });

  test("only Waze and Google travel time sensors can be picked", () => {
    assert.deepEqual(travelSensors(mk("not_home")), ["sensor.anna_google", "sensor.anna_waze"]);
  });

  test("the way home shows while away, not at home", () => {
    assert.deepEqual(travelTime(mk("not_home"), "person.anna", { "person.anna": "sensor.anna_waze" }), { id: "sensor.anna_waze", minutes: 23 });
    assert.deepEqual(travelTime(mk("Work"), "person.anna", { "person.anna": "sensor.anna_google" }), { id: "sensor.anna_google", minutes: 25 });
    assert.equal(travelTime(mk("home"), "person.anna", { "person.anna": "sensor.anna_waze" }), null);
    assert.equal(travelTime(mk("not_home"), "person.anna", {}), null);
    assert.equal(travelTime(mk("not_home"), "person.anna", null), null);
  });

  test("unavailable and a foreign sensor show nothing", () => {
    assert.equal(travelTime(mk("not_home", "unavailable"), "person.anna", { "person.anna": "sensor.anna_waze" }), null);
    assert.equal(travelTime(mk("not_home"), "person.anna", { "person.anna": "sensor.other_duration" }), null);
  });

  test("minutes from any duration unit, and as text", () => {
    assert.equal(durationMinutes("90", "s"), 1.5);
    assert.equal(durationMinutes("1.5", "h"), 90);
    assert.equal(durationMinutes("x", "min"), null);
    assert.equal(travelText(23.4), "23 min");
    assert.equal(travelText(65), "1 h 5 min");
    assert.equal(travelText(120), "2 h");
  });
}
