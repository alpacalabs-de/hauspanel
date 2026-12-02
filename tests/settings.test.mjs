// Settings: pure helpers behind the settings sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { onTop } = await import(LIB + "settings.js");

test("hidden kinds: rows on top stay put when another one is switched on (A58)", () => {
  const keys = ["automation", "button", "light", "sensor", "switch"];
  // Taken when the settings open: only "sensor" hid something then.
  const top = new Set(["sensor"]);
  assert.deepEqual(onTop(keys, keys, top), ["sensor", "automation", "button", "light", "switch"]);
  // Switching on "light" later changes the setting, not the frozen set: same order, same place.
  assert.deepEqual(onTop(keys, keys, top), ["sensor", "automation", "button", "light", "switch"]);
  // Next time the settings open, the new set sorts it to the top.
  assert.deepEqual(onTop(keys, keys, new Set(["sensor", "light"])), ["light", "sensor", "automation", "button", "switch"]);
  // Rows and keys are separate lists (the rows are elements in the panel).
  assert.deepEqual(onTop(["A", "B", "C"], ["a", "b", "c"], new Set(["c"])), ["C", "A", "B"]);
});

test("own pages: a new page takes the first icon no page has yet (A60)", async () => {
  const { PAGE_ICONS, nextPageIcon } = await import(LIB + "settings.js");
  assert.ok(PAGE_ICONS.length >= 16 && PAGE_ICONS.length <= 24);
  assert.equal(new Set(PAGE_ICONS).size, PAGE_ICONS.length);
  assert.ok(PAGE_ICONS.every((ic) => ic.startsWith("mdi:")));
  assert.equal(nextPageIcon([]), PAGE_ICONS[0]);
  // The first page got another icon: its old one is free again for the next.
  assert.equal(nextPageIcon([{ icon: PAGE_ICONS[3] }]), PAGE_ICONS[0]);
  assert.equal(nextPageIcon([{ icon: PAGE_ICONS[0] }, { icon: PAGE_ICONS[1] }]), PAGE_ICONS[2]);
  // All taken: round and round as before.
  const all = PAGE_ICONS.map((icon) => ({ icon }));
  assert.equal(nextPageIcon(all), PAGE_ICONS[0]);
  assert.equal(nextPageIcon([...all, { icon: "mdi:x" }]), PAGE_ICONS[1]);
});

// #48: the people at the top right can be switched off per screen; on by default, also for older settings.
test("header: people on by default, a screen setting (not part of the house)", async () => {
  const { DEFAULT_SETTINGS, HOUSE_KEYS } = await import(LIB + "store.js");
  assert.equal(DEFAULT_SETTINGS.header.persons, true);
  assert.equal(HOUSE_KEYS.includes("header"), false);
});

test("sidebar per page: hidden on the picked tabs only; tabs in the sidebar off by default (#86, #93)", async () => {
  const { sideShownOn, SIDE_DEFAULTS } = await import(LIB + "sidepanel.js");
  assert.equal(sideShownOn({}, "home"), true);
  assert.equal(sideShownOn({ hideOn: ["security"] }, "security"), false);
  assert.equal(sideShownOn({ hideOn: ["security"] }, "home"), true);
  assert.equal(sideShownOn({ hideOn: ["page:abc"] }, "page:abc"), false);
  assert.equal(sideShownOn({ hideOn: ["home"] }, undefined), false);
  assert.deepEqual([SIDE_DEFAULTS.tabs, SIDE_DEFAULTS.hideOn], [false, []]);
});

test("the look: light or dark per screen, and the colours of cards that are on (A139, A140)", async () => {
  const { isLight, litVars, DARK_CARDS, LIGHT_BACKGROUNDS } = await import(LIB + "look.js");
  const { BACKGROUNDS, CARD_COLORS } = await import(LIB + "settings.js");
  assert.equal(isLight(undefined, false), false, "dark by default");
  assert.equal(isLight("light", true), true);
  assert.equal(isLight("auto", false), true);
  assert.equal(isLight("auto", true), false);
  assert.equal(isLight("auto", undefined), false);
  // Today's look stays exactly as it was.
  assert.deepEqual([litVars({ cardColor: "cream", cardColors: CARD_COLORS })["--hp-lit"], litVars({ cardColor: "cream", cardColors: CARD_COLORS })["--hp-lit-text"]], [CARD_COLORS.cream, "#1e2833"]);
  // A dark card colour gets light text, the light mode a tint of the highlight colour.
  assert.equal(litVars({ cardColor: "petrol" })["--hp-lit"], DARK_CARDS.petrol);
  assert.equal(litVars({ cardColor: "petrol" })["--hp-lit-text"], "#f7efe9");
  assert.match(litVars({ cardColor: "petrol", light: true })["--hp-lit"], /color-mix/);
  assert.equal(litVars({ glow: true })["--hp-lit"], "var(--hp-glass)");
  assert.deepEqual(Object.keys(LIGHT_BACKGROUNDS).sort(), Object.keys(BACKGROUNDS).sort(), "every background has a light one");
  assert.equal(Object.keys(DARK_CARDS).length, 8);
  for (const k of Object.keys(DARK_CARDS)) assert.ok(!CARD_COLORS[k], `${k} is not also a light card colour`);
});
