// What the solar system made and saved, month by month from the long-term statistics, and how much of its cost is paid
// off (#234). Pure functions; the solar popup asks Home Assistant and shows the result.
import { houseUse, costStatOf, gridMeters } from "./energy.js";

const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/** Every statistic the sums need: { solar, imp: [{ id, cost, price }], exp: [{ id, cost, price }], charge, discharge, ids }. */
export function solarStats(hass, prefs, info) {
  const src = prefs?.energy_sources || [];
  const priceOf = (number, entity) => num(number) ?? num(hass?.states?.[entity]?.state);
  const solar = src.filter((x) => x.type === "solar" && x.stat_energy_from).map((x) => x.stat_energy_from);
  const imp = gridMeters(prefs).map((m) => ({ id: m.from, cost: costStatOf(info, m.flow.stat_cost, m.from), price: priceOf(m.priceNumber, m.priceEntity) }));
  const exp = [];
  for (const s of src.filter((x) => x.type === "grid")) {
    // Newer settings keep the feed-in on the source ("…_export"), older ones in flow_to.
    const flows = s.flow_to?.length ? s.flow_to.map((f) => ({ id: f.stat_energy_to, comp: f.stat_compensation, n: f.number_energy_price, e: f.entity_energy_price }))
      : [{ id: s.stat_energy_to, comp: s.stat_compensation, n: s.number_energy_price_export, e: s.entity_energy_price_export }];
    for (const f of flows) if (f.id) exp.push({ id: f.id, cost: f.comp || info?.cost_sensors?.[f.id] || null, price: priceOf(f.n, f.e) });
  }
  const batt = src.filter((x) => x.type === "battery");
  const charge = batt.map((b) => b.stat_energy_to).filter(Boolean);
  const discharge = batt.map((b) => b.stat_energy_from).filter(Boolean);
  const energy = [...new Set([...solar, ...imp.map((x) => x.id), ...exp.map((x) => x.id), ...charge, ...discharge])];
  const money = [...new Set([...imp, ...exp].map((x) => x.cost).filter(Boolean))];
  return { solar, imp, exp, charge, discharge, energy, money };
}

/**
 * One line per stretch of time (the rows' own starts): [{ t, sol, self, exp, saved }], energy in kWh. Used at home is the
 * sun's share of what the house used, straight or out of the battery; it saved what the same energy cost from the grid
 * then (the cost statistic divided by the energy, so a dynamic price counts as it was), plus what the feed-in earned.
 * `saved` is null when there is no price at all.
 */
export function solarLines(raw, stats) {
  const at = new Map();
  const put = (id, kind) => {
    for (const row of raw?.[id] || []) {
      const ts = new Date(row.start).getTime();
      const v = num(row.change);
      if (!Number.isFinite(ts) || v == null) continue;
      if (!at.has(ts)) at.set(ts, {});
      const line = at.get(ts);
      line[kind] = (line[kind] || 0) + (kind.startsWith("$") ? v : Math.max(0, v));
    }
  };
  for (const id of stats.solar) put(id, "sol");
  stats.imp.forEach((m, i) => { put(m.id, `imp${i}`); if (m.cost) put(m.cost, `$imp${i}`); });
  stats.exp.forEach((m, i) => { put(m.id, `exp${i}`); if (m.cost) put(m.cost, `$exp${i}`); });
  for (const id of stats.charge) put(id, "charge");
  for (const id of stats.discharge) put(id, "discharge");
  const lines = [...at.entries()].sort((a, b) => a[0] - b[0]).map(([t, x]) => ({ t, x }));
  // What the grid cost per kWh: this stretch's own average, else the one over all of them, else the price now.
  const paid = (x) => {
    let cost = 0;
    let kwh = 0;
    stats.imp.forEach((m, i) => {
      const e = x[`imp${i}`] || 0;
      const c = x[`$imp${i}`];
      if (c != null) { cost += c; kwh += e; } else if (m.price != null && e > 0) { cost += e * m.price; kwh += e; }
    });
    return { cost, kwh };
  };
  const all = lines.map(({ x }) => paid(x)).reduce((a, b) => ({ cost: a.cost + b.cost, kwh: a.kwh + b.kwh }), { cost: 0, kwh: 0 });
  const fallback = all.kwh > 1 ? all.cost / all.kwh : stats.imp.find((m) => m.price != null)?.price ?? null;
  return lines.map(({ t, x }) => {
    const sumOf = (list, key) => list.reduce((a, _, i) => a + (x[`${key}${i}`] || 0), 0);
    const exp = sumOf(stats.exp, "exp");
    const sol = x.sol || 0;
    const charge = x.charge || 0;
    const discharge = x.discharge || 0;
    const use = houseUse({ imp: sumOf(stats.imp, "imp"), sol, exp, charge, discharge });
    const self = use.solar + discharge * (charge > 0 ? (charge - use.gridToBattery) / charge : 1);
    const p = paid(x);
    // Hardly anything from the grid makes the average jump (a monthly fee on two kWh).
    const price = p.kwh > 1 ? p.cost / p.kwh : fallback;
    let earned = null;
    stats.exp.forEach((m, i) => {
      const c = x[`$exp${i}`] ?? (m.price != null ? (x[`exp${i}`] || 0) * m.price : null);
      if (c != null) earned = (earned || 0) + c;
    });
    return { t, sol, self, exp, saved: price == null && earned == null ? null : (price ?? 0) * self + (earned || 0) };
  });
}

/** The lines added up: { sol, self, saved }, saved null when no line has a price. */
export function solarSum(lines) {
  return lines.reduce((a, l) => ({ sol: a.sol + l.sol, self: a.self + l.self, saved: l.saved == null ? a.saved : (a.saved || 0) + l.saved }), { sol: 0, self: 0, saved: null });
}

/**
 * How far the system is paid off: { paid, pct, years } or null without a cost. `setup` is the house setting
 * { cost, start, kwh }: what it cost, since when it runs, and what it had made before Home Assistant counted (worth as
 * much per kWh as the counted ones). Years left come from the last twelve full months, or from the time since the start
 * when that reaches back a year and the yield before is known; with less to go on there is no guess (years null).
 */
export function payback(lines, setup, now = new Date()) {
  const cost = num(setup?.cost);
  const all = solarSum(lines);
  if (!(cost > 0) || all.saved == null) return null;
  const before = Math.max(0, num(setup.kwh) || 0);
  const paid = all.saved + (all.sol > 0 ? (before * all.saved) / all.sol : 0);
  const left = Math.max(0, cost - paid);
  const full = lines.filter((l) => l.t < new Date(now.getFullYear(), now.getMonth(), 1).getTime()).slice(-12);
  const start = setup.start ? new Date(`${setup.start}T00:00:00`).getTime() : NaN;
  const age = (now.getTime() - start) / (365.25 * 86400e3);
  let year = null;
  if (full.length === 12) year = solarSum(full).saved;
  else if (age >= 1 && before > 0) year = paid / age;
  return { paid, pct: Math.min(100, Math.max(0, (paid / cost) * 100)), years: left === 0 ? 0 : year > 0 ? left / year : null };
}
/** Today from its five-minute rows, added up first: in five minutes there is too little energy for an average price. */
export function solarDay(raw, stats) {
  const one = {};
  for (const [id, rows] of Object.entries(raw || {})) if (rows?.length) one[id] = [{ start: 0, change: rows.reduce((a, r) => a + (Number(r.change) || 0), 0) }];
  const lines = solarLines(one, stats);
  return lines.length ? solarSum(lines) : null;
}
