// 利用制限の表示の組み立て。herdr に依存しない (node --test で試す)
import { PALETTE, METRICS, cells } from "./ui.js";

// 横の並びの寸法 (px)。左右の余白と 2 組の間は同じ幅で、余った幅を 3 つに均等に配る (space はその最小)。
// サイドバーの幅は、ここから計算した usageWidth() 以上にする
export const LAYOUT = {
  ring: 36, // 円 (5h の外側の輪) の直径
  ringGap: 4, // 円と数字の間
  percent: cells(3), // 使用率の欄 ("99%"。100% 以上は "MAX" と出して 3 文字に収める)
  numberGap: cells(METRICS.gapCells), // 使用率と残り時間の間
  remaining: cells(5), // 残り時間の欄 ("4h59m")
  space: 8, // 左右の余白と、Claude Code の組と agy の組の間の最小
  border: 1, // サイドバーの枠線 (workbench.json の border.width)
};

export const groupWidth = () => LAYOUT.ring + LAYOUT.ringGap + LAYOUT.percent + LAYOUT.numberGap + LAYOUT.remaining;

// 余白 + 組 + 間 + 組 + 余白 と、左右の枠線
export const usageWidth = () => 2 * LAYOUT.border + 3 * LAYOUT.space + 2 * groupWidth();

export function pickAgyPool(pools, nowSec) {
  const gemini = Array.isArray(pools?.gemini) ? pools.gemini : [];
  return gemini.some((w) => windowView(w, nowSec).used >= 100) ? "other" : "gemini";
}

// statusline.sh の format_countdown と同じ形 (3d04h、2h05m、40m)。
// 1 日より長い窓 (7d) は、残りが 1 日を切っても日と時の形 (0d23h) で出す
function formatCountdown(secs, days) {
  const pad = (n) => String(n).padStart(2, "0");
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (days || d > 0) return `${d}d${pad(h)}h`;
  if (h > 0) return `${h}h${pad(m)}m`;
  return `${m}m`;
}

// 使用率を 3 文字に収める (5%、42%、100% 以上は MAX)
const isMax = (used) => Math.round(used) >= 100;
const formatPercent = (used) => (isMax(used) ? "MAX" : `${Math.round(used)}%`);

const BASE_COLOR ={ "5h": "sky", "7d": "mauve" };

// 1 本の帯の値。used は使用率 (%)、elapsed と over は 0 から 1 の割合。
// リセットの時刻を過ぎていたら、statusline が書き直すまで次の窓 (使用率 0) を推定して出す
export function windowView(w, nowSec) {
  const known = w.resets_at != null && w.duration > 0;
  const passed = known && nowSec >= w.resets_at;
  const resetsAt = passed ? w.resets_at + w.duration * (Math.floor((nowSec - w.resets_at) / w.duration) + 1) : w.resets_at;
  const used = passed ? 0 : Number(w.used_percentage) || 0;
  const elapsed = known ? Math.min(1, Math.max(0, 1 - (resetsAt - nowSec) / w.duration)) : null;
  const over = elapsed == null ? 0 : Math.max(0, used / 100 - elapsed);
  const barColor = PALETTE[BASE_COLOR[w.key] ?? "sky"];
  const overColor = over > 0 ? (over < 0.1 ? PALETTE.peach : PALETTE.red) : null;
  return {
    used,
    elapsed,
    over,
    percentText: formatPercent(used),
    remaining: known ? formatCountdown(Math.floor(resetsAt - nowSec), w.duration > 86400) : null,
    barColor, // 帯の使用分の色。90% 以上でも区切りの色のまま
    remainingArcColor: `${barColor}40`, // 輪の残り時間の弧。使用分と見分けるため、下地より一段だけ色付く薄さ (25%)
    overColor,
    // 行の使用率。MAX は赤、超過していたら輪と同じ超過の色
    percentColor: isMax(used) ? PALETTE.red : (overColor ?? barColor),
  };
}
