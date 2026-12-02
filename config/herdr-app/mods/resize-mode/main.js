// 大きさを変えるモードと、帯の 3 通りの切り替え。
// レイアウトの floating に置く。モードの間はキーを受ける大きさ 0 の要素だけを描き、見た目には何も出さない。
// モードの間は、動かしている pane を共有の値 (RESIZE_KEY) に書き、pane-header がその見出しの色を変える
// (キー入力がこの mod にあるので、herdr は pane のフォーカスの枠を描かない。代わりに見出しで示す)。
// コマンド: resize-mode.toggle (モードに入る。モードの間なら抜ける)、resize-mode.cycle-sidebar (帯の出し分け)
// 判断は logic.js にある。ここは herdr とのやり取りだけ。

import { View, div } from "gpui-kit";
import { checking, focused, layout, nextCommand, run, setShared } from "herdr";
import { keyToMove, nextSize, nextSidebarMode, resizeState, treeResizePlan, LIMITS, RESIZE_KEY } from "./logic.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function currentFocus() {
  const f = focused();
  return { pane: f?.pane ?? null, terminal: f?.terminal ?? null };
}

function focusTarget(back) {
  if (back?.pane) run("pane.focus", { pane: back.pane });
  else if (back?.terminal) run("pane.focus", { terminal: back.terminal });
  else return false;
  return true;
}

// spec のブロックを delta だけ動かす。下限と上限はレイアウトの min/max を優先する
function resize(spec, delta) {
  const node = find(layout(), spec.id);
  if (!node) return;
  const min = Math.max(spec.min, node.min ?? 0);
  const max = Math.min(spec.max, node.max ?? Infinity);
  const current = node.size?.px ?? spec.fallback;
  run("layout.resize", { id: spec.id, px: nextSize(current, delta, min, max, spec.snap) });
}

function loadTreePx() {
  try {
    const raw = localStorage.getItem("sidebar-tree-px");
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function saveTreePx(px) {
  try {
    localStorage.setItem("sidebar-tree-px", String(px));
  } catch {
    // 覚えられなくても切り替えはする
  }
}

// 帯の出し分け: both は両方、list は一覧 (spaces と agents) だけ、tree はツリーだけ
function applySidebarMode(mode) {
  run(mode === "tree" ? "layout.hide" : "layout.show", { id: "spaces" });
  run(mode === "tree" ? "layout.hide" : "layout.show", { id: "agents" });
  run(mode === "list" ? "layout.hide" : "layout.show", { id: "tree" });
  const plan = treeResizePlan(mode, find(layout(), "tree")?.size, loadTreePx());
  if (plan.savePx !== null) saveTreePx(plan.savePx);
  if (plan.resize) run("layout.resize", { id: "tree", ...plan.resize });
}

function loadSidebarMode() {
  try {
    return localStorage.getItem("sidebar-mode") ?? "both";
  } catch {
    return "both";
  }
}

export default class ResizeMode extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.active = false;
    this.back = null; // モードに入る前のフォーカス
    this.sidebarMode = loadSidebarMode();
    if (checking()) return;
    // 共有の値は再起動のあとも残るので、前のモードの値を消す
    setShared(RESIZE_KEY, null);
    applySidebarMode(this.sidebarMode);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "toggle") {
          if (this.active) this.exit();
          else this.start(cx);
        }
        else if (c === "cycle-sidebar") this.cycleSidebar();
        else if (c === "focus" && this.active) this.handle.focus();
        cx.notify();
      }
    });
  }

  start(cx) {
    if (!this.active) this.back = currentFocus();
    this.active = true;
    this.publish();
    this.handle.focus();
    // 描く前は focus を受ける要素がないので、描いたあとにもう一度取る
    cx.timer.after(16, () => this.active && this.handle.focus());
    // モードは cmd-r でしか抜けない。クリックなどでフォーカスが外へ出たら、モードを続けたまま、
    // 移った先の pane を動かす相手にしてフォーカスを取り戻す (pane 以外へ移ったときは相手を変えない)
    if (!this.watching) {
      this.watching = true;
      cx.timer.every(200, (cx) => {
        if (this.active && this.focusedOnce && !this.handle.is_focused()) {
          const now = currentFocus();
          if (now.pane) this.back = now;
          this.publish();
          this.handle.focus();
          cx.notify();
        }
        if (this.active && this.handle.is_focused()) this.focusedOnce = true;
      });
    }
  }

  exit() {
    this.focusedOnce = false;
    this.active = false;
    const back = this.back;
    this.back = null;
    this.publish();
    if (!focusTarget(back)) run("pane.go", { direction: "left" });
  }

  // 動かしている pane を pane-header に知らせる (モードの外では null)
  publish() {
    setShared(RESIZE_KEY, resizeState(this.active, this.back));
  }

  cycleSidebar() {
    this.sidebarMode = nextSidebarMode(this.sidebarMode);
    try {
      localStorage.setItem("sidebar-mode", this.sidebarMode);
    } catch {
      // 覚えられなくても切り替えはする
    }
    applySidebarMode(this.sidebarMode);
  }

  key(e, cx) {
    const move = keyToMove(e.key, e.modifiers ?? {});
    if (!move) return;
    if (move === "swallow") {
      // cmd-r 以外の修飾キー付きのキーは、モードの間は何もしない
      cx.stop_propagation();
      return;
    }
    // focus はこの mod にあるので、モードに入る前の pane を名指しする
    if (move.target === "pane") {
      if (this.back?.pane) run("pane.resize", { direction: move.direction, pane: this.back.pane, px: move.px });
    } else resize(LIMITS[move.target], move.delta);
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    if (!this.active) return div();
    // キーを受けるためだけの要素。モードの印は pane-header が見出しに出す
    return div()
      .id("resize-mode")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size(0);
  }
}
