// The screen's sensor in Home Assistant: when a screen reports, and what it sends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { reportKey, newScreenId, screenReport } = await import(LIB + "screenreport.js");

test("only a named wall screen reports", () => {
  const dev = { screenId: "a1b2c3d4e5f60718", screenName: " Hall " };
  assert.equal(reportKey(dev, "grid"), "a1b2c3d4e5f60718|Hall");
  assert.equal(reportKey({ ...dev, screenName: "  " }, "grid"), "", "no name");
  assert.equal(reportKey({ ...dev, screenId: null }, "grid"), "", "no id yet");
  assert.equal(reportKey(dev, "phone"), "", "phones have no screensaver");
  assert.equal(reportKey(dev, "security"), "");
});

test("a screen id is 16 hex characters, as the backend expects", () => {
  const id = newScreenId();
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.notEqual(id, newScreenId());
});

function fakeCtx(dev) {
  const calls = [];
  const subs = [];
  const listeners = {};
  const connection = {
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    subscribeMessage: (cb, msg) => {
      subs.push(msg);
      return Promise.resolve(() => { subs.push({ unsub: msg.screen_id }); return Promise.resolve(); });
    },
  };
  const hass = { connection, callWS: (msg) => { calls.push(msg); return Promise.resolve(); } };
  return { ctx: { hass, isConnected: true, layout: "grid", settings: { device: dev } }, calls, subs, listeners };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

test("subscribes with the name, then sends each change of the screensaver once", async () => {
  const { ctx, calls, subs, listeners } = fakeCtx({ screenId: "a1b2c3d4e5f60718", screenName: "Hall" });
  const rep = screenReport(ctx);
  rep.tick(false);
  assert.deepEqual(subs, [{ type: "hauspanel/screen/subscribe", screen_id: "a1b2c3d4e5f60718", name: "Hall" }]);
  assert.equal(calls.length, 0, "nothing before the subscription is there");
  await flush();
  rep.tick(false);
  rep.tick(false);
  rep.tick(true);
  assert.deepEqual(calls.map((c) => c.saver), [false, true]);
  assert.equal(calls[0].type, "hauspanel/screen/state");
  // Back after a lost connection: the state goes out again.
  listeners.ready();
  rep.tick(true);
  assert.deepEqual(calls.map((c) => c.saver), [false, true, true]);
});

test("a new name subscribes again, no name or leaving the page ends it", async () => {
  const dev = { screenId: "a1b2c3d4e5f60718", screenName: "Hall" };
  const { ctx, subs } = fakeCtx(dev);
  const rep = screenReport(ctx);
  rep.tick(false);
  await flush();
  dev.screenName = "Kitchen";
  rep.tick(false);
  await flush();
  assert.deepEqual(subs.map((s) => s.name ?? "unsub"), ["Hall", "unsub", "Kitchen"]);
  rep.stop();
  assert.equal(subs.at(-1).unsub, "a1b2c3d4e5f60718");
  dev.screenName = null;
  rep.tick(false);
  await flush();
  assert.equal(subs.length, 4, "no name: nothing new");
});

test("a panel that was left doesn't sign in again, one that is back does", async () => {
  const { ctx, subs } = fakeCtx({ screenId: "a1b2c3d4e5f60718", screenName: "Hall" });
  const rep = screenReport(ctx);
  rep.tick(false);
  await flush();
  ctx.isConnected = false;
  rep.stop();
  rep.tick(false); // the tab was switched while another dashboard shows
  await flush();
  assert.deepEqual(subs.map((s) => s.name ?? "unsub"), ["Hall", "unsub"]);
  ctx.isConnected = true;
  rep.tick(false);
  assert.equal(subs.at(-1).name, "Hall");
});
