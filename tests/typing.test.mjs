// A141 (#85): a window that shrinks because an on-screen keyboard slid in must not take the field
// being typed in with it. The decision is this one pure question.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { typingIn } = await import(LIB + "util.js");

const root = (activeElement) => ({ activeElement });
const el = (tagName, extra = {}) => ({ tagName, ...extra });

test("a text field being typed in counts as typing", () => {
  assert.equal(typingIn(root(el("INPUT"))), true);
  assert.equal(typingIn(root(el("INPUT", { type: "text" }))), true);
  assert.equal(typingIn(root(el("input", { type: "search" }))), true);
  assert.equal(typingIn(root(el("INPUT", { type: "number" }))), true);
  assert.equal(typingIn(root(el("TEXTAREA"))), true);
  assert.equal(typingIn(root(el("DIV", { isContentEditable: true }))), true);
});

test("controls that take no keyboard are not typing", () => {
  for (const type of ["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"]) {
    assert.equal(typingIn(root(el("INPUT", { type }))), false, type);
  }
  assert.equal(typingIn(root(el("BUTTON"))), false);
  assert.equal(typingIn(root(el("DIV"))), false);
  assert.equal(typingIn(root(el("DIV", { isContentEditable: false }))), false);
});

test("nothing focused is not typing", () => {
  assert.equal(typingIn(root(null)), false);
  assert.equal(typingIn(root(undefined)), false);
  assert.equal(typingIn({}), false);
  assert.equal(typingIn(null), false);
  assert.equal(typingIn(undefined), false);
});
