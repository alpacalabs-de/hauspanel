// Heat pump popup: the outdoor unit with its fan, hot flow and cool return as moving pipes, the hot water tank,
// pumps and heating rods, power now and what heating costs today and this month.
import { h, icon } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { watts, formatWatts } from "./usage.js";
import { t } from "./i18n.js";
import { num, live, stat, hint, btn, twoTap, historyChart, fmt } from "./popkit.js";

// The heat pump's own flow and return, and those of the heating circuit behind the tank. The circuit's
// sensors would match the heat pump's names too, so flow and return leave them out (a lookahead, since
// Safari 15 knows no lookbehind) and one sensor never stands in both places.
const SLOTS = [
  ["flow", /^sensor\.(?!.*_(heizkreis|heating)_).*_vorlauftemperatur$|^(?!.*_heating_).*_flow_temperature$/],
  ["ret", /^sensor\.(?!.*_(heizkreis|heating)_).*_rucklauftemperatur$|^(?!.*_heating_).*_return_temperature$/],
  ["hcFlow", /^sensor\..*_(heizkreis_vorlauf(temperatur)?|heating_flow_temperature|supply_temp_s1)$/],
  ["hcReturn", /^sensor\..*_(heizkreis_rucklauf(temperatur)?|heating_return_temperature)$/],
  ["outside", /^sensor\..*_(aussentemperatur|outside_temperature)$/],
  ["tank", /^sensor\..*_(speichertemperatur|tank_water_temperature)$/],
  ["fan", /^sensor\..*_(lufterfrequenz|fan_frequency)$/],
  ["demand", /^sensor\..*_(nachfrageanteil|demand_percentage)$/],
  ["valve3", /^binary_sensor\..*_3_wege_ventil$/],
  ["rod", /^binary_sensor\..*_heizstab$/],
  ["boost1", /^binary_sensor\..*_zuheizer_1$/],
  ["boost2", /^binary_sensor\..*_zuheizer_2$/],
];
// A boiler read out by EMS-ESP (Buderus, Bosch, Nefit …) arrives over MQTT discovery and names its
// sensors after the EMS registers. It has no water heater entity and no water pumps; what the heat
// pump is doing comes from the compressor's activity instead. Newer EMS-ESP versions write "dhw"
// where older ones wrote "ww", so both spellings count. Only used for entities of that integration,
// so these names can't catch anyone else's sensors.
const EMS = "mqtt";
const EMS_SLOTS = [
  ["flow", /^sensor\..*_curflowtemp$/],
  ["ret", /^sensor\..*_rettemp$/],
  ["outside", /^sensor\..*_outdoortemp$/],
  ["tank", /^sensor\..*_(ww|dhw_?)curtemp2?$/],
  ["demand", /^sensor\..*_hpcompspd$/],
  ["valve3", /^binary_sensor\..*_(ww|dhw_?)3wayvalve$/],
  ["power", /^sensor\..*_hpcurrpower$/],
  ["activity", /^sensor\..*_hpactivity$/],
  ["pc1", /^binary_sensor\..*_pc1on$/],
  ["circ", /^switch\..*_(ww|dhw_?)circ$/],
];
// Nibe F series with EB101 (nibe_heatpump) calls its entities whatever the coil is called, but every
// one carries its register number at the end of the unique_id (and, unless renamed, of the entity id).
// The frontend sees no unique_id, so HausPanel's backend sends them (hauspanel/registers). The priority
// register says what it is doing: hot water means the valve feeds the tank, anything but off means it
// runs. The heating rod's register is its power, so more than 0 means it is on.
const NIBE = "nibe_heatpump";
const NIBE_SLOTS = { 40004: "outside", 40008: "hcFlow", 40012: "hcReturn", 40013: "tank", 44058: "flow", 44055: "ret", 41002: "fan", 43086: "prio", 43084: "rod" };
let registers = {};
let regEntities = null;
/** The register numbers from the backend, { entity_id: number } (tests set them by hand). */
export function setRegisters(map) { registers = map || {}; }
const registerOf = (e) => registers[e.entity_id] ?? Number(/_(\d{5})$/.exec(e.entity_id)?.[1]);
/** Asks the backend for the register numbers once per entity registry, and only in a house with a Nibe heat pump. */
export function loadRegisters(hass, onLoaded) {
  if (!hass?.entities || hass.entities === regEntities) return;
  regEntities = hass.entities;
  if (!Object.values(hass.entities).some((e) => e.platform === NIBE)) return;
  hass.callWS({ type: "hauspanel/registers" }).then((r) => { registers = r || {}; onLoaded?.(); }).catch(() => { /* an older backend: entity ids only */ });
}
// Compressor activity values that mean it isn't doing anything (EMS-ESP also has placeholders for
// "there is no heat pump here"). Everything else it knows — heating, cooling, pool — runs.
const IDLE_ACTIVITY = new Set(["", "off", "none", "not installed", "unknown", "unavailable"]);
// Defrosting is the compressor working too, a compressor alarm is not.
const RUNNING = new Set(["running", "hot_water", "defrost"]);
const ACT_TEXT = { hot_water: "hp_hot_water", defrost: "hp_defrost", alarm: "hp_alarm" };
// Hot water on an EMS-ESP system: a charge switch that starts and stops one charge. It sits on the
// thermostat, not on the boiler, so it is only used when there is no doubt which pump it belongs to.
const CHARGE = /^switch\..*_(ww|dhw_?)charge$/;
const CHARGE_TIME = /^number\..*_(ww|dhw_?)chargeduration$/;

