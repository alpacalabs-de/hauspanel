// Any card from a Home Assistant dashboard as a tile (#216): set up in YAML like there, cards from HACS included. House
// setting haCards: { <id>: { …the card's own configuration } }, key "card:ha:<id>". Only admins add and change them (the
// server keeps the setting from everybody else too: a card can run code of its own).
import { h, icon } from "./util.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";

export const HACARD_PREFIX = "card:ha:";
export const isHaCard = (key) => typeof key === "string" && key.startsWith(HACARD_PREFIX);
const idOf = (key) => key.slice(HACARD_PREFIX.length);

/** The stored configuration of a card, or null. */
export function haCardOf(s, key) {
  const c = isHaCard(key) ? s?.haCards?.[idOf(key)] : null;
  return c && typeof c === "object" && typeof c.type === "string" ? c : null;
}
/** What is wrong with a configuration: the key of the message, or null when it can be stored. */
export function haCardError(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return "hacard_bad";
  return typeof config.type === "string" && config.type.trim() ? null : "hacard_no_type";
}
/** What a card is called in lists: its title or name, else its type. */
export function haCardName(c) {
  const own = [c?.title, c?.name].find((x) => typeof x === "string" && x.trim());
  return own || String(c?.type || "").replace(/^custom:/, "");
}
/** Every stored card: [{ key, name, sub }]. */
export const haCardList = (s) => Object.keys(s?.haCards || {}).map((id) => HACARD_PREFIX + id).filter((k) => haCardOf(s, k))
  .map((key) => { const c = haCardOf(s, key); return { key, name: haCardName(c), sub: c.type }; });
/** The cards with one added, changed or (with null) taken out. */
export function haCardsWith(cards, id, config) {
  const out = { ...(cards || {}) };
  if (config) out[id] = config; else delete out[id];
  return out;
}
/** Does this configuration, or a card inside it, come from HACS? Those need the dashboards' resources loaded first. */
export const needsResources = (config) => /"type":"custom:/.test(JSON.stringify(config || {}));

let resources = null;
/** Home Assistant loads the dashboards' resources only when a dashboard opens; the panel has to ask for them itself. */
function loadResources(hass) {
  resources ||= hass.callWS({ type: "lovelace/resources" }).then((list) => Promise.all((list || []).map((r) => {
    if (r.type === "module") return import(r.url).catch(() => {});
    const el = r.type === "css" ? Object.assign(document.createElement("link"), { rel: "stylesheet", href: r.url })
      : r.type === "js" ? Object.assign(document.createElement("script"), { src: r.url }) : null;
    return el && new Promise((ok) => { el.onload = el.onerror = ok; document.head.append(el); });
  }))).catch(() => { resources = null; });
  return resources;
}

/**
 * Home Assistant's card helpers. It sets them up with its dashboards, so on a screen that opened HausPanel first they are
 * missing: then its own panel loader fetches the dashboard code, without showing anything.
 */
async function cardHelpers() {
  if (!window.loadCardHelpers && customElements.get("partial-panel-resolver")) {
    try {
      const p = document.createElement("partial-panel-resolver");
      p.hass = { panels: { tmp: { url_path: "tmp", component_name: "lovelace" } }, config: {} };
      p._updateRoutes();
      await p.routerOptions.routes.tmp.load();
    } catch { /* the card says that it could not be loaded */ }
  }
  return (await window.loadCardHelpers?.()) || null;
}

async function build(ctx, config) {
  if (needsResources(config)) await loadResources(ctx.hass);
  const helpers = await cardHelpers();
  if (!helpers) return null;
  const el = helpers.createCardElement(config);
  el.hass = ctx.hass;
  return el;
}

/** The card as a tile. Its height follows the card: as many rows of the grid as it needs. */
export function haCardTile(ctx, key, { minus } = {}) {
  const config = haCardOf(ctx.settings.s, key);
  const body = h("div", { class: "hp-hacard-body" });
  const el = h("div", { class: "hp-hacard", dataset: { key } }, body);
  if (minus) el.append(minus);
  if (ctx.editing && ctx.hass.user?.is_admin) {
    const edit = h("button", { class: "hp-hacard-edit", "aria-label": t("edit"), title: t("edit") }, icon("mdi:pencil"));
    edit.addEventListener("pointerdown", (e) => e.stopPropagation());
    edit.addEventListener("click", (e) => { e.stopPropagation(); editHaCard(ctx, key); });
    el.append(edit);
  }
  let card = null;
  const fail = (msg) => body.replaceChildren(h("div", { class: "hp-hacard-err" }, icon("mdi:alert-circle-outline"), h("span", {}, msg)));
  const make = () => build(ctx, config).then((c) => {
    if (!c) return fail(t("hacard_failed"));
    card = c;
    // A card whose code arrives later asks to be built again.
    c.addEventListener("ll-rebuild", (e) => { e.stopPropagation(); make(); }, { once: true });
    body.replaceChildren(c);
  }).catch((e) => fail(e?.message || t("hacard_failed")));
  make();
  if (typeof ResizeObserver !== "undefined") {
    let rows = 0;
    const fit = () => {
      const grid = el.parentElement;
      if (!grid || !body.offsetHeight || getComputedStyle(grid).display !== "grid" || grid.classList.contains("hp-favgrid")) return;
      const cs = getComputedStyle(grid);
      const rowH = parseFloat(cs.gridAutoRows) || 0;
      const gap = parseFloat(cs.rowGap) || 0;
      if (!rowH) return;
      const n = rowsNeeded(body.offsetHeight, rowH, gap);
      if (n === rows) return;
      rows = n;
      el.style.gridRow = `span ${n}`;
      ctx._fit?.();
    };
    new ResizeObserver(fit).observe(body);
  }
  el.update = (hass) => { if (card) card.hass = hass; };
  return el;
}

