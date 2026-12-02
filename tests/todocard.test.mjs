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
