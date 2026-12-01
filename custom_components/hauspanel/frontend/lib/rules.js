// Rules for everyone: an admin hides devices and switches features off for everybody who is not a Home Assistant
// admin. Admins always see and use everything. This keeps things out of reach on a family or kitchen tablet; it is
// not real protection, Home Assistant has no rights per entity, so the devices stay reachable through other
// dashboards and the app. Two sets come with the settings: `adminRules` for this dashboard (kept in the panel's shared
// settings) and `adminRulesAll` for all dashboards at once (kept in their own store). What counts is both together.
// The backend delivers both even to someone with their own copy, and only lets admins change them. Single people can
// have own rules for all dashboards (`adminRulesUsers`, A97): they get those as `adminRulesAll` in place of the default.
import { domainOf } from "./util.js";

/** The features an admin can switch off, in the order the settings show them. */
export const RULE_FEATURES = [
  ["cameras", "mdi:cctv"],
  ["baby", "mdi:baby-face-outline"],
  ["locks", "mdi:lock-outline"],
  ["alarm", "mdi:shield-home-outline"],
  ["remote", "mdi:remote"],
  ["leave", "mdi:home-export-outline"],
  ["energy", "mdi:lightning-bolt-outline"],
  ["personMap", "mdi:map-outline"],
  ["climate", "mdi:thermostat"],
];
const KEYS = new Set(RULE_FEATURES.map(([k]) => k));

/** One set of rules, tidied: { exclude: [entity_id], off: [feature] }. */
export function tidyRules(r) {
  r = r && typeof r === "object" ? r : {};
  const ids = (l) => (Array.isArray(l) ? [...new Set(l.filter((x) => typeof x === "string" && x.includes(".")))] : []);
  return { exclude: ids(r.exclude), off: (Array.isArray(r.off) ? [...new Set(r.off)] : []).filter((k) => KEYS.has(k)) };
}

/** The rules for this dashboard only, tidied. */
export const panelRules = (s) => tidyRules(s?.adminRules);

/** The rules for all dashboards at once, tidied. */
export const allRules = (s) => tidyRules(s?.adminRulesAll);

/**
 * The own rules of single people for all dashboards (only an admin's settings have them, to edit them): user id →
 * tidied set. Someone listed here gets their set instead of the default; anybody who is not an admin gets theirs as
 * `adminRulesAll`, so what counts below needs no change. A null value means no own rules.
 */
export function userRules(s) {
  const m = s?.adminRulesUsers;
  const out = {};
  if (m && typeof m === "object") for (const [id, r] of Object.entries(m)) if (r && typeof r === "object") out[id] = tidyRules(r);
  return out;
}

/** Whether this person has own rules (and so does not get the default). */
export const hasOwnRules = (s, userId) => !!userId && userId in userRules(s);

/** The map with own rules for `userId`: `rules` (a copy of the default, say), or none with null. */
export function withUserRules(s, userId, rules) {
  const m = userRules(s);
  if (rules) m[userId] = tidyRules(rules);
  else delete m[userId];
  return m;
}

/** The rules that count on this dashboard: both sets together (devices hidden in either, features off in either). */
export function adminRules(s) {
  const all = allRules(s);
  const here = panelRules(s);
  return { exclude: [...new Set([...all.exclude, ...here.exclude])], off: [...new Set([...all.off, ...here.off])] };
}

export const isAdminUser = (hass) => !!hass?.user?.is_admin;

/** Whether `feature` is off for this person: never for admins. No cameras means no baby monitor either. */
export function featureOff(s, isAdmin, feature) {
  if (isAdmin) return false;
  const off = adminRules(s).off;
  return off.includes(feature) || (feature === "baby" && off.includes("cameras"));
}

/** featureOff for a screen (the panel element or anything with settings and hass). */
export const ruleOff = (ctx, feature) => featureOff(ctx?.settings?.s, isAdminUser(ctx?.hass), feature);

