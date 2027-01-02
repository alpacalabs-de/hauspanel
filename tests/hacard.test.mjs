import test from "node:test";
import assert from "node:assert/strict";
const { haCardOf, haCardError, haCardName, haCardList, haCardsWith, needsResources, rowsNeeded, isHaCard } = await import("../custom_components/hauspanel/frontend/lib/hacard.js");

test("A320: cards from Home Assistant are read from the house setting (#216)", () => {
  const s = { haCards: { a1: { type: "entities", title: "Pool", entities: ["sun.sun"] }, b2: { type: "custom:mini-graph-card" }, c3: null, d4: { entities: [] } } };
  assert.equal(haCardOf(s, "card:ha:a1").title, "Pool");
  for (const k of ["card:ha:c3", "card:ha:d4", "card:ha:gone", "card:wifi"]) assert.equal(haCardOf(s, k), null, k);
  assert.equal(haCardOf({}, "card:ha:a1"), null);
  assert.deepEqual(haCardList(s), [{ key: "card:ha:a1", name: "Pool", sub: "entities" }, { key: "card:ha:b2", name: "mini-graph-card", sub: "custom:mini-graph-card" }]);
  assert.equal(haCardName({ type: "gauge", name: "Power" }), "Power");
  assert.ok(isHaCard("card:ha:x") && !isHaCard("card:wifi") && !isHaCard(null));
});

test("A320: writing keeps the other cards, null takes one out", () => {
  const before = { a: { type: "gauge" } };
  const two = haCardsWith(before, "b", { type: "iframe" });
  assert.deepEqual(Object.keys(two), ["a", "b"]);
  assert.deepEqual(Object.keys(before), ["a"]);
  assert.deepEqual(haCardsWith(two, "a", null), { b: { type: "iframe" } });
  assert.deepEqual(haCardsWith(null, "x", { type: "map" }), { x: { type: "map" } });
});

test("A320: a card without a type is refused, resources only for cards from HACS", () => {
  assert.equal(haCardError({ type: "entities" }), null);
  assert.equal(haCardError({ entities: [] }), "hacard_no_type");
  assert.equal(haCardError({ type: " " }), "hacard_no_type");
  for (const bad of [null, "type: entities", [1], undefined]) assert.equal(haCardError(bad), "hacard_bad");
  assert.ok(needsResources({ type: "vertical-stack", cards: [{ type: "custom:button-card" }] }));
  assert.ok(!needsResources({ type: "entities" }));
});

test("A320: the tile takes as many rows as the card needs", () => {
  assert.equal(rowsNeeded(100, 128, 12), 1);
  assert.equal(rowsNeeded(128, 128, 12), 1);
  assert.equal(rowsNeeded(140, 128, 12), 2);
  assert.equal(rowsNeeded(268, 128, 12), 2);
  assert.equal(rowsNeeded(9000, 128, 12), 12);
});
