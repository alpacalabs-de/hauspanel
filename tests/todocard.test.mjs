// To-do list card (#85): keys, what it lists, what the list allows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { isTodoKey, todoOfKey, todoShown, canAdd, canTick } = await import(LIB + "todocard.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");

test("the card key and what it lists: open items, done ones only when wanted", () => {
  assert.ok(isTodoKey("todo:todo.shopping_list"));
  assert.ok(!isTodoKey("todo:light.x") && !isTodoKey("todo.shopping_list"));
  assert.equal(todoOfKey("todo:todo.shopping_list"), "todo.shopping_list");
  const items = [{ uid: "1", summary: "Milk", status: "needs_action" }, { uid: "2", summary: "Bread", status: "completed" }, { uid: "3", summary: "Eggs", status: "needs_action" }];
  assert.deepEqual(todoShown(items, false).map((i) => i.summary), ["Milk", "Eggs"]);
  assert.deepEqual(todoShown(items, true).map((i) => i.summary), ["Milk", "Eggs", "Bread"]);
  assert.deepEqual(todoShown(undefined, true), []);
  assert.ok(HOUSE_KEYS.includes("todoDone"));
});

test("adding and ticking off follow the list's supported features", () => {
  const st = (f) => ({ attributes: { supported_features: f } });
  assert.ok(canAdd(st(1)) && !canTick(st(1)));
  assert.ok(canTick(st(4)) && !canAdd(st(4)));
  assert.ok(canAdd(st(15)) && canTick(st(15)));
  assert.ok(!canAdd(undefined));
});

// --- A161 (#85): taller sizes for cards that hold a list ----------------------------------------
test("A161: only list cards offer the taller sizes (#85)", async () => {
  const { favSizesFor } = await import(LIB + "layouts.js");
  const plain = ["2x2", "2x1", "4x1", "4x2"];

  // A to-do list and Today can be made three or four rows tall: on 4×2 you see about one entry.
  for (const key of ["todo:todo.shopping", "todo:todo.local", "card:today"]) {
    const sizes = favSizesFor(key);
    assert.deepEqual(sizes.slice(0, 4), plain, `${key} keeps the old four first`);
    for (const tall of ["2x3", "4x3", "4x4"]) assert.ok(sizes.includes(tall), `${key} offers ${tall}`);
  }
  // Everything else keeps the four sizes it had, so a lamp cannot be stretched over four rows.
  for (const key of ["light.ceiling", "room:kitchen", "card:security", "card:media", "cover.blind"]) {
    assert.deepEqual(favSizesFor(key), plain, key);
  }
  assert.deepEqual(favSizesFor(undefined), plain);
  // Every size is "columns x rows" with at most four of each, which is what the grid can span.
  for (const s of favSizesFor("card:today")) {
    const m = /^(\d)x(\d)$/.exec(s);
    assert.ok(m, s);
    assert.ok(Number(m[1]) <= 4 && Number(m[2]) <= 4, s);
  }
  // No size twice: the resize button walks the list round, and a repeat would stall it.
  const all = favSizesFor("card:today");
  assert.equal(new Set(all).size, all.length);
});
