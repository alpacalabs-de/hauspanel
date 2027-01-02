// Solar popup: today's production as a glowing curve under the sun's arc, yesterday dashed for comparison,
// the best moment of the day, and what the roof made and saved today, this month and this year.
import { h, icon, formatTime, haZone, zoneParts, zoneDate } from "./util.js";
import { openSheet } from "./dialogs.js";
import { watts, formatWatts } from "./usage.js";
import { t } from "./i18n.js";
import { svgEl, num, live, stat, fmt } from "./popkit.js";
import { solarSources, solarName, money } from "./energy.js";
import { solarStats, solarLines, solarSum, solarDay, payback } from "./solarbook.js";

const find = (hass, re) => Object.keys(hass.states).find((id) => id.startsWith("sensor.") && re.test(id)) || null;

/**
 * Several inverters, one curve: the lists are sampled on all their timestamps together,
 * each keeping its last known value in between. One list comes back as it is.
 */
export function sumSeries(lists) {
  const have = (lists || []).filter((l) => l?.length);
  if (have.length < 2) return have[0] ? [...have[0]] : [];
  const times = [...new Set(have.flat().map((p) => p.t))].sort((a, b) => a - b);
  const at = have.map(() => 0);
  return times.map((tm) => {
    let v = 0;
    have.forEach((l, i) => {
      while (at[i] + 1 < l.length && l[at[i] + 1].t <= tm) at[i]++;
      if (l[at[i]].t <= tm) v += l[at[i]].v;
    });
    return { t: tm, v };
  });
}

/** Today, month, year and total from the energy statistics: { day, month, year, all, pay } or null. */
async function loadBook(ctx) {
  const st = solarStats(ctx.hass, ctx.energyPrefs, ctx.energyInfo);
  if (!st.solar.length) return null;
  const setup = ctx.settings?.s?.solarCost || null;
  const ask = (statistic_ids, start, period, units) => (statistic_ids.length
    ? ctx.hass.callWS({ type: "recorder/statistics_during_period", start_time: start.toISOString(), statistic_ids, period, types: ["change"], ...(units ? { units } : {}) })
    : Promise.resolve({}));
  const tz = haZone(ctx.hass);
  const p = zoneParts(tz, new Date());
  const today = zoneDate(tz, p.y, p.m, p.d);
  const kWh = { energy: "kWh" };
  // Money is asked for on its own: no unit conversion, and a missing cost statistic must not take the rest away.
  const both = async (start, period) => {
    const [a, b] = await Promise.all([ask(st.energy, start, period, kWh), ask(st.money, start, period).catch(() => ({}))]);
    return { ...(a || {}), ...(b || {}) };
  };
  const [months, now] = await Promise.all([both(new Date(Date.UTC(2000, 0, 1)), "month"), both(today, "5minute").catch(() => ({}))]);
  const lines = solarLines(months, st);
  if (!lines.length) return null;
  const from = (d) => lines.filter((l) => l.t >= d.getTime());
  const all = solarSum(lines);
  // The yield before Home Assistant counted, worth as much per kWh as the rest (as in payback).
  const before = Math.max(0, Number(setup?.kwh) || 0);
  if (before && all.saved != null && all.sol > 0) all.saved += (before * all.saved) / all.sol;
  all.sol += before;
  return { day: solarDay(now, st), month: solarSum(from(zoneDate(tz, p.y, p.m, 1))), year: solarSum(from(zoneDate(tz, p.y, 0, 1))), all, pay: payback(lines, setup) };
}

