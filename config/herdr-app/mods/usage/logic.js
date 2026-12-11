// 利用制限の表示の組み立て。herdr に依存しない (node --test で試す)
import { PALETTE, METRICS } from "./ui.js";

// 横の並びの寸法 (px)。2 組の間は決まった幅で、余った幅は左右の余白に等しく配る (edge はその最小)。
// サイドバーの幅は、ここから計算した usageWidth() 以上にする
// 数字の行 (使用率と残り時間。単位も含む) の文字の大きさ。帯の補足の文字 (ブランチ名、題) と同じ
const NUMBER_SIZE = 11.5;
// 数字の行の 1 文字の幅 (METRICS.cell は fontSize の文字の幅)
const numberCells = (n) => (n * METRICS.cell * NUMBER_SIZE) / METRICS.fontSize;

export const LAYOUT = {
  ring: 36, // 円 (5h の外側の輪) の直径
  ringGap: 4, // 円と数字の間
  numberSize: NUMBER_SIZE,
  percent: numberCells(3), // 使用率の欄 ("99%"。100% 以上は "MAX" と出して 3 文字に収める)
  numberGap: numberCells(METRICS.gapCells), // 使用率と残り時間の間
  remaining: numberCells(5), // 残り時間の欄 ("4h59m")
  groupGap: 8, // Claude Code の組と agy の組の間
  edge: 4, // 左右の余白の最小
  border: 1, // サイドバーの枠線 (workbench.json の border.width)
};

export const groupWidth = () => LAYOUT.ring + LAYOUT.ringGap + LAYOUT.percent + LAYOUT.numberGap + LAYOUT.remaining;

// 余白 + 組 + 間 + 組 + 余白 と、左右の枠線
export const usageWidth = () => 2 * LAYOUT.border + 2 * LAYOUT.edge + LAYOUT.groupGap + 2 * groupWidth();

// 上の枠線と円。usage の高さがこれを割ると円が切れる (数字の 2 行は円より低い)
export const usageHeight = () => LAYOUT.border + LAYOUT.ring;

export function pickAgyPool(pools, nowSec) {
  const gemini = Array.isArray(pools?.gemini) ? pools.gemini : [];
  return gemini.some((w) => windowView(w, nowSec).used >= 100) ? "other" : "gemini";
}

// statusline.sh の format_countdown と同じ形 (3d04h、2h05m、0h40m)。
// 1 日より長い窓 (7d) は、残りが 1 日を切っても日と時の形 (0d23h) で出す
function formatCountdown(secs, days) {
  const pad = (n) => String(n).padStart(2, "0");
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (days || d > 0) return `${d}d${pad(h)}h`;
  return `${h}h${pad(m)}m`;
}

// 使用率を 3 文字に収める (5%、42%、100% 以上は MAX)
const isMax = (used) => Math.round(used) >= 100;
const formatPercent = (used) => (isMax(used) ? "MAX" : `${Math.round(used)}%`);

const BASE_COLOR ={ "5h": "sky", "7d": "mauve" };

// 1 本の帯の値。used は使用率 (%)、elapsed と over は 0 から 1 の割合。
// 5h の窓は次に使ったときに始まる。リセットの時刻がない (リセット後にまだ使っていない) か過ぎていたら、
// 使用率 0、経過 0、残りは窓の長さ全部 (5h00m) で出す。agy は使っていない間も過ぎた時刻を送ってくる。
// ほかの窓 (7d) は決まった周期でリセットされるので、時刻を過ぎていたら、statusline が書き直すまで次の窓 (使用率 0) を推定して出す
export function windowView(w, nowSec) {
  const hasDuration = w.duration > 0;
  const known = hasDuration && w.resets_at != null;
  const passed = known && nowSec >= w.resets_at;
  const waiting = w.key === "5h" && hasDuration && (!known || passed);
  let left = null;
  if (waiting) left = w.duration;
  else if (passed) left = w.resets_at + w.duration * (Math.floor((nowSec - w.resets_at) / w.duration) + 1) - nowSec;
  else if (known) left = Math.floor(w.resets_at - nowSec);
  const used = waiting || passed ? 0 : Number(w.used_percentage) || 0;
  const elapsed = left == null ? null : Math.min(1, Math.max(0, 1 - left / w.duration));
  const over = elapsed == null ? 0 : Math.max(0, used / 100 - elapsed);
  const barColor = PALETTE[BASE_COLOR[w.key] ?? "sky"];
  const overColor = over > 0 ? (over < 0.1 ? PALETTE.peach : PALETTE.red) : null;
  return {
    used,
    elapsed,
    over,
    percentText: formatPercent(used),
    remaining: left == null ? null : formatCountdown(left, w.duration > 86400),
    barColor, // 帯の使用分の色。90% 以上でも区切りの色のまま
    remainingArcColor: `${barColor}40`, // 輪の残り時間の弧。使用分と見分けるため、下地より一段だけ色付く薄さ (25%)
    overColor,
    // 行の使用率。MAX は赤、超過していたら輪と同じ超過の色
    percentColor: isMax(used) ? PALETTE.red : (overColor ?? barColor),
  };
}
