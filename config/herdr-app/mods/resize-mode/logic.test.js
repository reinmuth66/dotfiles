import { test } from "node:test";
import assert from "node:assert/strict";
import { keyToMove, nextSize, nextSidebarMode, resizeState, treeResizePlan, LIMITS, ROW, LINE, CELL } from "./logic.js";

// u/a/o/i は pane の境目 (上/下/左/右)、Shift を付けた u/a/o/i は帯の境目 (u/a: tree の高さ、o/i: 帯の幅)
test("keyToMove: 境目を動かすキー", () => {
  assert.deepEqual(keyToMove("u"), { target: "pane", direction: "up", px: LINE });
  assert.deepEqual(keyToMove("a"), { target: "pane", direction: "down", px: LINE });
  assert.deepEqual(keyToMove("o"), { target: "pane", direction: "left", px: CELL });
  assert.deepEqual(keyToMove("i"), { target: "pane", direction: "right", px: CELL });
  assert.deepEqual(keyToMove("u", { shift: true }), { target: "tree", delta: ROW });
  assert.deepEqual(keyToMove("a", { shift: true }), { target: "tree", delta: -ROW });
  assert.deepEqual(keyToMove("o", { shift: true }), { target: "sidebar", delta: -CELL });
  assert.deepEqual(keyToMove("i", { shift: true }), { target: "sidebar", delta: CELL });
  assert.deepEqual(keyToMove("U", { shift: true }), { target: "tree", delta: ROW });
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
  assert.equal(nextSize(240 + CELL, -CELL, 240, 480), 240); // 帯の幅は倍数にそろえず、下限で止まる
});

// 一覧の高さは、どこから動かしても 1 行の倍数になる
test("nextSize: snap の倍数にそろえる", () => {
  assert.equal(nextSize(290, ROW, 96, 1200, ROW), 312); // 290 -> 288 + 24
  assert.equal(nextSize(100, -ROW, 90, 1200, ROW), 96); // 下限 90 は 96 に寄せる
  assert.equal(nextSize(1190, ROW, 96, 1190, ROW), 1176);
});

// LIMITS の tree の値は、1 行の倍数
test("LIMITS: tree の値は ROW の倍数", () => {
  const t = LIMITS.tree;
  for (const v of [t.min, t.max, t.fallback]) assert.equal(v % ROW, 0);
});

test("LIMITS: 動かすブロックの id", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, v.id])),
    { sidebar: "sidebar", tree: "tree" },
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

test("treeResizePlan: tree モードで weight に広げ、戻したら元の px に戻す", () => {
  // both/list で既に px のときは触らない
  assert.deepEqual(treeResizePlan("both", { px: 336 }, null), { savePx: null, resize: null });
  assert.deepEqual(treeResizePlan("list", { px: 336 }, null), { savePx: null, resize: null });
  // tree モードに入るときは今の px を保存し weight: 1 にする
  assert.deepEqual(treeResizePlan("tree", { px: 336 }, null), { savePx: 336, resize: { weight: 1 } });
  // 既に weight のまま tree モードを再適用しても保存済みを上書きしない
  assert.deepEqual(treeResizePlan("tree", { weight: 1 }, 336), { savePx: null, resize: { weight: 1 } });
  // tree モードから戻るときは保存した px に戻す
  assert.deepEqual(treeResizePlan("both", { weight: 1 }, 336), { savePx: null, resize: { px: 336 } });
  // 保存が無ければ既定値 (LIMITS.tree.fallback) に戻す
  assert.deepEqual(treeResizePlan("both", { weight: 1 }, null), { savePx: null, resize: { px: LIMITS.tree.fallback } });
});