export function openSolar(ctx) {
  const hass = ctx.hass;
  const srcs = solarSources(ctx.energyPrefs);
  if (!srcs.length) return;
  const rates = srcs.map((s) => s.rate).filter(Boolean);
  const nameOf = (s) => solarName(hass, s, srcs.length > 1);
  // What the roof makes right now: all inverters together.
  const sunWatts = (hs) => {
    const vals = rates.map((id) => watts(hs, id)).filter((v) => v != null);
    return vals.length ? vals.reduce((a, v) => a + Math.max(0, v), 0) : null;
  };
  const ids = {
    day: find(hass, /tagesertrag_solar|solar.*(daily|today).*energy/), month: find(hass, /monatsertrag_solar/), year: find(hass, /jahresertrag_solar/),
    saveDay: find(hass, /tagesersparnis_solar/), saveMonth: find(hass, /monatsersparnis_solar/), saveYear: find(hass, /jahresersparnis_solar/),
  };

  const big = h("b");
  const sub = h("small");
  const svg = svgEl("svg", { viewBox: "0 0 340 150", preserveAspectRatio: "none", class: "hp-sol-svg" });
  const defs = svgEl("defs");
  const gr = svgEl("linearGradient", { id: "hpSolFill", x1: 0, y1: 0, x2: 0, y2: 1 });
  gr.append(svgEl("stop", { offset: 0, style: "stop-color: var(--hp-c-solar, #ffd166)", "stop-opacity": ".75" }), svgEl("stop", { offset: 1, "stop-color": "#ffb347", "stop-opacity": "0" }));
  defs.append(gr);
  svg.append(defs, svgEl("path", { d: "M10 140 Q170 -10 330 140", class: "arc" }));
  const yest = svgEl("path", { class: "yest" });
  const area = svgEl("path", { class: "area", fill: "url(#hpSolFill)" });
  const line = svgEl("path", { class: "line" });
  const sunDot = svgEl("circle", { r: 9, class: "sun" });
  const peak = svgEl("circle", { r: 4, class: "peak" });
  svg.append(yest, area, line, peak, sunDot);
  const axis = h("div", { class: "hp-sol-axis" });
  const stage = h("div", { class: "hp-sol-stage" }, svg, h("div", { class: "hp-sol-now" }, big, sub), axis);

  const sDay = stat("mdi:white-balance-sunny", t("sol_today"));
  const sSave = stat("mdi:piggy-bank-outline", t("sol_saved_today"));
  const sMonth = stat("mdi:calendar-month", t("hp_month"));
  const sYear = stat("mdi:calendar", t("sol_year"));
  const sPeak = stat("mdi:chart-bell-curve", t("sol_peak"));
  const sYest = stat("mdi:history", t("sol_vs_yesterday"));
  const sTotal = stat("mdi:sigma", t("sol_total"));
  const stats = h("div", { class: "hp-app-stats hp-pr-stats" }, sDay, sSave, sPeak, sYest, sMonth, sYear, sTotal);
  // How much of the system is paid off (#234), once its cost is entered in the settings.
  const payTxt = h("b");
  const paySub = h("small");
  const payBar = h("i");
  const pay = h("div", { class: "hp-sol-pay", hidden: true }, icon("mdi:piggy-bank-outline"), h("div", {}, payTxt, h("div", { class: "hp-bar" }, payBar), paySub));
  const sheet = openSheet(ctx, { title: srcs.length === 1 ? (srcs[0].name || t("solar")) : t("solar"), subtitle: "", cls: "appliance solar" });
  // With more than one inverter: a line each, so you can see which one makes what.
  const invRows = srcs.length > 1 ? srcs.map((s) => {
    const val = h("b", {}, "–");
    const share = h("span", {}, "");
    return { s, val, share, el: h("div", { class: "hp-water-row" }, h("span", {}, nameOf(s)), val, share) };
  }) : [];
  sheet.body.append(stage, stats, pay, ...(invRows.length ? [h("div", { class: "hp-water-rows" }, ...invRows.map((x) => x.el))] : []));

  let today = [];
  let yesterday = [];
  // The day's window: 5:00 to 21:00, so the curve always fills the arc.
  const day0 = new Date(); day0.setHours(5, 0, 0, 0);
  const day1 = new Date(); day1.setHours(21, 0, 0, 0);
  const X = (tm, base) => 10 + ((tm - base) / (day1 - day0)) * 320;
  const draw = (hs) => {
    const all = [...today, ...yesterday].map((p) => p.v);
    const max = Math.max(1, ...all);
    const Y = (v) => 140 - (v / max) * 110;
    const path = (pts, base) => pts.length > 1 ? pts.map((p, i) => `${i ? "L" : "M"}${X(p.t, base).toFixed(1)} ${Y(p.v).toFixed(1)}`).join(" ") : "";
    const dt = path(today, day0.getTime());
    line.setAttribute("d", dt);
    area.setAttribute("d", dt ? `${dt} L${X(today[today.length - 1].t, day0.getTime()).toFixed(1)} 140 L${X(today[0].t, day0.getTime()).toFixed(1)} 140 Z` : "");
    yest.setAttribute("d", path(yesterday, day0.getTime() - 86400e3));
    const best = today.reduce((a, p) => (p.v > (a?.v ?? -1) ? p : a), null);
    if (best && best.v > 0.01) {
      peak.setAttribute("cx", X(best.t, day0.getTime()));
      peak.setAttribute("cy", Y(best.v));
      sPeak.set(`${fmt(hs, best.v, 1)} kW · ${formatTime(hs, new Date(best.t))}`);
    } else { peak.setAttribute("cx", -20); sPeak.set("–"); }
    const sumOf = (pts) => pts.reduce((a, p, i) => (i ? a + ((p.t - pts[i - 1].t) / 3600e3) * pts[i - 1].v : 0), 0);
    const now = Date.now();
    const yUntilNow = sumOf(yesterday.filter((p) => p.t <= now - 86400e3));
    const tSum = sumOf(today);
    sYest.set(yUntilNow > 0.05 ? `${tSum >= yUntilNow ? "+" : "−"}${fmt(hs, Math.abs((tSum / yUntilNow - 1) * 100))} %` : "–");
  };
  // Sums from the long-term statistics (#234): { day, month, year, all } with { sol, self, saved }, once they are there.
  let book = {};
  const update = (hs) => {
    const w = sunWatts(hs);
    big.textContent = w != null ? formatWatts(hs, w) : "–";
    for (const x of invRows) {
      const v = x.s.rate ? watts(hs, x.s.rate) : null;
      const txt = v != null ? formatWatts(hs, Math.max(0, v)) : "–";
      if (x.val.textContent !== txt) x.val.textContent = txt;
      const pct = v != null && w > 0 ? `${fmt(hs, (Math.max(0, v) / w) * 100, 0)} %` : "";
      if (x.share.textContent !== pct) x.share.textContent = pct;
    }
    const sunSt = hs.states["sun.sun"];
    const up = sunSt?.state === "above_horizon";
    sub.textContent = up ? t("sol_producing") : t("ov_sun_down");
    stage.classList.toggle("night", !up);
    const frac = Math.max(0, Math.min(1, (now() - day0) / (day1 - day0)));
    const x = 10 + frac * 320;
    const tt = frac;
    const y = (1 - tt) * (1 - tt) * 140 + 2 * (1 - tt) * tt * -10 + tt * tt * 140;
    sunDot.setAttribute("cx", x);
    sunDot.setAttribute("cy", up ? y : 150);
    const kwh = (id) => (live(hs, id) ? `${fmt(hs, num(hs, id), 1)} kWh` : null);
    const eur = (id) => (live(hs, id) ? money(ctx, num(hs, id)) : null);
    // A sensor of the house's own first, as before; else the energy statistics.
    const made = (id, b) => kwh(id) || (b ? `${fmt(hs, b.sol, b.sol < 100 ? 1 : 0)} kWh` : null);
    const won = (id, b) => eur(id) || (b?.saved != null ? money(ctx, b.saved) : null);
    sDay.set(made(ids.day, book.day) || "–");
    sSave.set(won(ids.saveDay, book.day) || "–");
    sMonth.set([made(ids.month, book.month), won(ids.saveMonth, book.month)].filter(Boolean).join(" · ") || "–");
    sYear.set([made(ids.year, book.year), won(ids.saveYear, book.year)].filter(Boolean).join(" · ") || "–");
    sTotal.set([made(null, book.all), won(null, book.all)].filter(Boolean).join(" · "));
    sTotal.hidden = !book.all;
    if (today.length && w != null) {
      const last = today[today.length - 1];
      if (Date.now() - last.t > 60000) { today.push({ t: Date.now(), v: w / 1000 }); draw(hs); }
    }
  };
  const now = () => Date.now();
  axis.replaceChildren(...[6, 9, 12, 15, 18].map((hh) => {
    const d = new Date(); d.setHours(hh, 0, 0, 0);
    return h("small", { style: { left: `${((X(d.getTime(), day0.getTime())) / 340) * 100}%` } }, formatTime(hass, d));
  }));
  update(hass);
  sheet.updaters.push(update);

  loadBook(ctx).then((b) => {
    if (!b) return;
    book = b;
    update(ctx.hass);
    const p = b.pay;
    pay.hidden = !p;
    if (!p) return;
    const pct = fmt(ctx.hass, p.pct, 0);
    payTxt.textContent = p.years === 0 ? t("sol_paid_off") : p.years == null ? t("sol_paid_pct", { n: pct })
      : p.years < 1 ? t("sol_paid_soon", { n: pct }) : t("sol_paid_years", { n: pct, y: fmt(ctx.hass, p.years, 0) });
    payBar.style.width = `${p.pct}%`;
    paySub.textContent = t("sol_paid_of", { a: money(ctx, p.paid), b: money(ctx, Number(ctx.settings.s.solarCost.cost)) });
  }).catch(() => {});

  if (rates.length) {
    const start = new Date(day0.getTime() - 86400e3);
    hass.callWS({ type: "history/history_during_period", start_time: start.toISOString(), entity_ids: rates, minimal_response: true, no_attributes: true, significant_changes_only: false })
      .then((r) => {
        const pts = sumSeries(rates.map((id) => {
          const unit = hass.states[id]?.attributes.unit_of_measurement;
          return (r[id] || []).map((x) => ({ t: (x.lu ?? x.lc) * 1000, v: Number(x.s) / (unit === "W" ? 1000 : 1) })).filter((p) => Number.isFinite(p.v));
        }));
        today = pts.filter((p) => p.t >= day0.getTime() && p.t <= day1.getTime());
        yesterday = pts.filter((p) => p.t >= day0.getTime() - 86400e3 && p.t <= day1.getTime() - 86400e3);
        draw(ctx.hass);
      }).catch(() => {});
  }
}
