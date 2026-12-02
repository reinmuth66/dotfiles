// 大きさを変えるモードの判断。herdr に依存しない (node --test で試す)

// 1 回に動かす量 (px)
// ROW: 帯の一覧とツリーの 1 行。ui.js の METRICS.row と同じ値 (mod は互いを import できない)
export const ROW = 24;
// LINE / CELL: 端末の 1 行と 1 文字。Moralerspace Neon HW (ascent 950、descent 250、幅 525 / 1000) を
// settings.json の font_size 13、terminal_line_height 1 で描いたときの大きさ
export const LINE = 15.6;
export const CELL = 6.825;

// 動かすブロックと、下限と上限、レイアウトに px の値がないときの大きさ、刻み (snap の px の倍数にそろえる)
export const LIMITS = {
  // 帯の幅を変えると、隣の pane の幅も変わるので、端末の 1 文字ずつ動かす (delta が CELL)。
  // 幅は倍数にそろえない (下限 240 が CELL の倍数でなく、そろえると縮めたときに広がる)
  sidebar: { id: "sidebar", min: 160, max: 480, fallback: 240 },
  tree: { id: "tree", min: 4 * ROW, max: 50 * ROW, fallback: 12 * ROW, snap: ROW },
};

// u / a / o / i は、focus していた pane の境目を上 / 下 / 左 / 右へ動かす (pane.resize。縦は 1 行、横は 1 文字)。
// Shift を付けた u / a / o / i は、帯の境目を上 / 下 / 左 / 右へ動かす (u/a: tree の高さを 1 行、o/i: 帯の幅を端末の 1 文字)
const PANE_MOVES = {
  u: { direction: "up", px: LINE },
  a: { direction: "down", px: LINE },
  o: { direction: "left", px: CELL },
  i: { direction: "right", px: CELL },
};
const SHIFT_MOVES = {
  u: { target: "tree", delta: ROW },
  a: { target: "tree", delta: -ROW },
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

// 今の大きさに delta を足し、下限と上限で止める。snap があれば、先に今の大きさを snap の倍数にそろえる
// (下限と上限も snap の倍数の内側に寄せるので、結果は常に snap の倍数)
export function nextSize(current, delta, min, max, snap) {
  if (!snap) return Math.min(max, Math.max(min, current + delta));
  const lo = Math.ceil(min / snap) * snap;
  const hi = Math.floor(max / snap) * snap;
  return Math.min(hi, Math.max(lo, Math.round(current / snap) * snap + delta));
}

// 帯の 3 通り: 両方 -> 一覧だけ -> ツリーだけ -> 両方
const SIDEBAR_MODES = ["both", "list", "tree"];

export function nextSidebarMode(mode) {
  const i = SIDEBAR_MODES.indexOf(mode);
  return SIDEBAR_MODES[(i + 1) % SIDEBAR_MODES.length];
}

// tree モードの間は tree を残りの高さ (weight: 1) に広げ、元の px を覚えておく。
// 他のモードに戻ったら、今 weight になっている tree を元の px (無ければ既定値) に戻す
export function treeResizePlan(mode, currentSize, savedPx) {
  const currentPx =
    typeof currentSize?.px === "number" && Number.isFinite(currentSize.px) && currentSize.px > 0
      ? currentSize.px
      : null;
  if (mode === "tree") {
    return { savePx: currentPx, resize: { weight: 1 } };
  }
  if (currentPx !== null) {
    return { savePx: null, resize: null };
  }
  const restorePx =
    typeof savedPx === "number" && Number.isFinite(savedPx) && savedPx > 0
      ? savedPx
      : LIMITS.tree.fallback;
  return { savePx: null, resize: { px: restorePx } };
}

// モードの間、動かしている pane を pane-header に知らせる共有の値 (setShared の鍵と中身)。
// 鍵は pane-header/logic.js の RESIZE_KEY と同じ。mod は互いを import できないので両方に書く
export const RESIZE_KEY = "resize-mode";

export function resizeState(active, back) {
  return active && back?.pane ? { pane: back.pane } : null;
}
