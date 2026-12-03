// Small DOM and Home Assistant helpers shared by every part of the panel.

/** Build an element: h("div", {class: "x", onclick: fn}, child, "text"). */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== "string") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const c of children) {
    if (c === undefined || c === null || c === false) continue;
    if (Array.isArray(c)) appendChildren(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const icon = (name, cls) => h("ha-icon", { icon: name, class: cls ? `hp-ic ${cls}` : "hp-ic" });

export const domainOf = (entityId) => entityId.split(".")[0];

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

/**
 * Work something out once per update instead of once per asker. Many parts ask the same house-wide
 * questions while one screen is drawn ("which devices are cars?", "which machines run?"), and in a
 * home with thousands of entities every answer walks the whole registry. The panel keeps a small box
 * for it (ctx._memo) that empties itself as soon as Home Assistant sends new states, so an answer is
 * never older than the screen. Without such a box (in tests, where functions are called on their own)
 * nothing is kept and `build` simply runs.
 */
export function memo(ctx, key, build) {
  const box = ctx?._memo;
  const states = ctx?.hass?.states;
  if (!box || !states) return build();
  if (box.states !== states) {
    box.states = states;
    box.map.clear();
  }
  if (!box.map.has(key)) box.map.set(key, build());
  return box.map.get(key);
}

/** A fresh memo box for the panel; `memo` fills and empties it. */
export const memoBox = () => ({ states: null, map: new Map() });

/**
 * The entities of every device, in one walk through the registry: Map(device_id → registry entries).
 * Asking per device walks the whole registry again each time, and with thousands of entities that is
 * what made rooms, machine tiles, sockets and the security row slow (#47).
 */
export function devIndex(hass) {
  const out = new Map();
  for (const e of Object.values(hass.entities || {})) {
    if (!e.device_id) continue;
    const list = out.get(e.device_id);
    if (list) list.push(e);
    else out.set(e.device_id, [e]);
  }
  return out;
}
const NO_ENTITIES = [];
/** The registry entries of one device, from an index when there is one. */
export const devEntities = (hass, dev, idx) => (!dev ? NO_ENTITIES
  : idx ? idx.get(dev) || NO_ENTITIES
    : Object.values(hass.entities || {}).filter((e) => e.device_id === dev));

/** The device index of this update, worked out once for every part that asks (see devIndex). */
export const devIdx = (ctx) => memo(ctx, "devIndex", () => devIndex(ctx.hass));

/**
 * A scratch pad for one update that answers like "which gate does this door sensor belong to?" fill in
 * as they go (see linkedCover). Without a panel to hang it on, every asker gets a fresh one and
 * nothing is kept, which is how the parts behave when they are called on their own.
 */
export const linkCache = (ctx) => memo(ctx, "links", () => ({}));

/** Wrap a function so it runs at most once, however often it is called (closing a popup, for example). */
export function once(fn) {
  let done = false;
  return (...a) => {
    if (done) return undefined;
    done = true;
    return fn(...a);
  };
}

export const uid = () => Math.random().toString(36).slice(2, 9);

export const UNAVAILABLE = new Set(["unavailable", "unknown"]);

/** Stateless entities (scenes, buttons) report "unknown" until first used; that is not an error. */
const STATELESS = new Set(["scene", "button", "input_button", "event"]);
export function isUnavailable(st) {
  if (!st) return true;
  if (st.state === "unavailable") return true;
  return st.state === "unknown" && !STATELESS.has(st.entity_id.split(".")[0]);
}

/** Fire an event the Home Assistant shell listens to (more-info, sidebar, …). */
export function fireHass(node, type, detail) {
  node.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
}

export function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Hue/saturation (0-360/0-100) to a CSS colour. */
export const hsCss = (hs, l = 60) => `hsl(${hs[0]}, ${Math.max(hs[1], 30)}%, ${l}%)`;

/** Approximate colour of a colour temperature for the slider and glow. */
export function kelvinCss(k) {
  const t = clamp((k - 2000) / 4500, 0, 1);
  const r = Math.round(255 - t * 40);
  const g = Math.round(180 + t * 50);
  const b = Math.round(90 + t * 165);
  return `rgb(${r},${g},${b})`;
}

/** Light colour for the active tile glow. */
export function lightColor(st) {
  const a = st.attributes;
  if (a.rgb_color) return `rgb(${a.rgb_color.join(",")})`;
  if (a.hs_color) return hsCss(a.hs_color);
  if (a.color_temp_kelvin) return kelvinCss(a.color_temp_kelvin);
  return null;
}

export function supports(st, bit) {
  return ((st?.attributes?.supported_features ?? 0) & bit) !== 0;
}

/** Display name of an entity, trimmed of its device and area name when that helps. */
export function entityName(hass, entityId, areaName) {
  const st = hass.states[entityId];
  const reg = hass.entities[entityId];
  let name = reg?.name || st?.attributes?.friendly_name || entityId;
  const dev = reg?.device_id ? hass.devices[reg.device_id] : undefined;
  const devName = dev?.name_by_user || dev?.name;
  if (!reg?.name && devName && name !== devName && name.startsWith(devName + " ")) {
    name = name.slice(devName.length + 1);
    name = name.charAt(0).toUpperCase() + name.slice(1);
  }
  if (areaName && name.toLowerCase().startsWith(areaName.toLowerCase() + " ")) {
    const rest = name.slice(areaName.length + 1);
    if (rest.length > 2) name = rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return name;
}

export function formatNumber(hass, v, digits) {
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString(hass.locale?.language || hass.language, {
    maximumFractionDigits: digits ?? (Math.abs(n) < 10 ? 1 : 0),
  });
}

/** Clock time following the user's HA profile (time format: language, system, 12 or 24 hours). */
export function formatTime(hass, d) {
  const lang = hass.locale?.language || hass.language;
  const tf = hass.locale?.time_format;
  const opts = { hour: "2-digit", minute: "2-digit" };
  if (tf === "24") opts.hourCycle = "h23";
  else if (tf === "12") opts.hour12 = true;
  else if (tf === "system") {
    const sys = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();
    opts.hour12 = sys.hour12 ?? /h1[12]/.test(sys.hourCycle || "");
  }
  return d.toLocaleTimeString(lang, opts);
}

export function formatDate(hass, d, opts) {
  return d.toLocaleDateString(hass.locale?.language || hass.language, opts);
}

/** Pointer gesture: short tap or hold (500 ms), without firing both. */
export function bindTapHold(el, { tap, hold, canStart }) {
  let timer = null;
  let held = false;
  let start = null;
  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (canStart && !canStart(e))) return;
    held = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = setTimeout(() => {
      held = true;
      timer = null;
      if (navigator.vibrate) navigator.vibrate(15);
      hold?.(e);
    }, 500);
  });
  el.addEventListener("pointermove", (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      cancel();
      start = null;
    }
  });
  el.addEventListener("pointerup", (e) => {
    const wasTimer = timer !== null;
    cancel();
    if (start && wasTimer && !held) tap?.(e);
    start = null;
  });
  el.addEventListener("pointercancel", () => {
    cancel();
    start = null;
  });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

