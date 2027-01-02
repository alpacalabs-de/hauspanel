// Doorbell: when it rings, the camera opens full screen with a button to open the gate or door.
import { ruleOff } from "./rules.js";
import { h, icon, domainOf } from "./util.js";
import { openCameraFull } from "./camera.js";
import { t } from "./i18n.js";

const OPENER_COVERS = new Set(["gate", "garage"]);

/** Doorbell event entities (device class doorbell). */
export function doorbells(hass) {
  const out = Object.keys(hass.states).filter((id) => id.startsWith("event.") && hass.states[id].attributes.device_class === "doorbell");
  // Reolink ships no event platform at all: on a doorbell its ring is the "visitor" binary sensor,
  // which carries no device class either (checked against homeassistant/components/reolink, where
  // the entity exists only where api.is_doorbell(ch) holds). So it is taken from the registry.
  for (const e of Object.values(hass.entities || {})) {
    if (e.platform !== "reolink" || e.translation_key !== "visitor" || e.disabled_by) continue;
    if (hass.states[e.entity_id] && !out.includes(e.entity_id)) out.push(e.entity_id);
  }
  return out;
}

/**
 * When this doorbell rang, as a timestamp, or null when this change was not a ring. An event entity
 * carries the time of the ring as its state. A binary sensor only goes on and off, so the ring is
 * the moment it went on — and going off again is no ring. Parsing "on" as a date gives NaN, which
 * used to pass the "is it recent" test and rang at the all-clear too (#94).
 */
export function rangAt(id, st, prev) {
  const state = st && st.state;
  if (prev === undefined || state === prev || state === "unavailable" || state === "unknown") return null;
  if (id.startsWith("binary_sensor.")) return state === "on" ? Date.parse(st.last_changed) || Date.now() : null;
  const t = Date.parse(state);
  return Number.isFinite(t) ? t : null;
}

const deviceOf = (hass, id) => hass.entities?.[id]?.device_id;
const areaOf = (hass, id) => {
  const reg = hass.entities?.[id];
  return reg?.area_id || hass.devices?.[reg?.device_id]?.area_id;
};

/** Cameras to choose from, and the one picked by default: the bell's own live camera. */
export function bellCameras(hass) {
  return Object.keys(hass.states).filter((id) => id.startsWith("camera."));
}
function autoCamera(hass, bell) {
  const dev = deviceOf(hass, bell);
  const own = bellCameras(hass).filter((id) => dev && deviceOf(hass, id) === dev);
  return own.find((id) => /live/i.test(id)) || own[0] || bellCameras(hass).find((id) => areaOf(hass, id) && areaOf(hass, id) === areaOf(hass, bell)) || null;
}

/** The bell's own door relays: buttons named "open"/"buzzer" (not "doorstation", not "reset favourites"). */
export function isBellRelay(hass, bell, id) {
  const dev = bell && deviceOf(hass, bell);
  return domainOf(id) === "button" && !!dev && deviceOf(hass, id) === dev && /relay|buzzer|summer|(^|[_\s])(open|öffn|oeffn|offn)/i.test(`${id.split(".")[1]} ${hass.states[id].attributes.friendly_name || ""}`.replace(/doorstation/gi, ""));
}

/**
 * What can open (#238), to choose from: gates, garage doors and locks, then buttons of any device and helper buttons,
 * then scripts. Buttons that configure or diagnose a device (restart, identify) are left out.
 */
export function openers(hass) {
  const rank = { cover: 0, lock: 0, button: 1, input_button: 1, script: 2 };
  const name = (id) => hass.states[id].attributes.friendly_name || id;
  return Object.keys(hass.states).filter((id) => {
    const d = domainOf(id);
    if (!(d in rank) || hass.entities?.[id]?.hidden) return false;
    if (d === "cover") return OPENER_COVERS.has(hass.states[id].attributes.device_class);
    return d === "lock" || !hass.entities?.[id]?.entity_category;
  }).sort((a, b) => rank[domainOf(a)] - rank[domainOf(b)] || name(a).localeCompare(name(b)));
}