/** What a compressor activity sensor says: "hot_water", "defrost", "alarm", "running", "idle", or null without one. */
export function activityState(state) {
  if (state == null) return null;
  const v = String(state).trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (IDLE_ACTIVITY.has(v)) return "idle";
  if (/\balarms?\b/.test(v)) return "alarm";
  if (/\b(hot water|warm water|dhw|ww)\b/.test(v)) return "hot_water";
  return /\bdefrost(ing)?\b/.test(v) ? "defrost" : "running";
}

/** The one line that says what it is doing. */
const stateText = (act, running, hot) => (act && ACT_TEXT[act] ? t(ACT_TEXT[act]) : running ? (hot ? t("hp_hot_water") : t("hp_heating")) : t("hp_idle"));

/** Every entity of a heat pump, as { slot: entity_id }. */
export function hpSlots(hass, dev) {
  const out = {};
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev) continue;
    if (e.platform === NIBE) {
      const slot = NIBE_SLOTS[registerOf(e)];
      if (slot && !out[slot]) out[slot] = e.entity_id;
      continue;
    }
    for (const [slot, re] of e.platform === EMS ? EMS_SLOTS.concat(SLOTS) : SLOTS) if (!out[slot] && re.test(e.entity_id)) out[slot] = e.entity_id;
  }
  return out;
}

/** Heat pumps: a water heater whose device also reports flow temperature. Returns { dev, wh, climate }. */
/**
 * A device with a burner is a gas or oil boiler, not a heat pump (#130). ViCare names its burner entities
 * "burner…" (burner active, modulation, starts, hours); a heat pump has a compressor there instead.
 */
const BURNER = /burner|brenner/i;
export function hasBurner(hass, dev) {
  if (!dev) return false;
  return Object.values(hass.entities || {}).some((x) => x.device_id === dev && (BURNER.test(x.translation_key || "") || BURNER.test(x.entity_id)));
}

