// A card for one to-do list on Home, the favourites or an own page (#85): the open items live, a tap ticks
// one off, the plus adds one. Its key is "todo:<entity_id>". Done items can stay, struck through, until they
// are cleared in Home Assistant (house setting todoDone: [entity_id]).
import { h, icon } from "./util.js";
import { t } from "./i18n.js";

export const TODO_PREFIX = "todo:";
export const isTodoKey = (k) => typeof k === "string" && k.startsWith(TODO_PREFIX) && k.slice(TODO_PREFIX.length).startsWith("todo.");
export const todoOfKey = (k) => (isTodoKey(k) ? k.slice(TODO_PREFIX.length) : null);

// TodoListEntityFeature: CREATE_TODO_ITEM 1, UPDATE_TODO_ITEM 4.
export const canAdd = (st) => !!((st?.attributes?.supported_features || 0) & 1);
export const canTick = (st) => !!((st?.attributes?.supported_features || 0) & 4);

/** What the card lists: open items first in their order, then (if wanted) the done ones. */
export function todoShown(items, showDone) {
  const list = items || [];
  const open = list.filter((i) => i.status !== "completed");
  return showDone ? [...open, ...list.filter((i) => i.status === "completed")] : open;
}

/** One subscription per list, shared by every card that shows it. */
function feed(ctx, entityId) {
  const subs = (ctx._todoFeeds ||= new Map());
  let f = subs.get(entityId);
  if (f) return f;
  f = { items: null, listeners: new Set() };
  subs.set(entityId, f);
  const conn = ctx.hass?.connection;
  if (conn?.subscribeMessage) {
    conn.subscribeMessage((msg) => {
      f.items = msg?.items || [];
      for (const fn of [...f.listeners]) fn();
    }, { type: "todo/item/subscribe", entity_id: entityId }).then((unsub) => { f.unsub = unsub; }).catch(() => { subs.delete(entityId); });
  }
  return f;
}

export function todoCard(ctx, key, { container, minus } = {}) {
  const id = todoOfKey(key);
  const el = h("div", { class: "hp-card hp-sumcard hp-todocard", dataset: { key } });
  const list = h("div", { class: "hp-todo-list" });
  const name = h("span", {});
  const add = h("button", { class: "hp-round small hp-todo-add", "aria-label": t("new_reminder") }, icon("mdi:plus"));
  const input = h("input", { class: "hp-input hp-todo-input", placeholder: t("new_reminder"), hidden: true });
  el.append(h("div", { class: "hp-label hp-todo-head" }, icon("mdi:format-list-checks"), name, add), input, list);
  if (minus) el.append(minus);
  const done = () => (ctx.settings.s.todoDone || []).includes(id);
  if (ctx.editing) {
    // In edit mode: whether done items stay, struck through.
    const tg = h("button", { class: `hp-chip hp-todo-done ${done() ? "active" : ""}` }, icon("mdi:format-strikethrough"), t("todo_show_done"));
    tg.addEventListener("click", (e) => {
      e.stopPropagation();
      ctx.settings.update((x) => {
        const s = new Set(x.todoDone || []);
        if (s.has(id)) s.delete(id);
        else s.add(id);
        x.todoDone = [...s];
      });
    });
    el.append(tg);
  }
  add.addEventListener("click", (e) => {
    e.stopPropagation();
    input.hidden = !input.hidden;
    if (!input.hidden) input.focus();
  });
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("keydown", async (e) => {
    if (e.key === "Escape") { input.hidden = true; return; }
    if (e.key !== "Enter" || !input.value.trim()) return;
    const v = input.value.trim();
    input.value = "";
    await ctx.hass.callService("todo", "add_item", { entity_id: id, item: v });
  });
  const f = feed(ctx, id);
  // A card that was on screen and is gone (the page was drawn again) stops listening; a new one not yet.
  let shown = false;
  const draw = () => {
    if (el.isConnected) shown = true;
    else if (shown) { f.listeners.delete(draw); return; }
    const st = ctx.hass.states[id];
    name.textContent = st?.attributes.friendly_name || id;
    add.hidden = !canAdd(st) || ctx.editing;
    if (f.items == null) { list.replaceChildren(h("div", { class: "hp-muted small" }, t("loading"))); return; }
    const items = todoShown(f.items, done());
    list.replaceChildren(...(items.length ? items.map((it) => {
      const finished = it.status === "completed";
      const row = h("div", { class: `hp-todo-item ${finished ? "done" : ""}`, role: canTick(st) && !finished ? "button" : null },
        icon(finished ? "mdi:checkbox-marked-circle-outline" : "mdi:checkbox-blank-circle-outline"), h("span", {}, it.summary));
      if (canTick(st) && !finished) row.addEventListener("click", (e) => {
        e.stopPropagation();
        if (ctx.editing) return;
        row.classList.add("done");
        ctx.hass.callService("todo", "update_item", { entity_id: id, item: it.uid, status: "completed" });
      });
      return row;
    }) : [h("div", { class: "hp-muted small" }, t("all_done"))]));
  };
  f.listeners.add(draw);
  draw();
  el.update = () => draw();
  return el;
}
