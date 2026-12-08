import { test } from "node:test";
import assert from "node:assert/strict";
import { nestSpaces, buildRows, isFocusRow, stepTab, stepSpace, moveTarget, highlightKey } from "./logic.js";

const sp = (id, tabs, extra = {}) => ({ id, name: id, folder: `/r/${id}`, status: null, tabs, ...extra });
const tab = (id, extra = {}) => ({ id, name: id, named: false, status: null, working_since: null, changed_at: null, ...extra });

test("nestSpaces: worktree は元の space の下", () => {
  const spaces = [sp("wt", []), sp("main", []), sp("other", [])];
  const repos = { wt: { top: "/w/feat", common: "/r/main/.git" }, main: { top: "/r/main", common: "/r/main/.git" }, other: null };
  assert.deepEqual(
    nestSpaces(spaces, repos).map((n) => [n.space.id, n.depth]),
    [
      ["main", 0],
      ["wt", 1],
      ["other", 0],
    ],
  );
});

test("nestSpaces: 元の space がなければ depth 0 のまま", () => {
  const spaces = [sp("wt", [])];
  const repos = { wt: { top: "/w/feat", common: "/r/gone/.git" } };
  assert.deepEqual(
    nestSpaces(spaces, repos).map((n) => [n.space.id, n.depth]),
    [["wt", 0]],
  );
});

test("nestSpaces: 別のコンピューターの space は入れ子にしない", () => {
  const spaces = [sp("main", []), sp("laptop/wt", [], { machine: "laptop" })];
  const repos = { main: { top: "/r/main", common: "/r/main/.git" }, "laptop/wt": { top: "/w/feat", common: "/r/main/.git" } };
  assert.deepEqual(
    nestSpaces(spaces, repos).map((n) => n.depth),
    [0, 0],
  );
});

test("buildRows: tab の行はエージェントの tab でも tab の行で、状態も model もサブエージェントも持たない", () => {
  const nested = [{ space: { id: "s1", name: "dotfiles", folder: "/r/dotfiles", tabs: [{ id: "tb1", named: false }, { id: "tb2", named: true, name: "logs" }] }, depth: 0 }];
  const panes = [{ pane: "p1", tab: "tb1" }, { pane: "p2", tab: "tb1" }, { pane: "p3", tab: "tb2" }];
  const rows = buildRows({ nested, panes, activePanes: new Map([["tb1", "p2"]]) });
  assert.deepEqual(rows, [
    { key: "space:s1", kind: "space", depth: 0, label: "dotfiles", spaceId: "s1" },
    { key: "tab:tb1", kind: "tab", depth: 1, label: null, paneId: "p2", tabId: "tb1", spaceId: "s1" },
    { key: "tab:tb2", kind: "tab", depth: 1, label: "logs", paneId: "p3", tabId: "tb2", spaceId: "s1" },
  ]);
});

test("buildRows: worktree は字下げ、activePanes が無ければ並びの最初の pane", () => {
  const nested = [
    { space: sp("s1", [tab("tb1")]), depth: 0 },
    { space: sp("s2", [tab("tb2")]), depth: 1 },
  ];
  const panes = [{ pane: "p1", tab: "tb1" }, { pane: "p2", tab: "tb1" }];
  const rows = buildRows({ nested, panes, activePanes: new Map([["tb1", "gone"]]) });
  assert.deepEqual(rows, [
    { key: "space:s1", kind: "space", depth: 0, label: "s1", spaceId: "s1" },
    { key: "tab:tb1", kind: "tab", depth: 1, label: null, paneId: "p1", tabId: "tb1", spaceId: "s1" },
    { key: "space:s2", kind: "space", depth: 1, label: "s2", spaceId: "s2" },
    { key: "tab:tb2", kind: "tab", depth: 2, label: null, paneId: null, tabId: "tb2", spaceId: "s2" },
  ]);
});

test("buildRows: 名前を付けていない space は、端末の今の場所 (name) ではなく space のフォルダで出す (Issue #189)", () => {
  const nested = [{ space: sp("s1", [], { name: "Downloads", folder: "/r/dotfiles" }), depth: 0 }];
  assert.equal(buildRows({ nested, home: "/h" })[0].label, "dotfiles");
});

test("isFocusRow: focus のタブと space だけ", () => {
  const focus = { space: "s1", tab: "a", pane: "p1", terminal: "t1" };
  assert.equal(isFocusRow({ kind: "space", spaceId: "s1" }, focus), true);
  assert.equal(isFocusRow({ kind: "space", spaceId: "s2" }, focus), false);
  assert.equal(isFocusRow({ kind: "tab", tabId: "a" }, focus), true);
  assert.equal(isFocusRow({ kind: "tab", tabId: "b" }, focus), false);
  assert.equal(isFocusRow({ kind: "space", spaceId: "s1" }, null), false);
});

test("stepTab: 同じ space の中で回る", () => {
  const nested = [{ space: sp("s1", [tab("t1"), tab("t2")]), depth: 0 }];
  const focus = { space: "s1", tab: "t2", pane: "p2", terminal: null };
  assert.equal(stepTab(nested, focus, 1), "t1");
  assert.equal(stepTab(nested, focus, -1), "t1");
});