export function heatPumps(hass) {
  const out = [];
  const seen = new Set();
  for (const e of Object.values(hass.entities || {})) {
    if (!e.entity_id.startsWith("water_heater.") || !e.device_id) continue;
    const s = hpSlots(hass, e.device_id);
    if (!s.flow && !s.tank && !s.hcFlow) continue;
    if (hasBurner(hass, e.device_id)) continue;
    // The heating zone of the same integration (its own device).
    const climate = Object.values(hass.entities).find((x) => x.entity_id.startsWith("climate.") && x.platform === e.platform)?.entity_id || null;
    seen.add(e.device_id);
    out.push({ dev: e.device_id, wh: e.entity_id, climate });
  }
  // EMS-ESP has no water heater: a device reporting the compressor's power plus a flow or tank
  // temperature is one too. No climate here — over MQTT that would pick up any old thermostat.
  // A Nibe whose water heater is switched off: its flow or tank register is enough.
  for (const e of Object.values(hass.entities || {})) {
    if ((e.platform !== EMS && e.platform !== NIBE) || !e.device_id || seen.has(e.device_id)) continue;
    const s = hpSlots(hass, e.device_id);
    if ((e.platform === EMS && !s.power) || (!s.flow && !s.tank)) continue;
    seen.add(e.device_id);
    out.push({ dev: e.device_id, wh: null, climate: null });
  }
  return out;
}
export function heatPumpOf(hass, entityId) {
  const dev = hass.entities?.[entityId]?.device_id;
  return heatPumps(hass).find((p) => p.dev === dev || (p.climate && hass.entities?.[p.climate]?.device_id === dev)) || null;
}

/**
 * The hot water charge switch of an EMS-ESP system, or null. It lives on the thermostat device, so
 * it can only be matched to a heat pump when there is exactly one pump without a water heater and
 * exactly one such switch. Anything less certain gets no button rather than the wrong one.
 */
export function chargeSwitch(hass) {
  if (heatPumps(hass).filter((p) => !p.wh).length !== 1) return null;
  const found = Object.values(hass.entities || {}).filter((e) => e.platform === EMS && CHARGE.test(e.entity_id));
  return found.length === 1 ? found[0].entity_id : null;
}
/** How many minutes one charge runs, from the number entity on the switch's own device. */
/**
 * The hot water button: "Hot water now · 60 min" while it would start a charge of known length (EMS-ESP),
 * "Back to auto" without a length while one runs. The length used to be a separate note with the same name (#28).
 */
export function boostLabel(on, minutes, fmtNum = String) {
  if (on) return t("hp_boost_stop");
  return minutes != null ? `${t("hp_boost")} · ${fmtNum(minutes)} min` : t("hp_boost");
}

const chargeMinutes = (hass, id) => {
  const dev = hass.entities?.[id]?.device_id;
  const e = dev && Object.values(hass.entities).find((x) => x.device_id === dev && CHARGE_TIME.test(x.entity_id));
  return e ? num(hass, e.entity_id) : null;
};

const prioOf = (hass, s) => {
  const v = hass.states[s.prio]?.state;
  return v == null || v === "unavailable" || v === "unknown" ? null : String(v).trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
};
/** Whether a part is on: a binary sensor says on, Nibe's priority says hot water (valve), a power sensor (Nibe's heating rod) more than 0. */
export function partOn(hass, s, k) {
  if (k === "valve3" && s.prio) return /^hot ?water$/.test(prioOf(hass, s) || "");
  const id = s[k];
  if (!id) return false;
  const v = hass.states[id]?.state;
  return id.startsWith("sensor.") ? Number(v) > 0 : v === "on";
}
/** What it is doing: the compressor's activity if known, else Nibe's priority, else the water pumps and the valve. */
export function hpState(hass, s, pumpIds) {
  const act = activityState(hass.states[s.activity]?.state);
  const prio = s.prio ? prioOf(hass, s) : null;
  const running = act ? RUNNING.has(act) : s.prio ? !!prio && prio !== "off" : pumpIds.some((id) => hass.states[id]?.state === "on");
  return { act, running, hot: act ? act === "hot_water" : partOn(hass, s, "valve3") };
}

const pumps = (hass, dev) => Object.values(hass.entities).filter((e) => e.device_id === dev && /^binary_sensor\..*_(wasserpumpe|water_pump)_\d+$/.test(e.entity_id)).map((e) => e.entity_id);

/**
 * What is running right now, as [icon, label, class] each. An EMS-ESP boiler has no water pumps at
 * all, so without the compressor itself the list would say "nothing running" while it heats; its
 * heating circuit pump and hot water circulation come along. Heat pumps that report water pumps
 * are untouched: only a heat pump that knows its compressor's activity shows the compressor.
 */
