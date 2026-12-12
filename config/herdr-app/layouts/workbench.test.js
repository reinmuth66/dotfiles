import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LAYOUT, usageHeight, usageWidth } from "../mods/usage/logic.js";
import { METRICS } from "../shared/ui.js";
import { ROW } from "../mods/resize-mode/logic.js";

const layout = JSON.parse(readFileSync(new URL("./workbench.json", import.meta.url), "utf8"));

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children ?? []) walk(c, out);
  return out;
}
const nodes = walk(layout);
const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));

// 窓を動かす場所は帯の一番下 (usage) だけ。帯の全体に付けると、同梱の spaces の並べ替えの
// ドラッグや、一覧のダブルクリックが窓の移動と最大化になる
test("window_drag は usage のブロックだけ", () => {
  assert.deepEqual(
    nodes.filter((n) => n.window_drag).map((n) => n.id),
    ["usage"],
  );
});

// プレビューを伸ばしても、エージェントの枠が潰れない
test("エージェントの枠に最小の幅がある", () => {
  assert.ok((byId["agent-area"].min ?? 0) >= 320);
});

// サイドバーを狭めても、usage の 2 つの円と数字が切れない。幅は usage の横の並びの寸法から決まる
test("サイドバーの最小の幅は usage の横の並びが収まる幅", () => {
  assert.equal(byId.sidebar.border.width, LAYOUT.border);
  assert.ok((byId.sidebar.min ?? 0) >= Math.ceil(usageWidth()));
});

// usage を縮めても円が切れない。初期値は下限以上
test("usage の高さの下限は円が収まる高さ", () => {
  assert.ok((byId.usage.min ?? 0) >= Math.ceil(usageHeight()));
  assert.ok(byId.usage.size.px >= byId.usage.min);
});

test("resize-mode が動かすブロックの id がある", () => {
  for (const id of ["sidebar", "usage", "spaces", "tabs", "agents", "agent-area"]) {
    assert.ok(byId[id], `${id} がない`);
  }
});

// 一覧の高さと下限は 1 行の倍数 (行が途中で切れない)。resize-mode の ROW は ui.js の METRICS.row と同じ値
test("agents の px と下限は 1 行の倍数、spaces と tabs は weight 1", () => {
  assert.equal(ROW, METRICS.row);
  assert.equal(byId.spaces.size.weight, 1);
  assert.equal(byId.spaces.min % ROW, 0);
  assert.equal(byId.tabs.size.weight, 1);
  assert.equal(byId.tabs.min % ROW, 0);
  assert.equal(byId.agents.size.px % ROW, 0);
  assert.equal(byId.agents.min % ROW, 0);
});

// pane の上端に乗せると出る並べ替えのつまみを出さない (Issue #192)
test("pane をドラッグで並べ替えない", () => {
  assert.equal(layout.movable, false);
});

test("枠の見出しは pane-header", () => {
  assert.equal(byId["agent-area"].content.pane.header.content.mod, "pane-header");
});

// mod の名前は herdr の同梱の mod (agents、spaces、files、tabs など) と被らないようにする。
// 被ると herdr は同梱の方を残し、自分の mod を <名前>-edited に退かす
test("帯の中は workbench-side (spaces、tabs、agents) と、一番下の usage の 4 つの枠", () => {
  assert.deepEqual(
    byId.sidebar.children.map((c) => [c.id, c.content?.mod, c.content?.props?.part ?? null]),
    [
      ["spaces", "workbench-side", "spaces"],
      ["tabs", "workbench-side", "tabs"],
      ["agents", "workbench-side", "agents"],
      ["usage", "usage", null],
    ],
  );
});
