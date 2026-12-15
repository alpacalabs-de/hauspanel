// Optional SpotifyPlus catalogue search. HA stores credentials; this module only uses entity IDs.
import { t } from "./i18n.js";

export const PAGE_SIZE = 10;
export const CATEGORIES = {
  album: { label: "albums", service: "search_albums", icon: "mdi:album" },
  track: { label: "songs", service: "search_tracks", icon: "mdi:music-note" },
  artist: { label: "artists", service: "search_artists", icon: "mdi:account-music" },
  playlist: { label: "playlists", service: "search_playlists", icon: "mdi:playlist-music" },
  show: { label: "sp_podcasts", service: "search_shows", icon: "mdi:podcast" },
};

export function spotifyPlayers(hass) {
  const sonos = sonosPlayers(hass).map(p => ({ ...p, kind: "sonos" }));
  const echoes = Object.entries(hass.entities || {})
    .filter(([id, e]) => id.startsWith("media_player.") && ["alexa_media", "alexa_devices"].includes(e.platform)
      && hass.states[id]?.attributes.device_class === "speaker")
    .map(([id]) => ({ id, kind: "echo", name: hass.states[id].attributes.friendly_name || id,
      available: !["unknown", "unavailable"].includes(hass.states[id].state) }));
  return [...sonos, ...echoes];
}

export function sonosPlayers(hass) {
  return Object.entries(hass.entities || {})
    .filter(([id, e]) => id.startsWith("media_player.") && e.platform === "sonos" && hass.states[id])
    .map(([id]) => ({ id, name: hass.states[id].attributes.friendly_name || id,
      available: !["unknown", "unavailable"].includes(hass.states[id].state) }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** Only explicitly mapped players use SpotifyPlus; Music Assistant remains the default. */
export function spotifyPlayerFor(ctx, id) {
  const mappings = ctx.settings?.s?.spotifyPlusPlayers || {};
  if (mappings[id]?.account) return id;
  if (ctx.hass.entities?.[id]?.platform !== "music_assistant") return null;
  const name = ctx.hass.states[id]?.attributes.friendly_name;
  const matches = sonosPlayers(ctx.hass).filter(p => p.name === name && mappings[p.id]?.account);
  return matches.length === 1 ? matches[0].id : null;
}

export function spotifyMapping(ctx, id) {
  const player = spotifyPlayerFor(ctx, id);
  return player ? ctx.settings.s.spotifyPlusPlayers[player] : null;
}

export function albumPage(response) {
  return mediaPage(response, "album");
}

export function mediaPage(response, kind) {
  if (![...Object.keys(CATEGORIES), "episode"].includes(kind)) throw new Error(t("sp_invalid_response"));
  const page = response?.result || response;
  if (!page || !Array.isArray(page.items)) throw new Error(t("sp_invalid_response"));
  const uriPattern = new RegExp(`^spotify:${kind}:[A-Za-z0-9]+$`);
  return { items: page.items.filter((x) => x && uriPattern.test(x.uri || "")),
    total: Number.isFinite(page.total) ? page.total : null, more: Boolean(page.next) };
}

export function playbackAction(item) {
  if (/^spotify:(album|playlist):[A-Za-z0-9]+$/.test(item.uri || ""))
    return { service: "player_media_play_context", data: { context_uri: item.uri } };
  if (/^spotify:(track|episode):[A-Za-z0-9]+$/.test(item.uri || ""))
    return { service: "player_media_play_tracks", data: { uris: item.uri } };
  throw new Error(t("sp_open_first"));
}

export function playbackTarget(hass, selected, response, mappings = {}) {
  const players = spotifyPlayers(hass);
  const chosen = players.find((p) => p.id === selected);
  if (!chosen?.available) throw new Error(t("sp_unavailable"));
  const coordinator = chosen.kind === "sonos" ? hass.states[selected]?.attributes.group_members?.[0] : null;
  const groupLead = players.find((p) => p.kind === "sonos" && p.id === coordinator);
  if (coordinator && !groupLead) throw new Error(t("sp_group_unavailable"));
  const lead = groupLead || chosen;
  if (!lead.available) throw new Error(t("sp_group_unavailable"));
  const items = response?.result?.Items || response?.Items;
  if (!Array.isArray(items)) throw new Error(t("sp_invalid_response"));
  if (mappings[lead.id]?.account && mappings[lead.id].account !== mappings[selected]?.account)
    throw new Error(t("sp_group_account"));
  const connectName = mappings[lead.id]?.device?.trim() || lead.name;
  const named = items.filter(d => d && d.Name === connectName);
  let matches;
  if (lead.kind === "sonos") {
    const members = hass.states[lead.id]?.attributes.group_members ?? hass.states[selected]?.attributes.group_members;
    const extra = Array.isArray(members) && members[0] === lead.id && members.includes(chosen.id)
      ? new Set(members).size - 1 : 0;
    const isSonos = d => d && (d.IsSonos || d.DeviceInfo?.IsBrandSonos);
    const grouped = extra > 0 ? items.filter(d => isSonos(d) && d.Name === `${connectName} + ${extra}`) : [];
    matches = grouped.length ? grouped : named.filter(isSonos);
  } else {
    // Echoes can have two different IDs: a Web API player and a local Zeroconf
    // advertisement. The API entry often has brand "unknown", but is already
    // registered to this account. Choosing the local entry forces addUser again.
    const echoes = named.filter(d => !d.IsSonos && !d.DeviceInfo?.IsBrandSonos && !d.IsChromeCast
      && /^(amazon|unknown)?$/i.test(d.DeviceInfo?.BrandDisplayName || ""));
    const registered = echoes.filter(d => d.IsInDeviceList === true);
    // Never hide ambiguous API entries by falling back to the local device.
    matches = registered.length ? registered
      : echoes.filter(d => /^amazon$/i.test(d.DeviceInfo?.BrandDisplayName || ""));
  }
  if (matches.length !== 1) throw new Error(t("sp_no_device", { name: lead.name }));
  const deviceId = matches[0].Id || matches[0].DeviceInfo?.DeviceId;
  if (!deviceId) throw new Error(t("sp_no_id"));
  return { deviceId, chosenName: chosen.name, leadName: lead.name };
}

export async function spotifyRequest(hass, source, service, data, timeoutMs = 20000) {
  let timer;
  try {
    const reply = await Promise.race([
      hass.connection.sendMessagePromise({ type: "call_service", domain: "spotifyplus", service,
        service_data: { ...data, entity_id: source }, return_response: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(
        t("sp_timeout"))), timeoutMs); }),
    ]);
    return reply?.response || reply;
  } finally { clearTimeout(timer); }
}

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function ic(name) { const el = node("ha-icon", "hp-ic"); el.setAttribute("icon", name); return el; }
function imageUrl(album) {
  const value = album.image_url || album.images?.[0]?.url;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : null; }
  catch { return null; }
}

