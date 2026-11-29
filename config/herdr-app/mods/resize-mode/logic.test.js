import { test } from "node:test";
import assert from "node:assert/strict";
import { keyToMove, nextSize, nextSidebarMode, resizeState, LIMITS } from "./logic.js";

// u/a/o/i は pane の境目 (上/下/左/右)、Shift を付けた u/a/o/i は帯の境目 (u/a: 一覧の高さ、o/i: 帯の幅)
test("keyToMove: 境目を動かすキー", () => {
  assert.deepEqual(keyToMove("u"), { target: "pane", direction: "up" });
  assert.deepEqual(keyToMove("a"), { target: "pane", direction: "down" });
  assert.deepEqual(keyToMove("o"), { target: "pane", direction: "left" });
  assert.deepEqual(keyToMove("i"), { target: "pane", direction: "right" });
  assert.deepEqual(keyToMove("u", { shift: true }), { target: "workspace", delta: -20 });
  assert.deepEqual(keyToMove("a", { shift: true }), { target: "workspace", delta: 20 });
  assert.deepEqual(keyToMove("o", { shift: true }), { target: "sidebar", delta: -20 });
  assert.deepEqual(keyToMove("i", { shift: true }), { target: "sidebar", delta: 20 });
  assert.deepEqual(keyToMove("U", { shift: true }), { target: "workspace", delta: -20 });
  for (const k of ["y", "h", "j", "k", "l", "x", "constructor"]) assert.equal(keyToMove(k), null);
  for (const k of ["y", "h", "j", "k", "l", "x", "constructor"]) assert.equal(keyToMove(k, { shift: true }), null);
});

// モードを抜けるのは cmd-r だけ。Enter と Escape では抜けない
test("keyToMove: Enter と Escape では抜けない", () => {
  assert.equal(keyToMove("enter"), null);
  assert.equal(keyToMove("escape"), null);
});

// cmd-r は global の resize-mode.toggle に素通しにする。ほかの修飾キー付きのキーは止める
test("keyToMove: cmd-r だけを素通しにし、ほかの修飾キー付きのキーは止める", () => {
  assert.equal(keyToMove("r", { platform: true }), null);
  assert.equal(keyToMove("r", { platform: true, shift: true }), "swallow");
  assert.equal(keyToMove("l", { control: true, shift: true }), "swallow");
  assert.equal(keyToMove("t", { platform: true }), "swallow");
  assert.equal(keyToMove("o", { alt: true }), "swallow");
});

test("nextSize", () => {
  assert.equal(nextSize(200, -20, 160, 480), 180);
  assert.equal(nextSize(170, -20, 160, 480), 160); // Review Focus 5
  assert.equal(nextSize(470, 20, 160, 480), 480);
});

test("LIMITS: 動かすブロックの id", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, v.id])),
    { sidebar: "sidebar", workspace: "workspace" },
  );
});

test("nextSidebarMode", () => {
  assert.equal(nextSidebarMode("both"), "list");
  assert.equal(nextSidebarMode("list"), "tree");
  assert.equal(nextSidebarMode("tree"), "both");
});

test("resizeState: モードの間だけ、動かしている pane を知らせる", () => {
  assert.deepEqual(resizeState(true, { pane: "p1", terminal: "t1" }), { pane: "p1" });
  assert.equal(resizeState(false, { pane: "p1" }), null);
  assert.equal(resizeState(true, { pane: null, terminal: "t1" }), null);
  assert.equal(resizeState(true, null), null);
});
