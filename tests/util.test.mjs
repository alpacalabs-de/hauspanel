// Closing a popup runs once (A69), so a tap on a layer that is still fading out does not close it twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { once } = await import(`${LIB}/util.js`);

test("once runs the function a single time, however often it is called", () => {
  let n = 0;
  const f = once(() => { n += 1; });
  f();
  f();
  f();
  assert.equal(n, 1);
  // Two wrapped functions keep their own state.
  let m = 0;
  const g = once(() => { m += 1; });
  g();
  assert.equal(m, 1);
  assert.equal(n, 1);
});

test("once passes the arguments through and gives nothing back later", () => {
  const f = once((a, b) => a + b);
  assert.equal(f(2, 3), 5);
  assert.equal(f(4, 5), undefined);
});

test("a popup's close fires onClose once, also when the fading layer is tapped", () => {
  // Same shape as close() in openSheet: take "open" away, let taps through, then tell the caller.
  const cls = new Set(["open"]);
  let closed = 0;
  const close = once(() => {
    cls.delete("open");
    cls.add("closing");
    closed += 1;
  });
  close();
  close();
  assert.equal(closed, 1);
  assert.ok(cls.has("closing") && !cls.has("open"));
});
