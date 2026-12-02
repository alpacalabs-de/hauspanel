// Rooms tab, "Fit to screen" (A66): columns, row height and scale so every room fits on the screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { planRoomsFit } = await import(`${LIB}/fit.js`);

test("21 rooms on 3 floors fit a tablet next to the panel without scrolling", () => {
  // iPad in landscape with the Sidebar layout: about 800 × 640 for the rooms, three floor headings of 34 px.
  const p = planRoomsFit([6, 8, 7], 800, 640, { heads: 3, headH: 102, gap: 8 });
  assert.equal(p.scroll, false);
  const rows = [6, 8, 7].reduce((a, k) => a + Math.ceil(k / p.cols), 0);
  assert.ok(p.cols >= 3 && p.cols <= 4, `cols ${p.cols}`);
  assert.ok(102 + rows * p.rowH + 8 * (rows + 3 - 1) <= 640, "everything fits");
  assert.ok(p.rowH >= 40 && p.scale >= 0.7 && p.scale <= 1.35);
});

test("few rooms get bigger rows, capped", () => {
  const p = planRoomsFit([7], 820, 650, { gap: 8 });
  assert.equal(p.scroll, false);
  assert.ok(p.rowH > 58 && p.rowH <= 110, `rowH ${p.rowH}`);
  assert.ok(p.scale > 1 && p.scale <= 1.35);
});

test("too many rooms for the box: the smallest rows, then it scrolls", () => {
  const p = planRoomsFit([30, 30, 30], 700, 400, { heads: 3, headH: 90, gap: 8 });
  assert.equal(p.scroll, true);
  assert.equal(p.rowH, 40);
  assert.equal(p.scale, 0.7);
  assert.ok((700 - 8 * (p.cols - 1)) / p.cols >= 150, "rows stay wide enough to read");
});

test("nothing to place", () => {
  assert.equal(planRoomsFit([], 800, 600), null);
  assert.equal(planRoomsFit([3], 0, 600), null);
});

// Fixed number of columns per screen (A89): "Fill screen" only works out the height for that many columns.
const { planTiles, fixedCols } = await import(`${LIB}/fit.js`);
const cards = (n, extra = []) => [...Array.from({ length: n }, () => ({ w: 1, h: 1 })), ...extra];

test("fixed columns: exactly that many, cards as tall as fit", () => {
  const p = planTiles(cards(6), 1200, 600, { gap: 12, cols: 2 });
  assert.equal(p.c, 2);
  assert.equal(p.scroll, false);
  assert.ok(Math.abs(p.h - (600 - 24) / 3) < 0.01, `h ${p.h}`);
  // Auto picks more columns for the same six cards.
  assert.ok(planTiles(cards(6), 1200, 600, { gap: 12 }).c > 2);
});

test("fixed columns: wide cards and separators still fit", () => {
  const items = cards(4, [{ w: 2, h: 2 }, { w: 1, h: 1, full: true }, { w: 2, h: 1 }]);
  const p = planTiles(items, 900, 700, { gap: 12, cols: 2 });
  assert.equal(p.c, 2);
  assert.equal(p.scroll, false);
  // 2×2 card (2 rows), separator (1), wide card (1), four cards (2) = 6 rows
  assert.ok(Math.abs(p.h - Math.min(240, (700 - 60) / 6)) < 0.01, `h ${p.h}`);
});

test("fixed columns: too many cards scroll at the lowest height instead of adding columns", () => {
  const p = planTiles(cards(40), 1200, 500, { gap: 12, cols: 3 });
  assert.deepEqual([p.c, p.h, p.scroll], [3, 80, true]);
});

test("column setting: 2 to 6, anything else is auto", () => {
  assert.deepEqual(["2", 3, "6", "auto", undefined, "7", "1", "x"].map(fixedCols), [2, 3, 6, 0, 0, 0, 0, 0]);
});

test("columns for Home and room pages apart; rooms follow Home until set (#77)", async () => {
  const { colsFor } = await import(LIB + "fit.js");
  assert.equal(colsFor({}, false), "auto");
  assert.equal(colsFor({}, true), "auto");
  assert.equal(colsFor({ tileCols: "4" }, true), "4", "a choice from before holds for both");
  assert.equal(colsFor({ tileCols: "4", tileColsRoom: "3" }, true), "3");
  assert.equal(colsFor({ tileCols: "4", tileColsRoom: "3" }, false), "4");
  assert.equal(colsFor({ tileColsRoom: "auto", tileCols: "5" }, true), "auto");
});
