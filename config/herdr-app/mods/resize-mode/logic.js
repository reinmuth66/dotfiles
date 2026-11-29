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

// 押したキーを、境目の動き、モードを抜けること ("exit")、モードを畳んでキーを素通しにすること
// ("collapse") に変える。関係ないキーは null
export function keyToMove(key, modifiers = {}) {
  if (modifiers.control || modifiers.alt || modifiers.platform) return "collapse";
  if (key === "enter" || key === "escape") return "exit";
  const k = typeof key === "string" ? key.toLowerCase() : key;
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
