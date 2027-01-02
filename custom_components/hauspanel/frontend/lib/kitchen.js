// Ovens, steamers and coffee machines (#244): one device each, with a popup of their own. They only show what the
// machine reports: no drum, no "take it out" reminder, no place in the chip for household machines.
import { h, icon, entityName, formatNumber, formatTime, fmtState, devEntities } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { applianceSlots, kitchenKind } from "./usage.js";
import { readAppliance, stateLabel, doorOpen, ring } from "./appliance.js";
import { stat } from "./popkit.js";
import { t } from "./i18n.js";

export const KITCHEN_ICONS = { oven: "mdi:stove", steam: "mdi:pot-steam-outline", coffee: "mdi:coffee-maker-outline" };

/** Home Connect's reminders of a coffee machine and an oven: event sensors that say "present" while it asks for something. */
const HINT = /^(bean_container_empty|water_tank_empty|drip_tray_full|keep_milk_tank_cool|descaling_in_\d+_cups|calc_n_clean_in\d+cups|device_(should_be|descaling|cleaning|calc_n_clean)_\w+|(regular_)?preheat_finished)$/;
const DROPS = new Set(["", "off", "unknown", "unavailable", "none"]);

/**
 * What one of these machines reports (homeassistant/components/home_connect: sensor.py, number.py, light.py), by
 * translation_key first, else by the end of the entity id: the slots of every appliance plus the temperature inside,
 * the target, the light, the selected drink, the counters and the reminders.
 */
export function kitchenParts(hass, dev, idx) {
  const ents = (idx ? devEntities(hass, dev, idx) : Object.values(hass.entities || {}).filter((e) => e.device_id === dev))
    .filter((e) => !e.disabled_by && !e.hidden && hass.states[e.entity_id]);
  const find = (dom, key, re) => {
    const mine = ents.filter((e) => dom.includes(e.entity_id.split(".")[0]));
    return (mine.find((e) => key.includes(e.translation_key)) || mine.find((e) => re.test(e.entity_id)))?.entity_id || null;
  };
  const sensors = ents.filter((e) => e.entity_id.startsWith("sensor."));
  return {
    dev, kind: kitchenKind(hass, dev, idx), ...applianceSlots(hass, [dev], () => true, idx),
    temp: find(["sensor"], ["oven_current_cavity_temperature"], /_(cavity_temperature|garraumtemperatur)$/),
    target: find(["number", "sensor"], ["setpoint_temperature"], /_(setpoint_temperature|solltemperatur)$/),
    light: find(["light", "binary_sensor"], ["internal_light", "interior_illumination_active"], /_(internal_light|innenbeleuchtung|interior_illumination_active)$/),
    selected: find(["select", "sensor"], ["selected_program"], /_(selected_program|ausgewahltes_programm)$/),
    counters: sensors.filter((e) => /_counter$/.test(e.translation_key || "")).map((e) => e.entity_id).sort(),
    hints: sensors.filter((e) => HINT.test(e.translation_key || "")).map((e) => e.entity_id).sort(),
  };
}

const known = (st) => !!st && !DROPS.has(String(st.state).toLowerCase());
/** A program's name: Home Assistant's own wording, else the key made readable ("…program_heating_mode_hot_air" → "Heating mode hot air"). */
function programName(hass, id) {
  const st = id && hass.states[id];
  if (!known(st)) return null;
  const own = fmtState(hass, st);
  if (own && own !== st.state) return own;
  const x = String(st.state).replace(/^.*program_/, "").replace(/_/g, " ").trim();
  return x.charAt(0).toUpperCase() + x.slice(1);
}

/** What the tile and the popup say: { r, label, program, left, error, progress }. */
export function readKitchen(hass, p) {
  const st = hass.states[p.state];
  const r = readAppliance(hass, p);
  const raw = r.raw;
  // States a washer doesn't have (it asks for something, an error) in Home Assistant's own words.
  const plain = r.phase !== "off" || ["", "off", "inactive", "standby", "ready", "idle", "unknown", "unavailable"].includes(raw);
  const label = !st || st.state === "unavailable" ? t("unavailable") : plain ? stateLabel(r) : fmtState(hass, st) || st.state;
  const program = r.active || r.phase === "later" ? programName(hass, p.program) || programName(hass, p.selected) : p.kind === "coffee" && raw === "ready" ? programName(hass, p.selected) : null;
  return { r, label, program, left: r.left, progress: r.progress, attention: !plain };
}

const timeLeft = (min) => t("min_left", { n: Math.max(1, Math.round(min)) });

/** The tile's line: "Hot air · 32 min left" while it runs, else the state. */
export function kitchenText(hass, p) {
  const k = readKitchen(hass, p);
  if (!k.r.active) return k.label;
  return [k.r.phase === "pause" ? k.label : k.program || k.label, k.left != null ? timeLeft(k.left) : k.progress != null ? `${Math.round(k.progress)} %` : null].filter(Boolean).join(" · ");
}

