// Photos in the screensaver: a folder or album from Home Assistant's media sources (Immich, Synology Photos,
// a network share, /media). Settings per screen: saverPhotos (media_content_id), saverPhotosName (its title),
// saverPhotoEvery (seconds), saverPhotoOrder ("random" or "newest").
import { h, icon } from "./util.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";

/** How long each photo stays, in seconds (Settings → This screen → Screensaver). */
export const PHOTO_EVERY = [30, 60, 300];
export const PHOTO_ORDERS = ["random", "newest"];
/** The list of photos is read again after this long, so new ones show up. */
export const PHOTO_REFRESH_MS = 60 * 60 * 1000;
/** The next photo is fetched this many seconds before it is due. */
export const PHOTO_PREPARE_SEC = 5;

const HEIC = /hei[cf]/i;
/**
 * Media sources that hand out their own rendered picture when a photo is resolved, so a HEIC original
 * still arrives as something the browser can draw (Immich serves its JPEG preview).
 */
const RENDERS = ["media-source://immich/"];

/** A photo the browser can show: an image, not a folder, and not HEIC/HEIF (most browsers can't draw those) unless its source renders it. */
export function isPhoto(item) {
  if (!item || item.can_expand) return false;
  const type = String(item.media_content_type || "");
  const image = type.startsWith("image/") || item.media_class === "image";
  if (!image) return false;
  if (RENDERS.some((p) => String(item.media_content_id || "").startsWith(p))) return true;
  return !HEIC.test(type) && !/\.hei[cf]$/i.test(item.title || "") && !/\.hei[cf]($|[/?|])/i.test(item.media_content_id || "");
}

