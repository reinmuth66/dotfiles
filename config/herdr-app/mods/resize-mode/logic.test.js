import { test } from "node:test";
import assert from "node:assert/strict";
import { keyToMove, nextSize, resizeState, LIMITS, LINE, CELL } from "./logic.js";

// u/a/o/i は pane の境目 (上/下/左/右)、Shift を付けた o/i は帯の幅
test("keyToMove: 境目を動かすキー", () => {
  assert.deepEqual(keyToMove("u"), { target: "pane", direction: "up", px: LINE });
  assert.deepEqual(keyToMove("a"), { target: "pane", direction: "down", px: LINE });
  assert.deepEqual(keyToMove("o"), { target: "pane", direction: "left", px: CELL });
  assert.deepEqual(keyToMove("i"), { target: "pane", direction: "right", px: CELL });
  assert.deepEqual(keyToMove("o", { shift: true }), { target: "sidebar", delta: -CELL });
  assert.deepEqual(keyToMove("i", { shift: true }), { target: "sidebar", delta: CELL });
  assert.deepEqual(keyToMove("I", { shift: true }), { target: "sidebar", delta: CELL });
  for (const k of ["y", "h", "j", "k", "l", "x", "constructor"]) assert.equal(keyToMove(k), null);
  for (const k of ["u", "a", "y", "h", "j", "k", "l", "x", "constructor"]) assert.equal(keyToMove(k, { shift: true }), null);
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
  assert.equal(nextSize(240 + CELL, -CELL, 240, 480), 240); // 帯の幅は倍数にそろえず、下限で止まる
});

test("LIMITS: 動かすブロックの id", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, v.id])),
    { sidebar: "sidebar" },
  );
});

test("resizeState: モードの間だけ、動かしている pane を知らせる", () => {
  assert.deepEqual(resizeState(true, { pane: "p1", terminal: "t1" }), { pane: "p1" });
  assert.equal(resizeState(false, { pane: "p1" }), null);
  assert.equal(resizeState(true, { pane: null, terminal: "t1" }), null);
  assert.equal(resizeState(true, null), null);
});