export function runningParts(hass, s, pumpIds, running) {
  const on = (id) => !!id && hass.states[id]?.state === "on";
  const demand = s.demand ? Number(hass.states[s.demand]?.state) : NaN;
  const parts = [];
  if (s.activity && (running || demand > 0)) parts.push(["mdi:air-conditioner", t("hp_compressor"), "comp"]);
  if (on(s.pc1)) parts.push(["mdi:pump", t("hp_circuit_pump"), "pc1"]);
  if (on(s.circ)) parts.push(["mdi:water-sync", t("hp_circ"), "circ"]);
  pumpIds.forEach((id, i) => { if (on(id)) parts.push(["mdi:pump", t("hp_pump_n", { n: i + 1 }), ""]); });
  // Nibe has no pump sensors: its pump runs whenever the priority is anything but off.
  if (s.prio && running) parts.push(["mdi:pump", t("hp_pump_n", { n: 1 }), ""]);
  for (const [k, ic, l] of [["valve3", "mdi:valve", "hp_valve"], ["rod", "mdi:heating-coil", "hp_rod"], ["boost1", "mdi:fire", "hp_backup"]]) {
    if (partOn(hass, s, k)) parts.push([ic, t(l), k]);
  }
  return parts;
}
const costSensor = (hass, re) => Object.keys(hass.states).find((id) => id.startsWith("sensor.") && re.test(id));

/** Heating circuit flow minus return in kelvin, or null without both. */
export function circuitSpread(hass, s) {
  if (!live(hass, s.hcFlow) || !live(hass, s.hcReturn)) return null;
  const f = num(hass, s.hcFlow);
  const r = num(hass, s.hcReturn);
  return f != null && r != null ? Math.round((f - r) * 10) / 10 : null;
}

/** What the hot water button does now: { start, call: [domain, service, data] }. Starting takes two taps. */
export function boostCall(hass, p, chargeId) {
  if (chargeId) {
    const on = hass.states[chargeId]?.state === "on";
    return { start: !on, call: ["switch", on ? "turn_off" : "turn_on", { entity_id: chargeId }] };
  }
  const on = hass.states[p.wh]?.attributes.operation_mode === "force_hot_water";
  return { start: !on, call: ["water_heater", "set_operation_mode", { entity_id: p.wh, operation_mode: on ? "auto" : "force_hot_water" }] };
}

export function heatPumpText(hass, p) {
  const s = hpSlots(hass, p.dev);
  const { act, running, hot } = hpState(hass, s, pumps(hass, p.dev));
  const tank = num(hass, s.tank);
  return [stateText(act, running, hot), tank != null ? `${fmt(hass, tank, 0)}° ${t("hp_tank_short")}` : null].filter(Boolean).join(" · ");
}

