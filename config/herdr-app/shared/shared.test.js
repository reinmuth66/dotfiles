import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  GLYPH,
  METRICS,
  PROCESS_ICONS,
  STATUS,
  PALETTE,
  mostUrgent,
  contextPercent,
  contextColor,
  tokensToCompact,
  formatTokens,
  formatDuration,
  arcSteps,
  agentIconSpec,
  paneLabel,
  spaceLabel,
  isRemoteSpace,
  isRemoteAddress,
} from "./ui.js";

test("GLYPH と STATUS の番号は glyphnames.json の値", () => {
  assert.equal(GLYPH.space.codePointAt(0), 0xf0a73);
  assert.equal(GLYPH.shell.codePointAt(0), 0xe795);
  assert.equal(GLYPH.rootOpen.codePointAt(0), 0xf0dcf);
  assert.equal(GLYPH.diffIgnored.codePointAt(0), 0xf474);
  assert.equal(GLYPH.cloudOff.codePointAt(0), 0xf0164);
  assert.equal(GLYPH.arrowUp.codePointAt(0), 0xf431);
  assert.equal(GLYPH.arrowDown.codePointAt(0), 0xf433);
  assert.equal(GLYPH.stack.codePointAt(0), 0xf51e);
  assert.equal(GLYPH.commit.codePointAt(0), 0xf417);
  assert.equal(STATUS.working.glyph.codePointAt(0), 0xf07c3);
  assert.equal(PROCESS_ICONS.yazi, GLYPH.yazi);
});
test("mostUrgent", () => {
  assert.equal(mostUrgent(["working", "blocked", "done"]), "blocked");
  assert.equal(mostUrgent(["idle", null]), "idle");
  assert.equal(mostUrgent([]), null);
});
test("contextColor と formatTokens", () => {
  assert.equal(contextColor(49.9), PALETTE.green);
  assert.equal(contextColor(50), PALETTE.peach);
  assert.equal(contextColor(80), PALETTE.red);
  assert.equal(contextPercent({ used: 250000, size: 1000000 }), 50);
  assert.equal(contextPercent({ used: 100000, size: 200000 }), 50);
  assert.equal(tokensToCompact({ used: 150000, size: 1000000 }), 350000);
  assert.equal(tokensToCompact({ used: 46600, size: 200000 }), 153400);
  assert.equal(formatTokens(123456), "123.4K");
  assert.equal(tokensToCompact({ used: 510000, size: 1000000 }), 0);
  assert.equal(tokensToCompact({ used: 210000, size: 200000 }), 0);
});
test("formatDuration", () => {
  assert.equal(formatDuration(42_000), "0m");
  assert.equal(formatDuration(192_000), "3m");
  assert.equal(formatDuration(12 * 60_000 + 5_000), "12m");
  assert.equal(formatDuration(60 * 60_000 - 1000), "59m");
  assert.equal(formatDuration(60 * 60_000), "1h");
  assert.equal(formatDuration(125 * 60_000), "2h");
  assert.equal(formatDuration(24 * 60 * 60_000 - 1), "23h");
  assert.equal(formatDuration(50 * 60 * 60_000), "2d");
});
test("arcSteps", () => {
  assert.equal(arcSteps(0, 0, 22, 2), null);
  const full = arcSteps(0, 1, 22, 2);
  assert.equal(full.r, 10);
  assert.equal(full.closed, true);
  assert.equal(full.curves.length, 8);
  assert.deepEqual(full.start, [11, 1]);
  assert.deepEqual(full.curves.at(-1).to.map(Math.round), [11, 1]);
  // 一部の弧は、外周 (半径 11) を時計回り、内周 (半径 9) を逆に回る帯の輪郭。中心 (11, 11)
  const half = arcSteps(0, 0.5, 22, 2);
  assert.equal(half.closed, false);
  assert.equal(half.outer.curves.length, 4);
  assert.deepEqual(half.outer.start, [11, 0]);
  assert.deepEqual(half.outer.curves.at(-1).to.map(Math.round), [11, 22]);
  assert.equal(half.inner.curves.length, 4);
  assert.deepEqual(half.inner.start.map(Math.round), [11, 20]);
  assert.deepEqual(half.inner.curves.at(-1).to.map(Math.round), [11, 2]);
  // 内周の制御点も円の上を逆向きに進む (3 時の付近で x が 20 に近い)
  assert.ok(half.inner.curves[1].to[0] > 19.9);
});
test("arcSteps: 線の太さより短い弧も、両端が中心を向く", () => {
  const tiny = arcSteps(0, 0.01, 36, 2.5);
  const [ox, oy] = tiny.outer.start;
  const [ix, iy] = tiny.inner.curves.at(-1).to;
  assert.ok(Math.abs(ox - 18) < 1e-9 && Math.abs(ix - 18) < 1e-9); // 始端は 12 時の真上で縦にまっすぐ
  assert.ok(Math.abs(oy - 0) < 1e-9 && Math.abs(iy - 2.5) < 1e-9);
  const [ex, ey] = tiny.outer.curves.at(-1).to;
  const [jx, jy] = tiny.inner.start;
  // 終端の 2 点は中心 (18, 18) から同じ向きにある
  assert.ok(Math.abs(Math.atan2(ex - 18, 18 - ey) - Math.atan2(jx - 18, 18 - jy)) < 1e-9);
});
test("agentIconSpec", () => {
  assert.deepEqual(agentIconSpec({ key: "claude", icon: "icons/claude.svg" }), {
    src: "icons/claude.svg",
    tint: false,
    color: null,
    size: METRICS.claudeIcon,
  });
  assert.deepEqual(agentIconSpec({ key: "agy" }, "Gemini 4 Neon"), {
    src: "icons/antigravity.svg",
    tint: false,
    color: null,
    size: METRICS.agentIcon,
  });
  assert.deepEqual(agentIconSpec({ key: "agy" }, "Claude Opus 4.6"), {
    src: "icons/claude.svg",
    tint: true,
    color: PALETTE.blue,
    size: METRICS.claudeIcon,
  });
  assert.deepEqual(agentIconSpec({ key: "program", name: "agy" }, "Sonnet 4.5"), {
    src: "icons/claude.svg",
    tint: true,
    color: PALETTE.blue,
    size: METRICS.claudeIcon,
  });
  assert.deepEqual(agentIconSpec({ key: "codex", icon: "icons/codex.svg", tint: true, color: "#fff" }), {
    src: "icons/codex.svg",
    tint: true,
    color: "#fff",
    size: METRICS.agentIcon,
  });
  assert.equal(agentIconSpec({ key: "unknown", icon: null }), null);
  assert.equal(agentIconSpec(null), null);
});
test("paneLabel", () => {
  const home = "/Users/x";
  assert.deepEqual(paneLabel({ programKey: "program", processName: "yazi", shell: false, cwd: "/a", repoRoot: null, home }), { icon: GLYPH.yazi, text: "yazi" });
  assert.deepEqual(paneLabel({ programKey: "shell", processName: "zsh", shell: true, cwd: "/Users/x/dotfiles/modules", repoRoot: "/Users/x/dotfiles", home }), { icon: GLYPH.shell, text: "dotfiles/modules" });
  assert.deepEqual(paneLabel({ programKey: "shell", processName: "zsh", shell: true, cwd: "/Users/x/Downloads", repoRoot: null, home }), { icon: GLYPH.shell, text: "Downloads" });
  assert.equal(paneLabel({ programKey: "shell", processName: "zsh", shell: true, cwd: home, repoRoot: null, home }).text, "~");
  assert.equal(paneLabel({ programKey: "program", processName: "htop", shell: false, cwd: null, repoRoot: null, home }).icon, GLYPH.shell);
});
test("spaceLabel: 名前を付けた space は name、それ以外は space のフォルダ (Issue #189)", () => {
  const home = "/Users/x";
  assert.equal(spaceLabel({ named: true, name: "work", folder: "/Users/x/dotfiles", machine: null }, home), "work");
  assert.equal(spaceLabel({ named: false, name: "Downloads", folder: "/Users/x/dotfiles/", machine: null }, home), "dotfiles");
  assert.equal(spaceLabel({ named: false, name: "dotfiles", folder: "/Users/x", machine: null }, home), "~");
  assert.equal(spaceLabel({ named: false, name: "dotfiles", folder: "", machine: "laptop" }, home), "~");
  assert.equal(spaceLabel({ named: false, name: "x", folder: "/Users/x", machine: "laptop" }, home), "x");
  assert.equal(spaceLabel({ named: false, name: "/", folder: "/", machine: null }, home), "/");
});
test("別のコンピューターの判断", () => {
  // Review Focus 6
  assert.equal(isRemoteSpace({ machine: null }), false);
  assert.equal(isRemoteSpace({ machine: "laptop" }), true);
  assert.equal(isRemoteAddress("t1"), false);
  assert.equal(isRemoteAddress("laptop/t1"), true);
});
// mod は自分のフォルダの外を import できないので、正本を写して使う。写しがずれていないこと
test("ui.js と data.js の写しは正本と同じ", () => {
  for (const name of ["ui.js", "data.js"]) {
    const original = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
    for (const mod of readdirSync(new URL("../mods/", import.meta.url))) {
      const copy = new URL(`../mods/${mod}/${name}`, import.meta.url);
      if (existsSync(copy)) assert.equal(readFileSync(copy, "utf8"), original, `mods/${mod}/${name}`);
    }
  }
});
