// 大きさを変えるモードの判断。herdr に依存しない (node --test で試す)

// 1 回に動かす量 (px)
// ROW: 帯の一覧の 1 行。ui.js の METRICS.row と同じ値 (mod は互いを import できない)
export const ROW = 24;
// LINE / CELL: 端末の 1 行と 1 文字。Moralerspace Neon HW (ascent 950、descent 250、幅 525 / 1000) を
// settings.json の font_size 13、terminal_line_height 1 で描いたときの大きさ
export const LINE = 15.6;
export const CELL = 6.825;

// 動かすブロックと、下限と上限、レイアウトに px の値がないときの大きさ
export const LIMITS = {
  // 帯の幅を変えると、隣の pane の幅も変わるので、端末の 1 文字ずつ動かす (delta が CELL)。
  // 幅は倍数にそろえない (下限 210 が CELL の倍数でなく、そろえると縮めたときに広がる)
  sidebar: { id: "sidebar", min: 160, max: 480, fallback: 210 },
};

// u / a / o / i は、focus していた pane の境目を上 / 下 / 左 / 右へ動かす (pane.resize。縦は 1 行、横は 1 文字)。
// Shift を付けた o / i は、帯の幅を端末の 1 文字ずつ狭める / 広げる
const PANE_MOVES = {
  u: { direction: "up", px: LINE },
  a: { direction: "down", px: LINE },
  o: { direction: "left", px: CELL },
  i: { direction: "right", px: CELL },
};
const SHIFT_MOVES = {
  o: { target: "sidebar", delta: -CELL },
  i: { target: "sidebar", delta: CELL },
};

// 押したキーを、境目の動きか、何もせずに止めること ("swallow") に変える。関係ないキーは null。
// モードを抜けるのは cmd-r (global の resize-mode.toggle) だけ。cmd-r は素通しにして (null) toggle に届ける。
// ほかの修飾キー付きのキー (cmd-l の pane.go など) は止めて、モードの間は効かせない
export function keyToMove(key, modifiers = {}) {
  const k = typeof key === "string" ? key.toLowerCase() : key;
  if (modifiers.platform && !modifiers.control && !modifiers.alt && !modifiers.shift && k === "r") return null;
  if (modifiers.control || modifiers.alt || modifiers.platform) return "swallow";
  if (modifiers.shift) return Object.hasOwn(SHIFT_MOVES, k) ? { ...SHIFT_MOVES[k] } : null;
  return Object.hasOwn(PANE_MOVES, k) ? { target: "pane", ...PANE_MOVES[k] } : null;
}

// 今の大きさに delta を足し、下限と上限で止める
export function nextSize(current, delta, min, max) {
  return Math.min(max, Math.max(min, current + delta));
}

// モードの間、動かしている pane を pane-header に知らせる共有の値 (setShared の鍵と中身)。
// 鍵は pane-header/logic.js の RESIZE_KEY と同じ。mod は互いを import できないので両方に書く
export const RESIZE_KEY = "resize-mode";

export function resizeState(active, back) {
  return active && back?.pane ? { pane: back.pane } : null;
}