export function openHeatPump(ctx, p) {
  const hass = ctx.hass;
  const s = hpSlots(hass, p.dev);
  const pumpIds = pumps(hass, p.dev);
  const powerId = (ctx.energyPrefs?.device_consumption || []).find((d) => /w(a|ä|ae)rmepumpe|heat.?pump/i.test(`${d.name || ""} ${d.stat_consumption}`))?.stat_rate || s.power || null;
  const costDay = costSensor(hass, /tageskosten_w(a|ae)rmepumpe|heat_pump.*cost.*day/);
  const costMonth = costSensor(hass, /monatskosten_w(a|ae)rmepumpe/);
  const useDay = costSensor(hass, /tagesverbrauch_w(a|ae)rmepumpe/);
  const area = ctx.model.areaById.get(hass.devices?.[p.dev]?.area_id)?.name;

  // Scene: outdoor unit → pipes → tank / house
  const fan = h("div", { class: "hp-hp-fan" }, h("i"), h("i"), h("i"));
  const unit = h("div", { class: "hp-hp-unit" }, fan);
  const flowT = h("b", { class: "flow" });
  const retT = h("b", { class: "ret" });
  const pipes = h("div", { class: "hp-hp-pipes" }, h("div", { class: "pipe hot" }, h("i")), h("div", { class: "pipe cold" }, h("i")), flowT, retT);
  const tankFill = h("i", { class: "fill" });
  const tankT = h("b");
  const tank = h("div", { class: "hp-hp-tank" }, tankFill, h("div", { class: "lbl" }, tankT, h("small", {}, t("hp_tank"))));
  // The heating circuit behind the tank: flow and return to the house, grey while the valve sends the heat to the tank.
  const circuit = !!(s.hcFlow || s.hcReturn);
  const hcFlowT = h("b", { class: "flow" });
  const hcRetT = h("b", { class: "ret" });
  const hcPipes = h("div", { class: "hp-hp-pipes circuit" }, h("div", { class: "pipe hot" }, h("i")), h("div", { class: "pipe cold" }, h("i")), hcFlowT, hcRetT);
  const house = h("div", { class: "hp-hp-house" }, icon("mdi:home-thermometer-outline"), h("span", {}, t("hp_circuit")));
  const mode = h("span", { class: "hp-app-status" });
  const outside = h("span", { class: "hp-hp-out" });
  // Top: what it does and the weather; below: outdoor unit → pipes → tank.
  const scene = h("div", { class: "hp-hp-scene" }, h("div", { class: "hp-hp-head" }, mode, outside), h("div", { class: `hp-hp-graphic${circuit ? " circuit" : ""}` }, unit, pipes, tank, ...(circuit ? [hcPipes, house] : [])));

  const sPow = stat("mdi:flash", t("power_now"));
  const sDay = stat("mdi:currency-eur", t("hp_today"));
  const sMonth = stat("mdi:calendar-month", t("hp_month"));
  const sDemand = stat("mdi:speedometer", t("hp_demand"));
  const sSpread = stat("mdi:arrow-expand-vertical", t("hp_spread"));
  const stats = h("div", { class: "hp-app-stats hp-pr-stats" }, sPow, sDay, sMonth, sDemand, ...(circuit ? [sSpread] : []));
  const parts = h("div", { class: "hp-hp-parts" });
  const hints = h("div", { class: "hp-app-hints" });
  const chart = historyChart(ctx, { label: t("hp_24h"), hours: 24, unit: "°", digits: 0, minSpan: 5,
    series: [{ id: s.flow, cls: "now", area: true }, ...(s.tank ? [{ id: s.tank, cls: "target" }] : []), ...(s.hcFlow ? [{ id: s.hcFlow, cls: "circuit" }] : [])].filter((x) => x.id) });

  const sheet = openSheet(ctx, { title: t("hp_title"), subtitle: area, cls: "appliance heatpump" });
  // Without a water heater (EMS-ESP) a charge switch does the same job, if there is exactly one.
  const chargeId = p.wh ? null : chargeSwitch(hass);
  // Starting a charge takes two taps (a stray tap on a wall tablet would start one, and it can't
  // always be stopped again), going back to auto one.
  const boost = twoTap(btn("mdi:water-boiler", t("hp_boost")), () => ctx.hass.callService(...boostCall(ctx.hass, p, chargeId).call), t("pk_tap_again"),
    () => boostCall(ctx.hass, p, chargeId).start);
  const canBoost = p.wh ? (hass.states[p.wh]?.attributes.operation_list || []).includes("force_hot_water") : !!chargeId;
  const moreId = p.wh || s.activity || s.flow || null;
  const more = btn("mdi:home-assistant", t("more_short"));
  more.addEventListener("click", () => { sheet.close(); openMoreInfo(ctx.root, moreId); });
  sheet.body.append(scene, stats, parts, hints, chart, h("div", { class: "hp-sheet-actions hp-app-foot" }, ...(canBoost ? [boost] : []), ...(moreId ? [more] : [])));

  const update = (hs) => {
    const { act, running, hot } = hpState(hs, s, pumpIds);
    scene.classList.toggle("run", running);
    scene.classList.toggle("dhw", hot);
    const fq = num(hs, s.fan);
    const demand = num(hs, s.demand);
    // Without a fan frequency (EMS-ESP reports none) the compressor's speed turns the fan.
    const turn = fq ? 6 / fq : demand > 0 ? 3 - (Math.min(100, demand) / 100) * 2.5 : 0;
    fan.style.animationDuration = turn ? `${Math.max(0.25, turn).toFixed(2)}s` : "";
    fan.classList.toggle("spin", !!turn);
    outside.replaceChildren(...(live(hs, s.outside) ? [icon("mdi:thermometer"), `${fmt(hs, num(hs, s.outside), 0)}° ${t("hp_outside")}`] : []));
    flowT.textContent = live(hs, s.flow) ? `${fmt(hs, num(hs, s.flow), 1)}°` : "";
    retT.textContent = live(hs, s.ret) ? `${fmt(hs, num(hs, s.ret), 1)}°` : "";
    const tv = num(hs, s.tank);
    tankT.textContent = tv != null ? `${fmt(hs, tv, 0)}°` : "–";
    hcFlowT.textContent = live(hs, s.hcFlow) ? `${fmt(hs, num(hs, s.hcFlow), 1)}°` : "";
    hcRetT.textContent = live(hs, s.hcReturn) ? `${fmt(hs, num(hs, s.hcReturn), 1)}°` : "";
    const spread = circuitSpread(hs, s);
    sSpread.set(spread != null ? `${fmt(hs, spread, 1)} K` : "–");
    tankFill.style.height = `${tv != null ? Math.max(8, Math.min(100, ((tv - 20) / 40) * 100)) : 0}%`;
    mode.textContent = stateText(act, running, hot);
    mode.dataset.phase = running ? "run" : "";
    const w = watts(hs, powerId);
    sPow.set(w != null ? formatWatts(hs, w) : "–");
    sPow.hidden = !powerId;
    sDay.set(live(hs, costDay) ? `${fmt(hs, num(hs, costDay), 2)} €` : live(hs, useDay) ? `${fmt(hs, num(hs, useDay), 1)} kWh` : "–");
    sDay.querySelector("small").textContent = live(hs, costDay) && live(hs, useDay) ? `${t("hp_today")} · ${fmt(hs, num(hs, useDay), 1)} kWh` : t("hp_today");
    sMonth.set(live(hs, costMonth) ? `${fmt(hs, num(hs, costMonth), 0)} €` : "–");
    const dem = num(hs, s.demand);
    sDemand.set(dem != null ? `${Math.round(dem)} %` : "–");
    sDemand.hidden = !s.demand;
    // Only what is running right now; the rest is quiet.
    const onParts = runningParts(hs, s, pumpIds, running);
    parts.replaceChildren(h("small", { class: "lbl" }, t("hp_running_now")),
      ...(onParts.length ? onParts.map(([ic, l, k]) => h("span", { class: `hp-hp-part on ${k}` }, icon(ic), l)) : [h("span", { class: "hp-hp-part" }, icon("mdi:sleep"), t("hp_all_quiet"))]));
    const list = [];
    if (act === "alarm") list.push(hint("mdi:alert", t("hp_alarm"), true));
    if (["rod", "boost1", "boost2"].some((k) => partOn(hs, s, k))) list.push(hint("mdi:heating-coil", t("hp_rod_on"), true));
    hints.replaceChildren(...list);
    hints.hidden = !list.length;
    if (canBoost) {
      const on = chargeId ? hs.states[chargeId]?.state === "on" : hs.states[p.wh]?.attributes.operation_mode === "force_hot_water";
      boost.classList.toggle("lit", on);
      if (!boost.classList.contains("armed")) boost.querySelector("span").textContent = boostLabel(on, chargeId ? chargeMinutes(hs, chargeId) : null, (n) => fmt(hs, n, 0));
      if (chargeId) boost.disabled = !live(hs, chargeId);
    }
  };
  update(hass);
  sheet.updaters.push(update);
  chart.load(hass);
}
