// Weather effects (#92): which effect for which weather, and when it runs at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { fxKind, fxOn, FX_COUNT } = await import(LIB + "weatherfx.js");

test("rain, snow or a storm by the weather condition; nothing for the rest", () => {
  assert.equal(fxKind("rainy"), "rain");
  assert.equal(fxKind("pouring"), "rain");
  assert.equal(fxKind("snowy"), "snow");
  assert.equal(fxKind("snowy-rainy"), "snow");
  assert.equal(fxKind("lightning-rainy"), "storm");
  for (const c of ["sunny", "cloudy", "fog", "clear-night", undefined, ""]) assert.equal(fxKind(c), null, String(c));
  assert.ok(Object.values(FX_COUNT).every((n) => n <= 40), "few elements");
});

test("off by default and in Lite mode", () => {
  assert.equal(fxOn({}, false), false);
  assert.equal(fxOn({ weatherFx: true }, false), true);
  assert.equal(fxOn({ weatherFx: true }, true), false);
});
