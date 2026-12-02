import { test } from "node:test";
import assert from "node:assert/strict";
import { GLYPH, PALETTE } from "./ui.js";
import { headerFor, isResizeTarget } from "./logic.js";

const pane = (extra) => ({ pane: "p1", terminal: "t1", cwd: "/Users/x/dotfiles", status: null, program: { key: "shell", name: "zsh", shell: true, agent: false }, ...extra });
const claude = { key: "claude", name: "Claude Code", shell: false, agent: true };
const agy = { key: "agy", name: "agy", shell: false, agent: true };

test("エージェントの見出し", () => {
  const h = headerFor({ pane: pane({ status: "working", program: claude }), session: { model: "Opus 5.5", effort: "high", context: { used: 46600, size: 200000 } }, repoRoot: null, home: "/Users/x" });
  assert.deepEqual([h.kind, h.label, h.effort, h.tokens], ["agent", "Opus 5.5", "high", "153.4K"]);
  assert.equal(h.program, claude);
  assert.equal(h.tokensColor, PALETTE.green);
  assert.equal(h.ringColor, PALETTE.green);
  assert.ok(Math.abs(h.ring - 0.233) < 1e-9);
});
test("1M モデルでも 500K を上限に割合と残りトークン数を出す", () => {
  const h = headerFor({ pane: pane({ status: "working", program: agy }), session: { model: "Gemini 4 Neon", effort: "medium", context: { used: 250000, size: 1048576 } }, repoRoot: null, home: "/Users/x" });
  assert.deepEqual([h.kind, h.label, h.effort, h.tokens, h.ring, h.ringColor], ["agent", "Gemini 4 Neon", "medium", "250.0K", 0.5, PALETTE.peach]);
});
test("セッションのファイルがなければプログラム名と 0% の輪", () => {
  const h = headerFor({ pane: pane({ status: "idle", program: claude }), session: null, repoRoot: null, home: "/Users/x" });
  assert.deepEqual([h.label, h.effort, h.tokens, h.ring, h.ringColor], ["Claude Code", null, null, 0, null]);
});
test("シェルの見出しは paneLabel と同じ", () => {
  assert.deepEqual(headerFor({ pane: pane({ cwd: "/Users/x/dotfiles/modules" }), session: null, repoRoot: "/Users/x/dotfiles", home: "/Users/x" }), { kind: "plain", icon: GLYPH.shell, text: "dotfiles/modules" });
});
test("effort と context が null でも輪は 0 で出し、1 で止める", () => {
  const h = headerFor({ pane: pane({ program: claude }), session: { model: "Opus 5.5", effort: null, context: null }, repoRoot: null, home: "/Users/x" });
  assert.deepEqual([h.kind, h.label, h.effort, h.tokens, h.tokensColor, h.ring, h.ringColor], ["agent", "Opus 5.5", null, null, null, 0, null]);
  const full = headerFor({ pane: pane({ program: claude }), session: { model: "m", effort: "low", context: { used: 210000, size: 200000 } }, repoRoot: null, home: "/Users/x" });
  assert.deepEqual([full.ring, full.tokens, full.ringColor], [1, "0.0K", PALETTE.red]);
});
test("モデルが空ならプログラムの名前", () => {
  assert.equal(headerFor({ pane: pane({ program: claude }), session: { model: null }, repoRoot: null, home: "/Users/x" }).label, "Claude Code");
});
test("シェル以外のプログラムは名前と記号", () => {
  assert.deepEqual(headerFor({ pane: pane({ program: { key: "program", name: "yazi", shell: false, agent: false } }), session: null, repoRoot: null, home: "/Users/x" }), { kind: "plain", icon: GLYPH.yazi, text: "yazi" });
});
test("status や program.agent が無くても claude / agy ならエージェント扱い", () => {
  const h = headerFor({ pane: pane({ status: null, program: { key: "program", name: "agy", shell: false, agent: false } }), session: null, repoRoot: null, home: "/Users/x" });
  assert.equal(h.kind, "agent");
  assert.equal(h.label, "agy");
});
test("mod の枠は枠の名前", () => {
  assert.deepEqual(headerFor({ pane: { pane: "p2", terminal: null, mod: "preview", title: "preview", status: null }, session: null, repoRoot: null, home: "/Users/x" }), { kind: "plain", icon: GLYPH.shell, text: "preview" });
});
test("isResizeTarget: resize-mode が動かしている pane の見出しだけ", () => {
  assert.equal(isResizeTarget({ pane: "p1" }, "p1"), true);
  assert.equal(isResizeTarget({ pane: "p1" }, "p2"), false);
  assert.equal(isResizeTarget(null, "p1"), false);
  assert.equal(isResizeTarget({}, undefined), false);
});
