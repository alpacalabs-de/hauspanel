// Fuel prices from the Tankerkönig integration (#68): a status chip with the cheapest price of the
// fuel picked, and a popup with every station, its prices and whether it is open.
// Found through the entity registry, not by name (checked against homeassistant/components/tankerkoenig):
// one device per station, a price sensor per fuel with translation_key "e5", "e10" or "diesel" (in €),
// and a binary sensor with translation_key "status" (device class opening, on = open).
import { h, icon, formatNumber } from "./util.js";
import { t } from "./i18n.js";
import { openSheet } from "./dialogs.js";

export const FUEL_KINDS = ["e5", "e10", "diesel"];
export const FUEL_LABEL = { e5: "Super E5", e10: "Super E10", diesel: "Diesel" };
const PLATFORM = "tankerkoenig";

/** The stations: [{ dev, name, prices: { e5, e10, diesel } (entity ids), open (entity id or null) }], by name. */
export function fuelStations(hass) {
  const by = new Map();
  for (const e of Object.values(hass.entities || {})) {
    if (e.platform !== PLATFORM || !e.device_id || e.disabled_by) continue;
    const st = by.get(e.device_id) || { dev: e.device_id, name: "", prices: {}, open: null };
    if (e.entity_id.startsWith("sensor.") && FUEL_KINDS.includes(e.translation_key)) st.prices[e.translation_key] = e.entity_id;
    else if (e.entity_id.startsWith("binary_sensor.") && e.translation_key === "status") st.open = e.entity_id;
    by.set(e.device_id, st);
  }
  return [...by.values()].filter((s) => Object.keys(s.prices).length).map((s) => {
    const d = hass.devices?.[s.dev];
    return { ...s, name: d?.name_by_user || d?.name || s.dev };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** The settings: which fuel (house setting fuel.kind, E10 by default) and which stations (fuel.stations, missing = all). */
export function fuelPrefs(s) {
  const f = s?.fuel || {};
  return { kind: FUEL_KINDS.includes(f.kind) ? f.kind : "e10", stations: Array.isArray(f.stations) && f.stations.length ? f.stations : null };
}

/** The stations picked in the settings. */
export const pickedStations = (hass, prefs) => fuelStations(hass).filter((s) => !prefs.stations || prefs.stations.includes(s.dev));

/** A price as a number, or null (unavailable, unknown, missing). */
export function fuelPrice(hass, id) {
  const v = Number(hass.states[id]?.state);
  return id && hass.states[id] && Number.isFinite(v) && v > 0 ? v : null;
}

/** Open: its status sensor is on; without one it counts as open, unavailable as closed. */
export const stationOpen = (hass, s) => (s.open ? hass.states[s.open]?.state === "on" : true);

/** The cheapest open station for a fuel: { dev, name, price } or null. */
export function cheapestFuel(hass, stations, kind) {
  let best = null;
  for (const s of stations) {
    if (!stationOpen(hass, s)) continue;
    const p = fuelPrice(hass, s.prices[kind]);
    if (p != null && (!best || p < best.price)) best = { dev: s.dev, name: s.name, price: p };
  }
  return best;
}

export const priceText = (hass, v) => (v == null ? "–" : `${formatNumber(hass, v, 3)} €`);

/** The chip: the cheapest price and where, or that none is open. */
export function fuelChipText(hass, prefs) {
  const best = cheapestFuel(hass, pickedStations(hass, prefs), prefs.kind);
  return best ? `${priceText(hass, best.price)} · ${best.name}` : t("fuel_none_open");
}

/** The popup: every picked station with its prices, closed ones dimmed, the cheapest lit. Live. */
export function openFuel(ctx) {
  const prefs = fuelPrefs(ctx.settings.s);
  const sheet = openSheet(ctx, { title: t("fuel"), subtitle: FUEL_LABEL[prefs.kind], cls: "qsheet fuel" });
  const list = h("div", { class: "hp-qlist" });
  sheet.body.append(list);
  const draw = (hs) => {
    const stations = pickedStations(hs, prefs);
    const best = cheapestFuel(hs, stations, prefs.kind);
    // Open ones by price of the picked fuel, the closed ones after them.
    const key = (s) => [stationOpen(hs, s) ? 0 : 1, fuelPrice(hs, s.prices[prefs.kind]) ?? 99];
    const sorted = [...stations].sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
    list.replaceChildren(...(sorted.length ? sorted.map((s) => {
      const open = stationOpen(hs, s);
      const prices = FUEL_KINDS.filter((k) => s.prices[k]).map((k) =>
        h("span", { class: `hp-fuel-price ${k === prefs.kind ? "main" : ""}` }, h("small", {}, FUEL_LABEL[k]), h("b", {}, priceText(hs, fuelPrice(hs, s.prices[k])))));
      return h("div", { class: `hp-qrow hp-fuel-row ${open ? "" : "off"} ${best?.dev === s.dev ? "best" : ""}` },
        h("span", { class: "hp-qrow-ic" }, icon("mdi:gas-station")),
        h("div", { class: "hp-qrow-text" }, h("b", {}, s.name), h("small", {}, best?.dev === s.dev ? `${t("fuel_cheapest")} · ${t("fuel_open")}` : open ? t("fuel_open") : t("fuel_closed"))),
        h("div", { class: "hp-fuel-prices" }, ...prices));
    }) : [h("div", { class: "hp-muted small" }, t("none_found"))]));
  };
  draw(ctx.hass);
  sheet.updaters.push(draw);
  return sheet;
}
