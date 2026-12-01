// Today card: how many events and to-dos it lists (#65, house setting todayMax).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { todayShown, TODAY_MAX } = await import(LIB + "agenda.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");
const list = (n, p) => Array.from({ length: n }, (_, i) => `${p}${i}`);

test("three by default, five, eight, or all; 'and n more' counts the rest", () => {
  const evs = list(6, "e");
  const items = list(4, "i");
  let r = todayShown(evs, items, undefined);
  assert.deepEqual([r.evs.length, r.items.length, r.more], [3, 3, 4]);
  r = todayShown(evs, items, 5);
  assert.deepEqual([r.evs.length, r.items.length, r.more], [5, 4, 1]);
  r = todayShown(evs, items, 8);
  assert.deepEqual([r.evs.length, r.items.length, r.more], [6, 4, 0]);
  r = todayShown(evs, items, 0);
  assert.deepEqual([r.evs, r.items, r.more], [evs, items, 0]);
  // An unknown value acts like three.
  assert.equal(todayShown(evs, [], 7).evs.length, 3);
  assert.deepEqual(TODAY_MAX, [3, 5, 8, 0]);
  assert.ok(HOUSE_KEYS.includes("todayMax"));
});

test("fewer events than the limit: all of them, nothing more", () => {
  const r = todayShown(["a"], [], 5);
  assert.deepEqual([r.evs, r.items, r.more], [["a"], [], 0]);
  assert.deepEqual(todayShown(undefined, undefined, 3), { evs: [], items: [], more: 0 });
});
