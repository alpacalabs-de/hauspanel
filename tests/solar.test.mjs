// Several inverters (#20): every solar source of the energy settings counts, not just the first one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { withEnergyPicks, solarSources, solarRates, solarName } = await import(LIB + "energy.js");
const { livePower } = await import(LIB + "energyflow.js");
const { sumSeries } = await import(LIB + "solar.js");

const w = (v) => ({ state: String(v), attributes: { device_class: "power", unit_of_measurement: "W" } });
const twoRoofs = {
  energy_sources: [
    { type: "solar", stat_energy_from: "sensor.pv_east_kwh", stat_rate: "sensor.pv_east_w", name: "East roof" },
    { type: "solar", stat_energy_from: "sensor.pv_west_kwh", stat_rate: "sensor.pv_west_w" },
  ],
};

test("live power adds up every inverter", () => {
  const hass = fakeHass({ states: { "sensor.grid": w(-500), "sensor.pv_east_w": w(2000), "sensor.pv_west_w": w(1500) } });
  const p = livePower(hass, twoRoofs, "sensor.grid");
  assert.equal(p.solar, 3500);
  assert.equal(p.house, 3000);
});

test("an inverter that says nothing counts as zero, the other one still counts", () => {
  const hass = fakeHass({ states: { "sensor.grid": w(0), "sensor.pv_east_w": w(2000), "sensor.pv_west_w": { state: "unavailable", attributes: { device_class: "power", unit_of_measurement: "W" } } } });
  assert.equal(livePower(hass, twoRoofs, "sensor.grid").solar, 2000);
});

test("one inverter works as it always did", () => {
  const prefs = { energy_sources: [{ type: "solar", stat_energy_from: "sensor.pv_kwh", stat_rate: "sensor.pv_w" }] };
  const hass = fakeHass({ states: { "sensor.grid": w(100), "sensor.pv_w": w(800) } });
  assert.equal(livePower(hass, prefs, "sensor.grid").solar, 800);
  assert.deepEqual(solarRates(prefs), ["sensor.pv_w"]);
  assert.deepEqual(solarSources(prefs), [{ energy: "sensor.pv_kwh", rate: "sensor.pv_w", name: null }]);
  assert.deepEqual(solarSources(null), []);
});

test("each inverter gets its own power sensor, the old single pick still fits the first one", () => {
  const byHand = withEnergyPicks(twoRoofs, { solarBy: { "sensor.pv_east_kwh": "sensor.east_w2", "sensor.pv_west_kwh": "sensor.west_w2" } });
  assert.deepEqual(solarRates(byHand), ["sensor.east_w2", "sensor.west_w2"]);
  const old = withEnergyPicks(twoRoofs, { solar: "sensor.east_w2" });
  assert.deepEqual(solarRates(old), ["sensor.east_w2", "sensor.pv_west_w"], "the old pick only stands for the first source");
  const both = withEnergyPicks(twoRoofs, { solar: "sensor.old_w", solarBy: { "sensor.pv_east_kwh": "sensor.east_w2" } });
  assert.equal(solarRates(both)[0], "sensor.east_w2", "the picked list wins over the old single pick");
  assert.equal(twoRoofs.energy_sources[0].stat_rate, "sensor.pv_east_w", "Home Assistant's settings stay as they are");
});

test("two inverters are told apart by their energy sensors, one is just called Solar", () => {
  const hass = fakeHass({ states: { "sensor.pv_east_kwh": { state: "5", attributes: { friendly_name: "East meter" } } } });
  const [east, west] = solarSources(twoRoofs);
  assert.equal(solarName(hass, east, true), "East roof", "its own name from the energy settings");
  assert.equal(solarName(hass, { ...east, name: null }, true), "East meter", "otherwise the energy sensor's name");
  assert.equal(solarName(hass, { ...east, name: null }, false), "Solar", "with one inverter the name stays out of the way");
  assert.equal(solarName(hass, west, true), "Solar", "a sensor Home Assistant does not know falls back");
  assert.equal(solarName(hass, { energy: "sensor.gone", rate: null, name: null }, true), "Solar");
});