/** Opens the door with whatever was picked, each in its own way. */
export function pressOpener(hass, id) {
  const call = { cover: ["cover", "open_cover"], lock: ["lock", "unlock"], button: ["button", "press"], input_button: ["input_button", "press"], script: ["script", "turn_on"] }[domainOf(id)];
  return call ? hass.callService(...call, { entity_id: id }) : undefined;
}
/** Default: the bell's own door buzzer (relay 1 first); without one, a gate in the bell's area. */
export function autoOpener(hass, bell) {
  const all = Object.keys(hass.states);
  const relays = all.filter((id) => isBellRelay(hass, bell, id)).sort();
  if (relays.length) return relays[0];
  const area = areaOf(hass, bell);
  return all.find((id) => domainOf(id) === "cover" && OPENER_COVERS.has(hass.states[id].attributes.device_class) && area && areaOf(hass, id) === area) || null;
}

export const bellConfig = (ctx) => ctx.settings.s.doorbell || {};
/** On by default on wall and security screens, off on the phone (it gets the app's own notification). */
export const bellEnabled = (ctx) => {
  const v = bellConfig(ctx).enabled;
  return v === undefined ? ctx._forceLayout !== "phone" : v;
};
export function bellCamera(ctx, bell) {
  const c = bellConfig(ctx).camera;
  return c && ctx.hass.states[c] ? c : autoCamera(ctx.hass, bell);
}
export function bellOpener(ctx, bell) {
  // Opening the door switched off by an admin: no buzzer button anywhere.
  if (ruleOff(ctx, "locks")) return null;
  const o = bellConfig(ctx).opener;
  if (o === "") return null;
  return o && ctx.hass.states[o] ? o : autoOpener(ctx.hass, bell);
}

/** Opens the doorbell view (also used by "Try it" in the settings). */
export function ringNow(ctx, bell) {
  const cam = bellCamera(ctx, bell);
  if (!cam) return null;
  const actions = [];
  const opener = bellOpener(ctx, bell);
  if (opener) {
    const dev = ctx.hass.devices?.[deviceOf(ctx.hass, opener)];
    const isBuzzer = !["cover", "lock"].includes(domainOf(opener));
    // The bell's own relay is the buzzer; a script or another button goes by its name in Home Assistant.
    const name = isBellRelay(ctx.hass, bell, opener) ? t("doorbell_buzzer") : isBuzzer ? ctx.hass.states[opener]?.attributes.friendly_name || opener : dev?.name_by_user || dev?.name || ctx.hass.states[opener]?.attributes.friendly_name || opener;
    const label = h("span", {}, name);
    const b = h("button", { class: "hp-camfull-act" }, icon(isBuzzer ? "mdi:door-open" : domainOf(opener) === "lock" ? "mdi:lock-open-variant-outline" : "mdi:gate-open"), label);
    let timer = null;
    // Opening is outward-facing: the first tap arms, the second opens.
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!b.classList.contains("armed")) {
        b.classList.add("armed");
        label.textContent = t("doorbell_open_confirm");
        clearTimeout(timer);
        timer = setTimeout(() => { b.classList.remove("armed"); label.textContent = name; }, 4000);
        return;
      }
      clearTimeout(timer);
      b.classList.remove("armed");
      b.classList.add("done");
      label.textContent = name;
      pressOpener(ctx.hass, opener);
      setTimeout(() => b.classList.remove("done"), 2500);
    });
    actions.push(b);
  }
  const area = ctx.hass.areas?.[areaOf(ctx.hass, bell)]?.name || "";
  return openCameraFull(ctx, cam, [cam], { title: t("doorbell_ringing"), subtitle: area, actions, limit: 2 * 60 * 1000, cls: "ring" });
}

/** Call on every state update: opens the view when a doorbell event fires while the panel is open. */
export function doorbellWatcher(ctx) {
  const seen = new Map();
  let open = null;
  return (hass) => {
    for (const id of doorbells(hass)) {
      const st = hass.states[id];
      const prev = seen.get(id);
      seen.set(id, st.state);
      const at = rangAt(id, st, prev);
      if (at == null) continue;
      if (!bellEnabled(ctx) || Math.abs(Date.now() - at) > 60000) continue;
      if (open && ctx.sheets.has(open)) continue;
      open = ringNow(ctx, id);
    }
  };
}