export function spotifySearch(ctx, entityId) {
  const lead = spotifyPlayerFor(ctx, entityId);
  if (!lead) return null;
  const mapping = spotifyMapping(ctx, entityId), source = mapping.account;
  const box = node("section", "hp-pl-block hp-spplus");
  const heading = node("div", "hp-label"); heading.append(ic("mdi:spotify"), document.createTextNode(t("sp_title")));
  const categories = node("div", "hp-spplus-categories"); categories.setAttribute("role", "group");
  categories.setAttribute("aria-label", t("sp_categories"));
  const categoryButtons = [];
  const back = node("button", "hp-chip hp-spplus-back", t("back"));
  back.type = "button"; back.hidden = true;
  const form = node("form", "hp-spplus-controls");
  const input = node("input", "hp-input"); input.type = "search"; input.placeholder = t("sp_prompt");
  input.setAttribute("aria-label", t("sp_title")); input.autocomplete = "off";
  const search = node("button", "hp-chip", t("search")); search.type = "submit";
  form.append(input, search);
  const status = node("div", "hp-muted hp-spplus-status", t("sp_prompt"));
  status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
  const results = node("div", "hp-spplus-results");
  const more = node("button", "hp-chip hp-spplus-more", t("sp_more")); more.type = "button"; more.hidden = true;
  const note = node("div", "hp-muted small", t("sp_note") +
    (ctx.hass.entities?.[lead]?.platform === "sonos" ? t("sp_group_note") : ""));
  box.append(heading, categories, form, back, status, results, more, note);
  let hass = ctx.hass, selected = lead, query = "", offset = 0;
  let category = "album", detail = null;
  let seq = 0, busy = false, playing = false, buttons = [], seen = new Set();
  const say = (text) => { status.textContent = text; };
  const updateDisabled = () => {
    search.disabled = busy || playing || !sourceReady(); more.disabled = busy || playing || !sourceReady();
    for (const b of buttons) b.disabled = busy || playing;
    back.disabled = busy || playing;
    for (const b of categoryButtons) b.disabled = playing;
  };
  const sourceReady = () => hass.entities?.[source]?.platform === "spotifyplus" && !!hass.states[source]
    && !["unavailable", "unknown"].includes(hass.states[source].state);
  const update = (hs) => { hass = hs; updateDisabled(); };
  const clearResults = () => {
    seq++; results.replaceChildren(); buttons = []; seen = new Set(); more.hidden = true;
    detail = null; back.hidden = true;
    say(t("sp_ready"));
  };
  input.addEventListener("input", clearResults);
  for (const [kind, config] of Object.entries(CATEGORIES)) {
    const b = node("button", "hp-chip small", t(config.label)); b.type = "button";
    b.setAttribute("aria-pressed", String(kind === category));
    b.addEventListener("click", () => {
      if (playing) return;
      category = kind; clearResults(); input.placeholder = t("sp_prompt");
      categoryButtons.forEach((button, i) => button.setAttribute("aria-pressed", String(Object.keys(CATEGORIES)[i] === kind)));
    });
    categoryButtons.push(b); categories.append(b);
  }
  const play = async (item) => {
    if (playing || busy || !sourceReady()) return;
    if (!selected) { say(t("sp_unavailable")); return; }
    playing = true; updateDisabled();
    try {
      say(t("loading"));
      const devices = await spotifyRequest(hass, source, "get_spotify_connect_devices", { refresh: true });
      if (!box.isConnected) return;
      const dest = playbackTarget(hass, selected, devices, ctx.settings.s.spotifyPlusPlayers);
      // Always supply a verified explicit device. Never fall back to the default speaker.
      const action = playbackAction(item);
      await hass.callService("spotifyplus", action.service, {
        entity_id: source, ...action.data, device_id: dest.deviceId,
      });
      say(t("sp_playing", { name: dest.chosenName }));
    } catch (error) { say(t("sp_play_failed")); }
    finally { playing = false; updateDisabled(); }
  };
  const load = async (append) => {
    if (busy || playing || !sourceReady()) return;
    const value = input.value.trim();
    if (!detail && value.length < 2) { say(t("sp_min")); return; }
    if (!append) { query = value; offset = 0; results.replaceChildren(); buttons = []; seen = new Set(); }
    const view = detail;
    const kind = view ? (view.kind === "artist" ? "album" : "episode") : category;
    const service = view ? (view.kind === "artist" ? "get_artist_albums" : "get_show_episodes") : CATEGORIES[category].service;
    const data = view ? { [view.kind === "artist" ? "artist_id" : "show_id"]: view.uri.split(":")[2] } : { criteria: query };
    const requestSeq = ++seq; busy = true; updateDisabled(); say(t("loading"));
    try {
      const page = mediaPage(await spotifyRequest(hass, source, service, { ...data, limit: PAGE_SIZE, offset }), kind);
      if (requestSeq !== seq || !box.isConnected) return;
      for (const album of page.items) {
        if (seen.has(album.uri)) continue;
        seen.add(album.uri);
        const row = node("button", "hp-pl"); row.type = "button";
        const url = imageUrl(album);
        if (url) { const img = node("img", "hp-spplus-cover"); img.src = url; img.alt = ""; img.loading = "lazy"; row.append(img); }
        else row.append(ic(CATEGORIES[kind]?.icon || "mdi:podcast"));
        const text = node("span", "hp-pl-text");
        const subtitle = (album.artists || []).map((a) => a.name).filter(Boolean).join(" · ") || album.publisher || album.owner?.display_name || album.release_date || "";
        text.append(node("span", "hp-pl-name", album.name || t("sp_item")), node("span", "hp-pl-sub", subtitle));
        const navigable = ["artist", "show"].includes(kind);
        row.append(text); row.setAttribute("aria-label", t(navigable ? "sp_open" : "sp_play", { name: album.name || t("sp_item") }));
        row.addEventListener("click", () => {
          if (busy || playing) return;
          if (!navigable) return play(album);
          detail = {kind, uri: album.uri, name: album.name}; back.hidden = false;
          return load(false);
        }); results.append(row); buttons.push(row);
      }
      offset += PAGE_SIZE;
      more.hidden = !page.more;
      say(seen.size ? `${view ? view.name + " · " : ""}${t("sp_results", { n: seen.size })}` : t("sp_empty"));
    } catch (error) {
      if (requestSeq === seq) { more.hidden = true; say(t("sp_failed")); }
    } finally {
      busy = false; updateDisabled();
      if (requestSeq !== seq && box.isConnected) say(t("sp_ready"));
    }
  };
  form.addEventListener("submit", (event) => { event.preventDefault(); if (!busy && !playing) { detail = null; back.hidden = true; load(false); } });
  back.addEventListener("click", () => { if (!busy && !playing) { detail = null; back.hidden = true; return load(false); } });
  more.addEventListener("click", () => load(true));
  box.update = update;
  update(hass);
  if (!sourceReady()) say(t("sp_account_missing"));
  return box;
}