test("two curves become one, sampled on all their times", () => {
  const a = [{ t: 0, v: 1 }, { t: 10, v: 3 }];
  const b = [{ t: 5, v: 2 }, { t: 10, v: 4 }];
  assert.deepEqual(sumSeries([a, b]), [{ t: 0, v: 1 }, { t: 5, v: 3 }, { t: 10, v: 7 }]);
  assert.deepEqual(sumSeries([a]), a, "one curve comes back as it is");
  assert.deepEqual(sumSeries([[], a, []]), a, "empty lists do not count");
  assert.deepEqual(sumSeries([]), []);
});
const book = await import(LIB + "solarbook.js");
const M = (m, change) => ({ start: new Date(2026, m, 1).getTime(), change });
const grid = (x = {}) => ({ type: "grid", stat_energy_from: "in", stat_energy_to: "out", number_energy_price: 0.3, number_energy_price_export: 0.08, ...x });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("A319: savings with fixed prices: what the house used itself at the grid price plus the feed-in (#234)", () => {
  const st = book.solarStats({ states: {} }, { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, grid()] }, {});
  const [l] = book.solarLines({ sun: [M(5, 500)], in: [M(5, 100)], out: [M(5, 300)] }, st);
  assert.equal(l.self, 200);
  near(l.saved, 200 * 0.3 + 300 * 0.08);
  // Without a price for feeding in only the own use counts; without any price there is no amount.
  const none = book.solarStats({ states: {} }, { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, grid({ number_energy_price_export: null })] }, {});
  near(book.solarLines({ sun: [M(5, 500)], in: [M(5, 100)], out: [M(5, 300)] }, none)[0].saved, 60);
  const free = book.solarStats({ states: {} }, { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, grid({ number_energy_price: null, number_energy_price_export: null })] }, {});
  assert.equal(book.solarLines({ sun: [M(5, 500)], in: [M(5, 100)] }, free)[0].saved, null);
});

test("A319: a dynamic price counts as it was, from the cost statistics; old settings with flow_to too", () => {
  const prefs = { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, { type: "grid", flow_from: [{ stat_energy_from: "in", number_energy_price: 9 }], flow_to: [{ stat_energy_to: "out" }] }] };
  const st = book.solarStats({ states: {} }, prefs, { cost_sensors: { in: "in_cost", out: "out_money" } });
  assert.deepEqual(st.money, ["in_cost", "out_money"]);
  const raw = { sun: [M(5, 100), M(6, 100)], in: [M(5, 50), M(6, 0.5)], in_cost: [M(5, 10), M(6, 5)], out: [M(5, 40), M(6, 40)], out_money: [M(5, 4), M(6, -1)] };
  const [a, b] = book.solarLines(raw, st);
  near(a.saved, 60 * 0.2 + 4);
  // Half a kWh for 5 says nothing about the price: the average over all months counts then.
  near(b.saved, 60 * (15 / 50.5) - 1);
});

test("A319: out of the battery only the sun's share counts", () => {
  const st = book.solarStats({ states: {} }, { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, grid(), { type: "battery", stat_energy_from: "dis", stat_energy_to: "chg" }] }, {});
  assert.equal(book.solarLines({ sun: [M(5, 300)], in: [M(5, 50)], out: [M(5, 100)], chg: [M(5, 100)], dis: [M(5, 90)] }, st)[0].self, 100 + 90);
  // Half charged from the grid: half of what comes out was the sun.
  assert.equal(book.solarLines({ sun: [M(5, 50)], in: [M(5, 200)], chg: [M(5, 100)], dis: [M(5, 80)] }, st)[0].self, 40);
});

test("A319: payback only with a cost, years only with a year to go by", () => {
  const now = new Date(2027, 0, 15);
  const year = Array.from({ length: 13 }, (_, i) => ({ t: new Date(2026, i, 1).getTime(), sol: 100, self: 50, exp: 0, saved: 50 }));
  assert.equal(book.payback(year, null, now), null);
  assert.equal(book.payback(year, { start: "2020-01-01" }, now), null);
  const p = book.payback(year, { cost: 6500 }, now);
  assert.equal(p.paid, 650);
  assert.equal(p.pct, 10);
  near(p.years, 5850 / 600);
  assert.equal(book.payback(year.slice(-3), { cost: 6500 }, now).years, null);
  // What it made before counts at the same worth per kWh, and with the start date gives the pace.
  const q = book.payback(year.slice(-3), { cost: 6500, kwh: 2000, start: "2025-01-15" }, now);
  assert.equal(q.paid, 1150);
  assert.ok(Math.abs(q.years - 5350 / 575) < 0.05);
  assert.deepEqual(book.payback(year, { cost: 600 }, now), { paid: 650, pct: 100, years: 0 });
  assert.equal(book.payback([{ t: 0, sol: 5, self: 5, saved: null }], { cost: 5 }, now), null);
});

test("A319: today's five-minute rows are added up before the price is worked out", () => {
  const st = book.solarStats({ states: {} }, { energy_sources: [{ type: "solar", stat_energy_from: "sun" }, grid({ stat_cost: "c" })] }, {});
  const d = book.solarDay({ sun: [M(0, 1), M(1, 2)], in: [M(0, 1), M(1, 3)], c: [M(0, 0.2), M(1, 1)] }, st);
  assert.equal(d.sol, 3);
  near(d.saved, 3 * 0.3);
  assert.equal(book.solarDay({}, st), null);
});