/** Horizontal or vertical slider driven by pointer events; calls onChange on release. */
export function slider({ value, min = 0, max = 100, step = 1, vertical = false, cls = "", fill, onInput, onChange, label }) {
  const track = h("div", { class: `hp-slider ${vertical ? "vertical" : ""} ${cls}`, role: "slider", "aria-label": label || "" });
  const bar = h("div", { class: "hp-slider-fill" });
  if (fill) bar.style.background = fill;
  const knob = h("div", { class: "hp-slider-knob" });
  track.append(bar, knob);
  let cur = value;
  const set = (v) => {
    cur = clamp(Math.round(v / step) * step, min, max);
    const pct = max === min ? 0 : ((cur - min) / (max - min)) * 100;
    if (vertical) {
      bar.style.height = `${pct}%`;
      knob.style.bottom = `calc(${pct}% - 2px)`;
    } else {
      bar.style.width = `${pct}%`;
      knob.style.left = `calc(${pct}% - 2px)`;
    }
    track.setAttribute("aria-valuenow", cur);
  };
  set(value ?? min);
  let dragging = false;
  const fromEvent = (e) => {
    const r = track.getBoundingClientRect();
    const f = vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    return min + clamp(f, 0, 1) * (max - min);
  };
  track.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    dragging = true;
    track.setPointerCapture(e.pointerId);
    set(fromEvent(e));
    onInput?.(cur);
  });
  track.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    set(fromEvent(e));
    onInput?.(cur);
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    set(fromEvent(e));
    onChange?.(cur);
  };
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", () => (dragging = false));
  track.addEventListener("click", (e) => e.stopPropagation());
  track.update = (v) => {
    if (!dragging && v !== undefined && v !== null) set(v);
  };
  track.isDragging = () => dragging;
  return track;
}

/**
 * Is someone typing inside the panel right now? An on-screen keyboard sliding in or out resizes the
 * window, and a redraw at that moment replaces the very field being typed in, so the focus and the
 * keyboard go with it (#85). Checkboxes, radios and buttons are inputs too, but they take no
 * keyboard, so they are not typing.
 */
export function typingIn(root) {
  const el = root && root.activeElement;
  if (!el) return false;
  const tag = String(el.tagName || "").toLowerCase();
  if (tag === "textarea") return true;
  if (tag === "input") return !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(el.type || "text");
  return el.isContentEditable === true;
}

/** On/off switch. */
export function toggleSwitch(on, onToggle) {
  const sw = h("button", { class: `hp-switch ${on ? "on" : ""}`, role: "switch", "aria-checked": String(!!on) }, h("span"));
  sw.addEventListener("click", (e) => {
    e.stopPropagation();
    onToggle();
  });
  sw.addEventListener("pointerdown", (e) => e.stopPropagation());
  sw.update = (v) => {
    sw.classList.toggle("on", !!v);
    sw.setAttribute("aria-checked", String(!!v));
  };
  return sw;
}

/**
 * The same place under a new address: turns "/iphonepanel/rooms?x=1" into "/mobilepanel/rooms?x=1".
 * Keeps the rest of the path, the query and the hash, so a link or a bookmark into the panel still
 * lands where it meant to. Anything not under the old address gives null (#113).
 */
export function movedPath(url, from, to) {
  const u = String(url || "");
  const head = `/${from}`;
  if (!u.startsWith(head)) return null;
  const rest = u.slice(head.length);
  if (rest && !"/?#".includes(rest[0])) return null;
  return `/${to}${rest}`;
}
