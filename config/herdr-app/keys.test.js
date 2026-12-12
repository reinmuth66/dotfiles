import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const keys = JSON.parse(
  readFileSync(new URL("./keys.json", import.meta.url), "utf8"),
);
const global = keys.global ?? {};
const terminal = keys.terminal ?? {};

const expected = {
  // pane の向きは ijkl (i 上、k 下、j 左、l 右)。workbench-side の移動は y 上、h 下。
  // workbench-side: 修飾なしが tabs、shift が spaces、ctrl を足すと並べ替え。
  // alt が agents、alt-shift が状態の見出し、alt-u/i/o/p が状態ごとに一番古いものへ飛ぶ
  "cmd-j": "pane.go:left", "cmd-k": "pane.go:down", "cmd-i": "pane.go:up", "cmd-l": "pane.go:right",
  "cmd-ctrl-j": "pane.swap:left", "cmd-ctrl-k": "pane.swap:down", "cmd-ctrl-i": "pane.swap:up", "cmd-ctrl-l": "pane.swap:right",
  "cmd-d": "pane.split:right", "cmd-shift-d": "pane.split:down", "cmd-shift-w": "pane.close", "cmd-shift-enter": "pane.zoom",
  "cmd-h": "workbench-side.tabs-next", "cmd-y": "workbench-side.tabs-prev",
  "cmd-shift-h": "workbench-side.spaces-next", "cmd-shift-y": "workbench-side.spaces-prev",
  "cmd-ctrl-h": "workbench-side.tabs-move-down", "cmd-ctrl-y": "workbench-side.tabs-move-up",
  "cmd-ctrl-shift-h": "workbench-side.spaces-move-down", "cmd-ctrl-shift-y": "workbench-side.spaces-move-up",
  "cmd-alt-h": "workbench-side.agents-next", "cmd-alt-y": "workbench-side.agents-prev",
  "cmd-alt-shift-h": "workbench-side.agents-next-group", "cmd-alt-shift-y": "workbench-side.agents-prev-group",
  "cmd-alt-u": "workbench-side.agents-jump-blocked", "cmd-alt-i": "workbench-side.agents-jump-done",
  "cmd-alt-o": "workbench-side.agents-jump-working", "cmd-alt-p": "workbench-side.agents-jump-idle",
  "cmd-t": "tab.new", "cmd-w": "tab.close", "cmd-n": "mod.open:space-picker", "f2": "tab.rename", "shift-f2": "space.rename",
  "cmd-b": "layout.toggle:sidebar",
  "cmd-r": "resize-mode.toggle", "cmd-e": "layout.switch",
  "cmd-p": "mod.open:picker", "cmd-shift-p": "app.palette", "cmd-,": "app.settings", "cmd-/": "app.help",
  "cmd-=": "app.zoom_in", "cmd--": "app.zoom_out", "cmd-0": "app.zoom_reset", "cmd-q": "app.quit", "cmd-m": "window.minimize",
};

const digits = Object.fromEntries(
  Array.from({ length: 9 }, (_, i) => [`cmd-${i + 1}`, `tab.select:${i + 1}`]),
);

// cmd-shift-3/4/5 は macOS のスクリーンショットのキーだが、modules/system-defaults.nix が cmd-shift-F3/F4/F5 に移している
const shiftDigits = Object.fromEntries(
  Array.from({ length: 9 }, (_, i) => [`cmd-shift-${i + 1}`, `space.select:${i + 1}`]),
);

// cmd-alt-<数字> は agents の上から n 番目の親のエージェント (Issue #214)
const altDigits = Object.fromEntries(
  Array.from({ length: 9 }, (_, i) => [`cmd-alt-${i + 1}`, `workbench-side.agents-select-${i + 1}`]),
);

const macOSReserved = [
  "cmd-ctrl-f",
  "cmd-ctrl-q",
  "cmd-ctrl-space",
  "cmd-shift-f3",
  "cmd-shift-f4",
  "cmd-shift-f5",
  "cmd-alt-d",
  "cmd-alt-esc",
  "cmd-space",
  "cmd-tab",
];

const expectedTerminal = {
  "cmd-f": "terminal.search",
  "cmd-a": "terminal.select_all",
  "cmd-c": "terminal.copy",
  "cmd-v": "terminal.paste",
  "ctrl-v": "terminal.paste_image",
  "alt-left": "send:\u001bb",
  "alt-right": "send:\u001bf",
  "alt-backspace": "send:\u0017",
  "cmd-left": "send:\u0001",
  "cmd-right": "send:\u0005",
  "cmd-backspace": "send:\u0015",
};

test("cmd-1 から cmd-9 でタブを選ぶ", () => {
  for (let i = 1; i <= 9; i++) {
    assert.equal(global[`cmd-${i}`], `tab.select:${i}`, `cmd-${i}`);
  }
});

test("cmd-shift-1 から cmd-shift-9 で space を選ぶ", () => {
  for (let i = 1; i <= 9; i++) {
    assert.equal(global[`cmd-shift-${i}`], `space.select:${i}`, `cmd-shift-${i}`);
  }
});

test("cmd-alt-1 から cmd-alt-9 で agents の親のエージェントを選ぶ", () => {
  for (let i = 1; i <= 9; i++) {
    assert.equal(global[`cmd-alt-${i}`], `workbench-side.agents-select-${i}`, `cmd-alt-${i}`);
  }
});

test("global は決めた表と cmd-1〜9、cmd-shift-1〜9、cmd-alt-1〜9 だけ", () => {
  assert.deepEqual(global, { ...expected, ...digits, ...shiftDigits, ...altDigits });
});

test("global のキーは cmd を含むか F キー", () => {
  for (const key of Object.keys(global)) {
    assert.ok(
      /(^|-)cmd-/.test(key) || /^(shift-)?f\d+$/.test(key),
      `unexpected key: ${key}`,
    );
  }
});

test("macOS のキーを使わない", () => {
  for (const key of macOSReserved) {
    assert.equal(key in global, false, `reserved macOS key used: ${key}`);
  }
});

test("1 つの動きに 2 つのキーを付けない", () => {
  const values = Object.values(global);
  assert.equal(new Set(values).size, values.length);
});

test("terminal の節は変えない", () => {
  assert.deepEqual(terminal, expectedTerminal);
});
