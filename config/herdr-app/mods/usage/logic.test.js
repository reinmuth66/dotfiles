import { test } from "node:test";
import assert from "node:assert/strict";
import { PALETTE } from "./ui.js";
import { pickAgyPool, windowView } from "./logic.js";

test("pickAgyPool: Gemini が尽きたら other、リセットを過ぎたら gemini に戻る", () => {
  const now = 1_000_000;
  const g = (h, d, hReset = now + 3600) => [
    { key: "5h", used_percentage: h, resets_at: hReset, duration: 18000 },
    { key: "7d", used_percentage: d, resets_at: now + 86400, duration: 604800 },
  ];
  assert.equal(pickAgyPool({ gemini: g(40, 80), other: [] }, now), "gemini");
  assert.equal(pickAgyPool({ gemini: g(100, 80), other: [] }, now), "other");
  assert.equal(pickAgyPool({ gemini: g(40, 100), other: [] }, now), "other");
  assert.equal(pickAgyPool({ gemini: g(100, 80, now - 1), other: [] }, now), "gemini");
  assert.equal(pickAgyPool({ gemini: [], other: [] }, now), "gemini");
});
test("windowView: 超過と色", () => {
  const w = { key: "5h", used_percentage: 95.2, resets_at: 10_000 + 2400, duration: 18000 };
  const v = windowView(w, 10_000);
  assert.equal(v.remaining, "0h40m"); // 1 時間を切っても h を出す
  assert.equal(v.percentText, "95%");
  assert.equal(windowView({ ...w, used_percentage: 4.6 }, 10_000).percentText, "5%");
  const max = windowView({ ...w, used_percentage: 99.6 }, 10_000); // 3 文字に収める
  assert.equal(max.percentText, "MAX");
  assert.equal(max.percentColor, PALETTE.red);
  assert.equal(windowView({ ...w, used_percentage: 120 }, 10_000).percentText, "MAX");
  assert.ok(Math.abs(v.elapsed - (1 - 2400 / 18000)) < 1e-9);
  assert.equal(v.barColor, PALETTE.sky); // 帯は 90% 以上でも区切りの色
  assert.equal(v.remainingArcColor, `${PALETTE.sky}40`);
  assert.equal(v.overColor, PALETTE.peach); // 95.2 - 86.7 = 8.5 ポイント
  assert.equal(v.percentColor, PALETTE.peach);
  assert.equal(windowView({ ...w, used_percentage: 10 }, 10_000).percentColor, PALETTE.sky);
  assert.equal(windowView({ ...w, key: "7d", used_percentage: 50, duration: 604800, resets_at: 10_000 + 3 * 86400 + 4 * 3600 }, 10_000).remaining, "3d04h");
  // 7d は 1 日を切っても日と時の形
  assert.equal(windowView({ ...w, key: "7d", used_percentage: 50, duration: 604800, resets_at: 10_000 + 23 * 3600 + 59 * 60 }, 10_000).remaining, "0d23h");
  assert.equal(windowView({ ...w, key: "7d", used_percentage: 50, duration: 604800, resets_at: 10_000 + 40 * 60 }, 10_000).remaining, "0d00h");
});
test("windowView: リセットの時刻を過ぎたら、次に使うまで窓の長さ全部を出す", () => {
  const w = { key: "5h", used_percentage: 95, resets_at: 100, duration: 18000 };
  const v = windowView(w, 200);
  assert.equal(v.used, 0);
  assert.equal(v.over, 0);
  assert.equal(v.overColor, null);
  assert.equal(v.remaining, "5h00m");
  assert.equal(v.elapsed, 0);
  assert.equal(windowView(w, 100).remaining, "5h00m"); // ちょうどの時刻
  assert.equal(windowView(w, 100 + 3 * 18000 + 60).remaining, "5h00m"); // 時間がたっても進まない
  assert.equal("reset" in v, false);
});
test("windowView: 7d はリセットの時刻を過ぎたら次の窓を推定し、時刻がなければ出さない", () => {
  const w = { key: "7d", used_percentage: 95, resets_at: 100, duration: 604800 };
  const v = windowView(w, 100 + 86400);
  assert.equal(v.used, 0);
  assert.equal(v.remaining, "6d00h");
  assert.ok(Math.abs(v.elapsed - 86400 / 604800) < 1e-9);
  assert.equal(windowView(w, 100 + 2 * 604800 + 86400).remaining, "6d00h"); // 窓を 2 回以上進める
  const none = windowView({ ...w, resets_at: null }, 10_000);
  assert.equal(none.remaining, null);
  assert.equal(none.elapsed, null);
});
test("windowView: 区切りごとの色、超過なし、赤の超過、h の形", () => {
  const base = { used_percentage: 10, resets_at: 10_000 + 2 * 3600 + 5 * 60, duration: 18000 };
  const v = windowView({ ...base, key: "5h" }, 10_000);
  assert.equal(v.remaining, "2h05m");
  assert.equal(v.over, 0);
  assert.equal(v.overColor, null);
  assert.equal(v.barColor, PALETTE.sky);
  assert.equal(windowView({ ...base, key: "7d" }, 10_000).barColor, PALETTE.mauve);
  assert.equal(windowView({ ...base, key: "1m" }, 10_000).barColor, PALETTE.sky);
  const red = windowView({ ...base, key: "7d", used_percentage: 80 }, 10_000); // 経過 約 58%
  assert.equal(red.overColor, PALETTE.red);
  assert.ok(red.over > 0.1);
});
test("windowView: 経過は 0 から 1、リセットの時刻がなければ窓の長さ全部、窓の長さがなければ null", () => {
  assert.equal(windowView({ key: "5h", used_percentage: 5, resets_at: 10_000 + 99_999, duration: 18000 }, 10_000).elapsed, 0);
  const waiting = windowView({ key: "5h", used_percentage: 5, resets_at: null, duration: 18000 }, 10_000);
  assert.equal(waiting.elapsed, 0);
  assert.equal(waiting.remaining, "5h00m");
  assert.equal(waiting.used, 0);
  assert.equal(waiting.over, 0);
  const none = windowView({ key: "5h", used_percentage: 5, resets_at: null }, 10_000);
  assert.equal(none.elapsed, null);
  assert.equal(none.remaining, null);
});
