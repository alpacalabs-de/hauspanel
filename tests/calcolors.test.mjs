// Calendar colours: automatic by place, or the one picked in the settings (#65).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { Agenda, CAL_COLORS } = await import(LIB + "agenda.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");

const agenda = (calColors) => {
  const a = new Agenda({ model: { calendars: ["calendar.a", "calendar.b"] }, settings: { s: { calColors } } });
  a.destroy();
  return a;
};

test("without a choice each calendar gets a colour by its place", () => {
  const a = agenda(undefined);
  assert.equal(a.color("calendar.a"), CAL_COLORS[0]);
  assert.equal(a.color("calendar.b"), CAL_COLORS[1]);
  assert.equal(a.color("calendar.unknown"), CAL_COLORS[0]);
});

test("a picked colour wins and stays when another calendar comes first", () => {
  const a = agenda({ "calendar.b": CAL_COLORS[5] });
  assert.equal(a.color("calendar.b"), CAL_COLORS[5]);
  assert.equal(a.color("calendar.a"), CAL_COLORS[0]);
});

test("the colours are a house setting", () => {
  assert.ok(HOUSE_KEYS.includes("calColors"));
});

const { haCalColor } = await import(LIB + "agenda.js");

test("a colour set in Home Assistant is the default; one picked in HausPanel still wins", async () => {
  const calls = [];
  const a = new Agenda({
    model: { calendars: ["calendar.a", "calendar.b"] },
    settings: { s: { calColors: { "calendar.b": CAL_COLORS[5] } } },
    hass: { callWS: async (m) => { calls.push(m); return { "calendar.a": { options: { calendar: { color: "#E91E63" } } }, "calendar.b": { options: { calendar: { color: "red" } } } }; } },
  });
  a.destroy();
  await a.loadColors();
  assert.deepEqual(calls[0], { type: "config/entity_registry/get_entries", entity_ids: ["calendar.a", "calendar.b"] });
  assert.equal(a.color("calendar.a"), "#e91e63");
  assert.equal(a.color("calendar.b"), CAL_COLORS[5]);
});

test("HA colour names become CSS colours, anything unknown falls back to the automatic one", () => {
  assert.equal(haCalColor("deep-orange"), "var(--deep-orange-color, #ff6f22)");
  assert.equal(haCalColor("#abc"), "#abc");
  assert.equal(haCalColor("rgb(1,2,3)"), null);
  assert.equal(haCalColor("nonsense"), null);
  assert.equal(haCalColor(undefined), null);
  const a = new Agenda({ model: { calendars: ["calendar.a", "calendar.b"] }, settings: { s: {} } });
  a.destroy();
  a.haColors = { "calendar.b": "nonsense" };
  assert.equal(a.color("calendar.b"), CAL_COLORS[1]);
});
