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
