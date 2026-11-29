// 大きさを変えるモードの判断。herdr に依存しない (node --test で試す)

// 1 回に動かす量 (px)
export const STEP = 20;

// 動かすブロックと、下限と上限、レイアウトに px の値がないときの大きさ
export const LIMITS = {
  sidebar: { id: "sidebar", min: 160, max: 480, fallback: 240 },
  workspace: { id: "workspace", min: 80, max: 1200, fallback: 300 },
};

// u / a / o / i は、focus していた pane の境目を上 / 下 / 左 / 右へ動かす (pane.resize)。
// Shift を付けた u / a / o / i は、帯の境目を上 / 下 / 左 / 右へ動かす (u/a: 一覧の高さ、o/i: 帯の幅)
const PANE_MOVES = { u: "up", a: "down", o: "left", i: "right" };
const SHIFT_MOVES = {
  u: { target: "workspace", delta: -STEP },
  a: { target: "workspace", delta: STEP },
  o: { target: "sidebar", delta: -STEP },
  i: { target: "sidebar", delta: STEP },
};

// 押したキーを、境目の動きか、何もせずに止めること ("swallow") に変える。関係ないキーは null。
// モードを抜けるのは cmd-r (global の resize-mode.toggle) だけ。cmd-r は素通しにして (null) toggle に届ける。
// ほかの修飾キー付きのキー (cmd-l の pane.go など) は止めて、モードの間は効かせない
export function keyToMove(key, modifiers = {}) {
  const k = typeof key === "string" ? key.toLowerCase() : key;
  if (modifiers.platform && !modifiers.control && !modifiers.alt && !modifiers.shift && k === "r") return null;
  if (modifiers.control || modifiers.alt || modifiers.platform) return "swallow";
  if (modifiers.shift) return Object.hasOwn(SHIFT_MOVES, k) ? { ...SHIFT_MOVES[k] } : null;
  return Object.hasOwn(PANE_MOVES, k) ? { target: "pane", direction: PANE_MOVES[k] } : null;
}

// 今の大きさに delta を足し、下限と上限で止める
export function nextSize(current, delta, min, max) {
  return Math.min(max, Math.max(min, current + delta));
}

// 帯の 3 通り: 両方 -> 一覧だけ -> ツリーだけ -> 両方
const SIDEBAR_MODES = ["both", "list", "tree"];

export function nextSidebarMode(mode) {
  const i = SIDEBAR_MODES.indexOf(mode);
  return SIDEBAR_MODES[(i + 1) % SIDEBAR_MODES.length];
}

// モードの間、動かしている pane を pane-header に知らせる共有の値 (setShared の鍵と中身)。
// 鍵は pane-header/logic.js の RESIZE_KEY と同じ。mod は互いを import できないので両方に書く
export const RESIZE_KEY = "resize-mode";

export function resizeState(active, back) {
  return active && back?.pane ? { pane: back.pane } : null;
}
