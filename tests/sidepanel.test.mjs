// The Panel layout's sidebar: which tabs show it (#86), and whether it is folded away (#117).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { sideFolded, sideShownOn } = await import(LIB + "sidepanel.js");

test("A172: folding is per screen, off until it is folded (#117)", () => {
  // Nothing set: the sidebar is there, as before.
  assert.equal(sideFolded({}), false);
  assert.equal(sideFolded(undefined), false);
  assert.equal(sideFolded({ sideFolded: false }), false);
  // Only the exact yes counts, so a stray value cannot fold it away.
  assert.equal(sideFolded({ sideFolded: true }), true);
  assert.equal(sideFolded({ sideFolded: "yes" }), false);
  assert.equal(sideFolded({ sideFolded: 1 }), false);
});

test("A172: folding and hiding the sidebar on a tab are two different things (#117, #86)", () => {
  // A tab without a sidebar (#86) stays without one, folded or not; folding is the screen's own choice.
  assert.equal(sideShownOn({ hideOn: ["security"] }, "security"), false);
  assert.equal(sideShownOn({ hideOn: ["security"] }, "home"), true);
  assert.equal(sideShownOn({}, "home"), true);
  assert.equal(sideShownOn({ hideOn: ["page:garden"] }, "page:garden"), false);
  assert.equal(sideShownOn(undefined, undefined), true);
});