/** The popup's facts: [{ key, icon, label, value }], only what the machine reports. */
export function kitchenFacts(hass, p) {
  const out = [];
  const value = (id) => {
    const st = hass.states[id];
    const v = Number(st?.state);
    return st && st.state !== "" && Number.isFinite(v) ? `${formatNumber(hass, v, 0)}${st.attributes.unit_of_measurement ? ` ${st.attributes.unit_of_measurement}` : ""}` : null;
  };
  const add = (key, ic, label, v) => { if (v) out.push({ key, icon: ic, label, value: v }); };
  add("temp", "mdi:thermometer", t("kit_temp"), p.temp && value(p.temp));
  add("target", "mdi:thermometer-check", t("kit_target"), p.target && value(p.target));
  if (p.door && known(hass.states[p.door])) add("door", "mdi:door", t("kit_door"), t(doorOpen(hass, p.door) ? "ov_open_short" : "ov_closed_short"));
  if (p.light && known({ state: hass.states[p.light]?.state === "off" ? "no" : hass.states[p.light]?.state })) add("light", "mdi:lightbulb-outline", t("kit_light"), t(hass.states[p.light].state === "on" ? "on" : "off"));
  for (const id of p.counters) add(id, "mdi:counter", entityName(hass, id), value(id));
  return out;
}

/** The reminders that are up right now, in Home Assistant's own words. */
export const kitchenHints = (hass, p) => p.hints.filter((id) => ["present", "confirmed"].includes(hass.states[id]?.state)).map((id) => entityName(hass, id));

export function openKitchen(ctx, dev) {
  const hass = ctx.hass;
  const d = hass.devices?.[dev];
  const first = kitchenParts(hass, dev);
  if (!first.state) return null;
  const area = d?.area_id && ctx.model.areaById.get(d.area_id)?.name;
  const rg = ring();
  const big = h("b");
  const unit = h("small");
  const center = h("div", { class: "hp-app-center" }, big, unit);
  const look = h("div", { class: "hp-app-drum kitchen" }, icon(KITCHEN_ICONS[first.kind]));
  const status = h("span", { class: "hp-app-status" });
  const prog = h("div", { class: "hp-app-prog" });
  const eta = h("div", { class: "hp-app-eta" });
  const hero = h("div", { class: `hp-app-hero kitchen ${first.kind}` }, h("div", { class: "hp-app-dial" }, rg.svg, look, center), h("div", { class: "hp-app-info" }, status, prog, eta));
  const stats = h("div", { class: "hp-app-stats hp-pr-stats" });
  const hints = h("div", { class: "hp-app-hints" });
  const more = h("button", { class: "hp-btn ghost" }, icon("mdi:home-assistant"), t("more_short"));
  const sheet = openSheet(ctx, { title: d?.name_by_user || d?.name || "", subtitle: area, cls: "appliance machine" });
  more.addEventListener("click", () => { sheet.close(); openMoreInfo(ctx.root, first.state); });
  sheet.body.append(hero, stats, hints, h("div", { class: "hp-sheet-actions hp-app-foot" }, more));

  let sig = null;
  let els = [];
  const update = (hs) => {
    const p = kitchenParts(hs, dev);
    if (!p.state) return;
    const k = readKitchen(hs, p);
    const { r } = k;
    hero.classList.toggle("active", r.active);
    hero.classList.toggle("paused", r.phase === "pause");
    rg.set(r.active ? r.progress : r.phase === "done" ? 100 : 0);
    rg.svg.classList.toggle("idle", !r.active && r.phase !== "done");
    if (r.active && k.left != null) {
      big.textContent = k.left >= 60 ? `${Math.floor(k.left / 60)}:${String(Math.round(k.left % 60)).padStart(2, "0")}` : String(Math.max(1, Math.round(k.left)));
      unit.textContent = t(k.left >= 60 ? "app_h_left" : "app_min_left");
    } else if (r.active && k.progress != null) {
      big.textContent = String(Math.round(k.progress));
      unit.textContent = "%";
    } else big.textContent = unit.textContent = "";
    center.classList.toggle("empty", !big.textContent);
    look.classList.toggle("dim", !!big.textContent);
    status.textContent = k.label;
    status.dataset.phase = k.attention ? "fail" : r.phase;
    prog.replaceChildren(...(k.program ? [h("span", {}, k.program)] : []));
    prog.hidden = !k.program;
    eta.textContent = r.active && k.left != null ? t("app_done_at", { time: formatTime(hs, new Date(Date.now() + k.left * 60000)) }) : "";
    eta.hidden = !eta.textContent;
    const facts = kitchenFacts(hs, p);
    const next = facts.map((f) => f.key).join();
    if (next !== sig) {
      sig = next;
      els = facts.map((f) => stat(f.icon, f.label));
      stats.replaceChildren(...els);
      stats.hidden = !els.length;
    }
    els.forEach((el, i) => el.set(facts[i].value));
    const up = kitchenHints(hs, p);
    hints.replaceChildren(...up.map((txt) => h("div", { class: "hp-app-hint" }, icon("mdi:information-outline"), h("span", {}, txt))));
    hints.hidden = !up.length;
  };
  update(hass);
  sheet.updaters.push(update);
  return sheet;
}