/** How many grid rows a height needs, at most 12 (beyond that the card scrolls in itself). */
export const rowsNeeded = (height, rowH, gap) => Math.min(12, Math.max(1, Math.ceil((height + gap - 1) / (rowH + gap))));

/** Home Assistant's own YAML editor; it comes with the editor of a stack card. Null when it can't be had. */
async function yamlEditor() {
  const have = () => customElements.get("ha-yaml-editor");
  if (!have()) {
    const wait = (p) => Promise.race([p, new Promise((_, no) => setTimeout(no, 5000))]);
    try {
      const helpers = await cardHelpers();
      helpers?.createCardElement({ type: "vertical-stack", cards: [] });
      await wait(customElements.whenDefined("hui-vertical-stack-card"));
      await wait(customElements.get("hui-vertical-stack-card").getConfigElement());
      await wait(customElements.whenDefined("ha-yaml-editor"));
    } catch { /* the plain field below */ }
  }
  return have() ? document.createElement("ha-yaml-editor") : null;
}

const newId = () => Math.random().toString(36).slice(2, 9);

/** Adds a card (key null) or changes one; `after(key)` runs once it is stored. */
export async function editHaCard(ctx, key = null, after = null) {
  if (!ctx.hass.user?.is_admin) return ctx.toast?.(t("lock_admins_only"));
  const before = key ? haCardOf(ctx.settings.s, key) : null;
  const start = before || { type: "entities", entities: [Object.keys(ctx.hass.states).find((id) => id.startsWith("sun.")) || "sun.sun"] };
  let value = start;
  let bad = null;
  const sheet = openSheet(ctx, { title: t("hacard"), subtitle: before ? haCardName(before) : "", cls: "hacard-edit" });
  const box = h("div", { class: "hp-hacard-yaml" });
  const msg = h("div", { class: "hp-hacard-err", hidden: true });
  const say = (k) => { msg.hidden = !k; msg.textContent = k ? t(k) : ""; };
  const prev = h("div", { class: "hp-hacard-prev" });
  const show = async () => {
    const err = bad || haCardError(value);
    if (err) return say(err);
    say(null);
    try { const c = await build(ctx, value); prev.replaceChildren(...(c ? [c] : [])); } catch (e) { prev.replaceChildren(h("div", { class: "hp-hacard-err" }, e?.message || t("hacard_failed"))); }
  };
  let timer = null;
  const changed = (v, ok) => {
    value = v;
    bad = ok ? null : "hacard_bad";
    clearTimeout(timer);
    timer = setTimeout(show, 600);
  };
  const save = h("button", { class: "hp-btn primary" }, icon("mdi:check"), h("span", {}, t("save")));
  save.addEventListener("click", () => {
    const err = bad || haCardError(value);
    if (err) return say(err);
    const id = key ? idOf(key) : newId();
    ctx.settings.update((x) => { x.haCards = haCardsWith(x.haCards, id, JSON.parse(JSON.stringify(value))); });
    sheet.close();
    after?.(HACARD_PREFIX + id);
    ctx.rerender?.();
  });
  const del = before ? h("button", { class: "hp-btn ghost" }, icon("mdi:delete-outline"), h("span", {}, t("hacard_delete"))) : null;
  del?.addEventListener("click", () => {
    ctx.settings.update((x) => { x.haCards = haCardsWith(x.haCards, idOf(key), null); });
    sheet.close();
    ctx.rerender?.();
  });
  sheet.body.append(h("p", { class: "hp-muted small" }, t("hacard_hint")), box, msg, h("div", { class: "hp-label" }, t("hacard_preview")), prev,
    h("div", { class: "hp-sheet-actions hp-app-foot" }, del, save));
  const ed = await yamlEditor();
  if (ed) {
    ed.hass = ctx.hass;
    ed.defaultValue = start;
    ed.addEventListener("value-changed", (e) => { e.stopPropagation(); changed(e.detail.value, e.detail.isValid !== false); });
    box.append(ed);
    sheet.updaters.push((hs) => { ed.hass = hs; });
  } else {
    // Without Home Assistant's editor the same configuration as JSON, which is YAML too.
    const area = h("textarea", { class: "hp-input", rows: "10", spellcheck: "false", autocapitalize: "off" });
    area.value = JSON.stringify(start, null, 2);
    area.addEventListener("input", () => { try { changed(JSON.parse(area.value), true); } catch { changed(null, false); } });
    box.append(area, h("small", { class: "hp-muted" }, t("hacard_json")));
  }
  show();
  return sheet;
}