test("stepTab: focus が並びに無いと先頭 / 末尾", () => {
  const nested = [
    { space: sp("s1", [tab("t1"), tab("t2")]), depth: 0 },
    { space: sp("s2", [tab("t3"), tab("t4")]), depth: 0 },
  ];
  assert.equal(stepTab(nested, null, 1), "t1");
  assert.equal(stepTab(nested, null, -1), "t4");
  assert.equal(stepTab(nested, { space: "gone", tab: "x" }, 1), "t1");
  assert.equal(stepTab(nested, { space: "gone", tab: "x" }, -1), "t4");
});

test("stepTab / stepSpace: 空なら null", () => {
  assert.equal(stepTab([], null, 1), null);
  assert.equal(stepTab([{ space: sp("s1", []), depth: 0 }], null, 1), null);
  assert.equal(stepSpace([], null, 1), null);
});

test("stepSpace: 端で回る", () => {
  const nested = [
    { space: sp("s1", []), depth: 0 },
    { space: sp("s2", []), depth: 0 },
    { space: sp("s3", []), depth: 0 },
  ];
  assert.equal(stepSpace(nested, { space: "s3" }, 1), "s1");
  assert.equal(stepSpace(nested, { space: "s1" }, -1), "s3");
  assert.equal(stepSpace(nested, null, 1), "s1");
  assert.equal(stepSpace(nested, null, -1), "s3");
});

test("moveTarget: tab は by、space は index で回る", () => {
  const nested = [
    { space: sp("s1", [tab("t1")], { index: 1 }), depth: 0 },
    { space: sp("s2", [tab("t2")], { index: 2 }), depth: 0 },
    { space: sp("s3", [tab("t3")], { index: 3 }), depth: 0 },
  ];
  assert.deepEqual(moveTarget(nested, { space: "s1", tab: "t1" }, 1, "tab"), { command: "tab.move", args: { id: "t1", by: 1 } });
  assert.deepEqual(moveTarget(nested, { space: "s3", tab: "t3" }, 1, "space"), { command: "space.move", args: { id: "s3", index: 1 } });
  assert.deepEqual(moveTarget(nested, { space: "s1", tab: "t1" }, -1, "space"), { command: "space.move", args: { id: "s1", index: 3 } });
});

test("moveTarget: 別のコンピューターの space をまたぐと null", () => {
  const nested = [
    { space: sp("s1", [], { index: 1 }), depth: 0 },
    { space: sp("s2", [], { index: 2 }), depth: 0 },
    { space: sp("laptop/s3", [], { index: 3, machine: "laptop" }), depth: 0 },
  ];
  assert.equal(moveTarget(nested, { space: "s2" }, 1, "space"), null);
  assert.equal(moveTarget(nested, { space: "s1" }, -1, "space"), null);
  assert.deepEqual(moveTarget(nested, { space: "s1" }, 1, "space"), { command: "space.move", args: { id: "s1", index: 2 } });
  assert.equal(moveTarget(nested, { space: "laptop/s3" }, -1, "space"), null);
});

test("moveTarget: worktree で表示順と herdr の並びが違っても space.index の順で動く", () => {
  const nested = [
    { space: sp("A", [], { index: 1 }), depth: 0 },
    { space: sp("C", [], { index: 3 }), depth: 1 },
    { space: sp("B", [], { index: 2 }), depth: 0 },
  ];
  assert.deepEqual(moveTarget(nested, { space: "C" }, -1, "space"), { command: "space.move", args: { id: "C", index: 2 } });
  assert.deepEqual(moveTarget(nested, { space: "C" }, 1, "space"), { command: "space.move", args: { id: "C", index: 1 } });
});

test("moveTarget: herdr の並びで隣が remote なら null、remote が間にあっても端は同じコンピューターの最大で回る", () => {
  const nested = [
    { space: sp("A", [], { index: 1 }), depth: 0 },
    { space: sp("C", [], { index: 3 }), depth: 1 },
    { space: sp("laptop/R", [], { index: 2, machine: "laptop" }), depth: 0 },
  ];
  // 表示は [A, C, R] だが herdr の並びは [A(1), R(2), C(3)]
  assert.equal(moveTarget(nested, { space: "A" }, 1, "space"), null);
  assert.equal(moveTarget(nested, { space: "C" }, -1, "space"), null);
  assert.deepEqual(moveTarget(nested, { space: "A" }, -1, "space"), { command: "space.move", args: { id: "A", index: 3 } });
  assert.deepEqual(moveTarget(nested, { space: "C" }, 1, "space"), { command: "space.move", args: { id: "C", index: 1 } });
});

test("highlightKey: focus の tab の行、無ければ null", () => {
  const rows = [{ key: "space:s1", kind: "space", spaceId: "s1" }, { key: "tab:tb1", kind: "tab", tabId: "tb1", spaceId: "s1" }];
  assert.equal(highlightKey(rows, { space: "s1", tab: "tb1" }), "tab:tb1");
  assert.equal(highlightKey(rows, { space: "s1", tab: "tb9" }), null);
  assert.equal(highlightKey(rows, null), null);
});