/** The photos of one browsed folder, as { id, title }. */
export const photoList = (children) => (children || []).filter(isPhoto).map((c) => ({ id: c.media_content_id, title: c.title || "" }));

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * The order to show them in. "newest": by name, last first (camera and phone file names start with the date
 * or count up, and the media sources don't give a date). "random": shuffled, every photo once per round.
 */
export function photoOrder(list, order, rand = Math.random) {
  const out = [...(list || [])];
  if (order === "newest") return out.sort((a, b) => byName.compare(b.title, a.title) || byName.compare(b.id, a.id));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Position of the photo after `i`; null without photos. Starts over at the end. */
export const nextPhoto = (len, i) => (len ? (i == null || i < 0 ? 0 : (i + 1) % len) : null);

/** Seconds per photo from the device setting, with 60 s as fallback. */
export const photoEvery = (dev) => (PHOTO_EVERY.includes(Number(dev?.saverPhotoEvery)) ? Number(dev.saverPhotoEvery) : 60);

/** How many photos after the current one are looked at for a partner. */
export const PAIR_LOOKAHEAD = 4;

/**
 * Photo pairs: a photo that stands across the screen (portrait on a landscape screen, landscape on a
 * portrait one) gets a partner of the same shape from the next few, and the two share the screen.
 * `ratios` are width/height of the photo and the ones after it; gives the position of the partner
 * in `ratios` (1 or more), or -1 when the photo fills the screen alone or none fits.
 */
export function pairPartner(ratios, screenLandscape, on = true) {
  if (!on || !ratios?.length) return -1;
  const portrait = (r) => r > 0 && r < 0.95;
  const landscape = (r) => r > 1.05;
  const across = screenLandscape ? portrait : landscape;
  if (!across(ratios[0])) return -1;
  for (let i = 1; i < ratios.length && i <= PAIR_LOOKAHEAD; i++) if (across(ratios[i])) return i;
  return -1;
}

/** Whether photo pairs are on for this screen (device setting saverPhotoPairs, on unless switched off). */
export const photoPairsOn = (dev) => dev?.saverPhotoPairs !== false;

/** Folders open in the browser sheet, photos are counted. */
export const isFolder = (item) => !!item?.can_expand;

/**
 * The photo layer of the screensaver. `start()` shows the first photo, `tick()` every second
 * switches to the next one when it is due. Each photo's address is fetched just before it is shown,
 * because the signed address from resolve_media runs out.
 */
export function photoFrame(ctx) {
  const layers = [0, 1].map(() => {
    const back = h("img", { class: "hp-photo-back", alt: "", draggable: "false" });
    const front = h("img", { class: "hp-photo-front", alt: "", draggable: "false" });
    const a = h("img", { alt: "", draggable: "false" });
    const b = h("img", { alt: "", draggable: "false" });
    return { el: h("div", { class: "hp-photo" }, back, front, h("div", { class: "hp-photo-pair" }, a, b)), back, front, a, b };
  });
  const el = h("div", { class: "hp-photos" }, ...layers.map((l) => l.el));
  let cur = 0; // layer shown
  let list = [];
  let folder = null;
  let loadedAt = 0;
  let idx = -1;
  let sec = 0;
  let next = null; // { idx, url } ready to show
  let busy = false;
  let stopped = true;

  const dev = () => ctx.settings.device;

  const load = async () => {
    const id = dev().saverPhotos;
    if (!id) return (list = []);
    const r = await ctx.hass.callWS({ type: "media_source/browse_media", media_content_id: id });
    list = photoOrder(photoList(r?.children), dev().saverPhotoOrder);
    folder = id + "|" + (dev().saverPhotoOrder || "");
    loadedAt = Date.now();
    idx = -1;
    return list;
  };

  // The signed address of one photo, loaded and decoded, with its shape.
  const fetchPhoto = async (i) => {
    const r = await ctx.hass.callWS({ type: "media_source/resolve_media", media_content_id: list[i].id });
    const url = ctx.hass.hassUrl ? ctx.hass.hassUrl(r.url) : r.url;
    const img = new Image();
    img.src = url;
    await img.decode();
    return { url, ratio: img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0 };
  };

  // A photo across the screen looks for a partner of the same shape among the next few (pairPartner).
  // The partner is moved up to come right after it, so nothing is skipped.
  const findPartner = async (i, first) => {
    const landscape = (el.clientWidth || window.innerWidth) >= (el.clientHeight || window.innerHeight);
    if (!photoPairsOn(dev()) || list.length < 2 || pairPartner([first.ratio, first.ratio], landscape) < 0) return;
    const got = [first];
    for (let k = 1; k <= Math.min(PAIR_LOOKAHEAD, list.length - 1); k++) {
      const j = (i + k) % list.length;
      if (j === i) break;
      try { got.push({ ...(await fetchPhoto(j)), j }); } catch { got.push({ ratio: 0, j }); }
      const p = pairPartner(got.map((g) => g.ratio), landscape);
      if (p > 0) {
        const j2 = got[p].j;
        const after = (i + 1) % list.length;
        if (j2 !== after) [list[after], list[j2]] = [list[j2], list[after]];
        next = { idx: after, url: first.url, pair: got[p].url, column: !landscape };
        return;
      }
    }
  };

  // Fetches the address of the photo after the current one and lets the browser load it. Skips photos that fail.
  const prepare = async () => {
    if (busy || next) return;
    busy = true;
    try {
      if (folder !== dev().saverPhotos + "|" + (dev().saverPhotoOrder || "") || Date.now() - loadedAt > PHOTO_REFRESH_MS) await load();
      for (let tries = 0; tries < Math.min(list.length, 5); tries++) {
        const i = nextPhoto(list.length, idx);
        if (i == null) break;
        try {
          const first = await fetchPhoto(i);
          next = { idx: i, url: first.url };
          await findPartner(i, first);
          return;
        } catch {
          idx = i; // this one doesn't load: try the one after
        }
      }
    } catch {
      /* folder gone or media source not reachable: stay on the plain screensaver */
    } finally {
      busy = false;
    }
  };

  const show = () => {
    if (!next || stopped) return false;
    const layer = layers[1 - cur];
    layer.back.src = next.url;
    layer.front.src = next.url;
    // Two photos side by side (landscape screen) or one above the other (portrait screen).
    layer.el.classList.toggle("pair", !!next.pair);
    layer.el.classList.toggle("column", !!next.column);
    if (next.pair) { layer.a.src = next.url; layer.b.src = next.pair; }
    else { layer.a.removeAttribute("src"); layer.b.removeAttribute("src"); }
    layer.el.classList.add("on");
    layers[cur].el.classList.remove("on");
    cur = 1 - cur;
    idx = next.idx;
    next = null;
    sec = 0;
    el.classList.add("has");
    return true;
  };

  return {
    el,
    get shown() { return el.classList.contains("has"); },
    async start() {
      stopped = false;
      sec = 0;
      await prepare();
      show();
    },
    stop() {
      stopped = true;
      next = null;
      el.classList.remove("has");
      for (const l of layers) {
        l.el.classList.remove("on");
        l.back.removeAttribute("src");
        l.front.removeAttribute("src");
        l.a.removeAttribute("src");
        l.b.removeAttribute("src");
      }
    },
    tick() {
      if (stopped) return;
      sec++;
      const every = photoEvery(dev());
      if (sec >= every - PHOTO_PREPARE_SEC) prepare();
      if (sec >= every) show();
    },
  };
}

/**
 * A small media browser: open folders of the media sources and take one with "Use this folder".
 * done({ id, title }) gets the chosen folder.
 */
export function openPhotoPicker(ctx, done) {
  const list = h("div", { class: "hp-add-list hp-photo-pick" });
  const sheet = openSheet(ctx, { title: t("photos_pick"), cls: "tall" });
  sheet.body.append(list);
  const path = [];

  const go = async (id) => {
    list.replaceChildren(h("div", { class: "hp-muted small center" }, t("loading")));
    let r;
    try {
      r = await ctx.hass.callWS({ type: "media_source/browse_media", ...(id ? { media_content_id: id } : {}) });
    } catch {
      list.replaceChildren(h("div", { class: "hp-empty" }, t("photos_unreachable")));
      return;
    }
    const kids = r?.children || [];
    const folders = kids.filter(isFolder);
    const photos = photoList(kids);
    const rows = [];
    if (path.length) {
      const up = h("button", { class: "hp-add-folder" }, icon("mdi:arrow-left"), h("span", {}, t("back")));
      up.addEventListener("click", () => { path.pop(); go(path[path.length - 1]?.id); });
      rows.push(up);
      rows.push(h("div", { class: "hp-add-group" }, path.map((p) => p.title).join(" › ")));
    }
    if (id) {
      const take = h("button", { class: "hp-add-row hp-photo-take", disabled: !photos.length },
        h("div", { class: "hp-tile-icon" }, icon("mdi:image-multiple")),
        h("div", { class: "hp-add-text" }, h("div", {}, t("photos_take")), h("small", {}, t("photos_count", { n: photos.length }))),
        icon("mdi:check"));
      take.addEventListener("click", () => { done({ id, title: r.title || path[path.length - 1]?.title || "" }); sheet.close(); });
      rows.push(take);
    }
    for (const f of folders) {
      const b = h("button", { class: "hp-add-folder" }, icon(f.media_class === "app" ? "mdi:folder-multiple-image" : "mdi:folder-outline"),
        h("span", {}, f.title || ""), icon("mdi:chevron-right"));
      b.addEventListener("click", () => { path.push({ id: f.media_content_id, title: f.title || "" }); go(f.media_content_id); });
      rows.push(b);
    }
    if (!folders.length && !photos.length) rows.push(h("div", { class: "hp-empty" }, t("nothing_found")));
    list.replaceChildren(...rows);
  };
  go(null);
  return sheet;
}