/** Whether this person may see the entity on this dashboard: excluded devices and, with cameras off, every camera are not. */
export function mayView(s, isAdmin, id) {
  if (isAdmin) return true;
  const r = adminRules(s);
  if (r.exclude.includes(id)) return false;
  return !(r.off.includes("cameras") && domainOf(id) === "camera");
}

/** The entities out of sight for this person, from a list of ids (all of `hass.states`, say). */
export function hiddenFor(s, isAdmin, ids) {
  if (isAdmin) return new Set();
  return new Set(ids.filter((id) => !mayView(s, isAdmin, id)));
}

const GATES = ["garage", "gate"];

/**
 * The feature a service call belongs to when it is off for this person, else null: opening or unlocking locks,
 * gates and garage doors (locking and closing stay allowed), and arming or disarming the alarm.
 */
export function blockedCall(s, isAdmin, hass, domain, service, data = {}) {
  if (isAdmin) return null;
  const ids = [].concat(data?.entity_id ?? []);
  if (domain === "lock" && ["unlock", "open"].includes(service) && featureOff(s, false, "locks")) return "locks";
  if (domain === "cover" && featureOff(s, false, "locks") && !["close_cover", "stop_cover"].includes(service)
    && ids.some((id) => GATES.includes(hass?.states?.[id]?.attributes?.device_class))) return "locks";
  if (domain === "alarm_control_panel" && service.startsWith("alarm_") && featureOff(s, false, "alarm")) return "alarm";
  // Thermostats (#70): every climate call; the values stay visible.
  if (domain === "climate" && featureOff(s, false, "climate")) return "climate";
  return null;
}

/**
 * Whether Home Assistant's own dialog for an entity stays shut for this person: it would show what is out of sight,
 * or unlock, open or disarm what an admin switched off.
 */
export function moreInfoOff(s, isAdmin, hass, id) {
  if (isAdmin || !id) return false;
  if (!mayView(s, false, id)) return true;
  const d = domainOf(id);
  if (featureOff(s, false, "locks") && (d === "lock" || (d === "cover" && GATES.includes(hass?.states?.[id]?.attributes?.device_class)))) return true;
  if (d === "climate" && featureOff(s, false, "climate")) return true;
  return d === "alarm_control_panel" && featureOff(s, false, "alarm");
}

/**
 * The panel's view of Home Assistant for this person: without the devices out of sight (in states and the registry),
 * and with calls for switched-off features turned away (`onBlocked` says why). Admins get `hass` itself.
 * `cache` keeps the filtered registry while it doesn't change, so the model isn't rebuilt on every state change.
 */
export function ruledHass(hass, s, cache = {}, onBlocked = () => {}) {
  if (!hass || isAdminUser(hass)) return hass;
  const r = adminRules(s);
  if (!r.exclude.length && !r.off.length) return hass;
  const sig = JSON.stringify(r);
  const hide = (id) => !mayView(s, false, id);
  const view = Object.assign(Object.create(Object.getPrototypeOf(hass)), hass);
  if (cache.states !== hass.states || cache.sig !== sig) {
    const out = {};
    for (const id in hass.states) if (!hide(id)) out[id] = hass.states[id];
    cache.states = hass.states;
    cache.filteredStates = out;
  }
  if (cache.entities !== hass.entities || cache.sig !== sig) {
    const out = {};
    for (const id in hass.entities || {}) if (!hide(id)) out[id] = hass.entities[id];
    cache.entities = hass.entities;
    cache.filteredEntities = hass.entities ? out : hass.entities;
  }
  cache.sig = sig;
  view.states = cache.filteredStates;
  view.entities = cache.filteredEntities;
  const call = hass.callService;
  if (typeof call === "function") {
    view.callService = (domain, service, data, ...rest) => {
      const why = blockedCall(s, false, hass, domain, service, data);
      if (why) {
        onBlocked(why);
        return Promise.resolve();
      }
      return call.call(hass, domain, service, data, ...rest);
    };
  }
  return view;
}
