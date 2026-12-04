// Camera zoom (#134): factor limits, panning stays inside the picture, double tap and wheel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { clampScale, clampPan, zoomAbout, toggleScale, wheelScale, MAX_ZOOM } = await import(LIB + "zoom.js");

test("the zoom factor stays between 1 and 5", () => {
  assert.equal(clampScale(0.4), 1);
  assert.equal(clampScale(3), 3);
  assert.equal(clampScale(9), MAX_ZOOM);
  assert.equal(clampScale(NaN), 1);
});

test("panning never shows an empty edge, and at 1x nothing moves", () => {
  assert.deepEqual(clampPan(50, -50, 1, 400, 300), { x: 0, y: 0 });
  // At 2x a 400 x 300 picture may move 200 sideways and 150 up or down.
  assert.deepEqual(clampPan(500, -500, 2, 400, 300), { x: 200, y: -150 });
  assert.deepEqual(clampPan(30, 20, 2, 400, 300), { x: 30, y: 20 });
});

test("zooming about a point keeps that spot under the finger", () => {
  // From 1x to 2x about a point 100 right of the middle: the picture moves 100 left.
  const z = zoomAbout({ s: 1, x: 0, y: 0 }, 2, 100, 0, 400, 300);
  assert.deepEqual(z, { s: 2, x: -100, y: 0 });
  // Back out to 1x lands in the middle again.
  assert.deepEqual(zoomAbout(z, 1, 100, 0, 400, 300), { s: 1, x: 0, y: 0 });
  // Beyond 5x stays at 5x, the shift inside the limits.
  const far = zoomAbout({ s: 4, x: 0, y: 0 }, 20, 1000, 1000, 400, 300);
  assert.equal(far.s, 5);
  assert.ok(Math.abs(far.x) <= 800 && Math.abs(far.y) <= 600);
});

test("double tap goes to 2.5x and back to 1x", () => {
  assert.equal(toggleScale(1), 2.5);
  assert.equal(toggleScale(2.5), 1);
  assert.equal(toggleScale(4.2), 1);
});

test("the mouse wheel zooms in upwards and out downwards, within the limits", () => {
  assert.ok(wheelScale(1, -100) > 1);
  assert.ok(wheelScale(2, 100) < 2);
  assert.equal(wheelScale(1, 500), 1);
  assert.equal(wheelScale(5, -500), 5);
});
