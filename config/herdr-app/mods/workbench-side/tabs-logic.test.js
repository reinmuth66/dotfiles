import { test } from "node:test";
import assert from "node:assert/strict";
import { stepTab, tabRows } from "./tabs-logic.js";

test("tabRows: 今の space のタブだけ。名前が無ければ代表の pane", () => {
  const space = {
    tabs: [
      { id: "t1", active: true, status: "working" },
      { id: "t2", name: "logs", active: false, status: null },
    ],
  };
  const panes = [
    { pane: "p1", tab: "t1", terminal: "x1" },
    { pane: "p2", tab: "t1", terminal: "x2" },
    { pane: "p3", tab: "t2", terminal: "x3" },
  ];
  const rows = tabRows(space, panes, new Map([["t1", "p2"]]));
  assert.deepEqual(
    rows.map((r) => [r.tabId, r.label, r.paneId, r.active, r.status]),
    [
      ["t1", null, "p2", true, "working"],
      ["t2", "logs", "p3", false, null],
    ],
  );
});

test("tabRows: タブが無い space と、端末の無いタブ", () => {
  assert.deepEqual(tabRows({ tabs: [] }, [], new Map()), []);
  assert.deepEqual(tabRows(null, [], new Map()), []);
  assert.equal(tabRows({ tabs: [{ id: "t1", active: true }] }, [{ pane: "m1", tab: "t1" }], new Map())[0].paneId, null);
});

test("tabRows: named が false のときは自動の名前を無視して label を null にする", () => {
  const space = {
    tabs: [
      { id: "t1", name: "1", named: false, active: true, status: null },
      { id: "t2", name: "build", named: true, active: false, status: "done" },
    ],
  };
  const rows = tabRows(space, [], new Map());
  assert.deepEqual(
    rows.map((r) => [r.tabId, r.label, r.status]),
    [
      ["t1", null, null],
      ["t2", "build", "done"],
    ],
  );
});

test("stepTab: 端で回る", () => {
  const rows = [
    { tabId: "t1", active: false },
    { tabId: "t2", active: true },
  ];
  assert.equal(stepTab(rows, 1), "t1");
  assert.equal(stepTab(rows, -1), "t1");
  assert.equal(stepTab([], 1), null);
  assert.equal(stepTab([{ tabId: "t1", active: false }, { tabId: "t2", active: false }], 1), "t1");
  assert.equal(stepTab([{ tabId: "t1", active: false }, { tabId: "t2", active: false }], -1), "t2");
});
