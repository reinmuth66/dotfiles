import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contextFor,
  trackAgentTimes,
  agentTime,
  nextTick,
  parentOf,
  buildGroups,
  agentTitle,
  oldestWith,
  isFocusRow,
  agentOrder,
  collectSubagents,
  activityFor,
  SUBAGENT_STALE_MS,
  stepAgent,
  stepGroup,
  focusContainers,
  attentionContainers,
  effectiveCollapsed,
  fitHeight,
  pruneHeld,
  highlightKey,
} from "./logic.js";

const ag = (address, status = "idle", extra = {}) => ({
  address,
  tab: `tab-${address}`,
  space: "s1",
  space_name: "dotfiles",
  tab_name: `tab-${address}`,
  status,
  program: { key: "claude", name: "Claude Code" },
  ...extra,
});

test("別のコンピューターの端末", () => {
  const sessions = { t1: { model: "Opus 5.5" } };
  assert.equal(contextFor("laptop/t1", sessions), null);
  assert.equal(contextFor("t1", sessions).model, "Opus 5.5");
  assert.equal(contextFor("t2", sessions), null);
});

test("trackAgentTimes と agentTime", () => {
  let recs = trackAgentTimes({}, [{ address: "t1", status: "working" }], 1000, { t1: { since: 0 } });
  assert.equal(agentTime(recs.t1, 61_000), "1m");
  recs = trackAgentTimes(recs, [{ address: "t1", status: "done" }], 192_000, {});
  assert.equal(agentTime(recs.t1, 192_000 + 3 * 60_000), "3m");
  recs = trackAgentTimes(recs, [{ address: "t1", status: "idle" }], 200_000, {});
  assert.equal(agentTime(recs.t1, 200_000 + 5 * 60_000), "5m");
  assert.equal(agentTime(undefined, 8000), null);
  assert.deepEqual(trackAgentTimes(recs, [], 0, {}), {});
});

test("trackAgentTimes: 同じ状態なら since を変えず、状態が変わると since を更新する", () => {
  let recs = trackAgentTimes({}, [{ address: "t1", status: "blocked" }], 5000, { t1: { since: 2000 } });
  recs = trackAgentTimes(recs, [{ address: "t1", status: "blocked" }], 9000, {});
  assert.equal(recs.t1.since, 2000);
  assert.equal(agentTime(recs.t1, 12_000), "0m");
  recs = trackAgentTimes(recs, [{ address: "t1", status: "working" }], 13_000, {});
  assert.deepEqual(recs.t1, { status: "working", since: 13_000 });
  // fallback がなければ now から始める
  recs = trackAgentTimes({}, [{ address: "t2", status: "done" }], 7000, {});
  assert.equal(recs.t2.since, 7000);
  assert.equal(agentTime(recs.t2, 8000), "0m");
  assert.equal(agentTime(undefined, 8000), null);
});

test("nextTick", () => {
  assert.equal(nextTick({ t1: { status: "idle", since: 0 } }, 5_400), 54_600);
  assert.equal(nextTick({ t1: { status: "done", since: 0 } }, 2 * 60 * 60_000 + 30 * 60_000), 30 * 60_000);
  assert.equal(nextTick({ t1: { status: "idle", since: 0 } }, 25 * 60 * 60_000), 23 * 60 * 60_000);
  assert.equal(nextTick({}, 0), null);
  assert.equal(nextTick({ t1: { status: "working", since: 0 } }, 5_400), 54_600); // 1 分未満でも次の分まで
  assert.equal(nextTick({ t1: { status: "working", since: 0 } }, 12 * 60_000 + 30_000), 30_000); // 分の表示になったら次の分まで
  assert.equal(nextTick({ t1: { status: "working", since: 0 }, t2: { status: "blocked", since: 0 } }, 12 * 60_000 + 30_000), 30_000);
  assert.equal(nextTick({ t1: { status: "working", since: 0 }, t2: { status: "blocked", since: 45_000 } }, 12 * 60_000 + 30_000), 15_000);
});

test("isFocusRow: focus のエージェントの行、サブエージェントは親に従う", () => {
  const focus = { space: "s1", tab: "a", pane: "p1", terminal: "t1" };
  assert.equal(isFocusRow({ kind: "agent", address: "t1" }, focus), true);
  assert.equal(isFocusRow({ kind: "sub", address: "t1" }, focus), true);
  assert.equal(isFocusRow({ kind: "agent", address: "t2" }, focus), false);
  assert.equal(isFocusRow({ kind: "agent", address: "t2" }, { ...focus, terminal: null }), false);
  assert.equal(isFocusRow({ kind: "agent", address: "t1" }, null), false);
});

test("buildGroups と agentOrder: 入力待ちが先、Idle は畳める", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked"), ag("t3", "idle")];
  const rows = buildGroups({ agents, subagents: {}, sessions: { t1: { model: "Opus 5.5" }, t2: { model: "Sonnet 5" } }, collapsed: new Set(["group:idle"]) });
  assert.deepEqual(rows.map((r) => r.key), ["group:blocked", "agent:t2", "group:working", "agent:t1", "group:idle"]);
  assert.equal(rows.at(-1).count, 1);
  assert.equal(rows.at(-1).open, false);
  assert.deepEqual(agentOrder(rows), ["t2", "t1"]);
});

test("buildGroups: サブエージェントは depth 2、エージェントのいないまとまりは出さない", () => {
  const agents = [ag("t1", "working")];
  const rows = buildGroups({ agents, subagents: { t1: [{ id: "x", type: "Explore" }] }, sessions: {}, collapsed: new Set() });
  assert.deepEqual(rows.map((r) => [r.key, r.depth]), [["group:working", 0], ["agent:t1", 1], ["sub:t1:x", 2]]);
  assert.equal(rows[1].label, "dotfiles");
  assert.equal(rows[0].open, true);
  assert.deepEqual(buildGroups({ agents: [], subagents: {}, sessions: {}, collapsed: new Set() }), []);
});

test("parentOf: 生きているエージェントを親に持つときだけ親の address", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked"), ag("t3", "idle")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t9", state: "live" },
    { address: "laptop/t4", parent: "t1", state: "live" },
  ];
  assert.equal(parentOf("t2", agents, terms), "t1");
  assert.equal(parentOf("t3", agents, terms), null); // 親がエージェントにいない
  assert.equal(parentOf("t1", agents, terms), null);
  assert.equal(parentOf("laptop/t4", agents, terms), null); // 別のコンピューター
});

test("buildGroups: 子は親の行の下に字下げで並び、自分の状態の見出しには出ず、数にも入らない", () => {
  const agents = [ag("t1", "working"), ag("t2", "idle")];
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const rows = buildGroups({ agents, terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  assert.deepEqual(rows.map((r) => [r.kind, r.key, r.depth]), [
    ["group", "group:working", 0],
    ["agent", "agent:t1", 1],
    ["agent", "agent:t2", 2],
  ]);
  assert.equal(rows[0].count, 1);
  assert.equal(rows[2].status, "idle"); // 子は自分の状態
  assert.equal(rows[1].hasChildren, true);
});

test("buildGroups: 親は、親と子孫で一番急ぐ状態のまとまりに入り、行の印は親自身の状態", () => {
  const agents = [ag("t1", "idle"), ag("t2", "working"), ag("t3", "idle"), ag("t4", "blocked")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t4", parent: "t2", state: "live" }, // 孫
  ];
  const rows = buildGroups({ agents, terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  assert.deepEqual(rows.map((r) => [r.kind, r.key]), [
    ["group", "group:blocked"],
    ["agent", "agent:t1"],
    ["agent", "agent:t2"],
    ["agent", "agent:t4"],
    ["group", "group:idle"],
    ["agent", "agent:t3"],
  ]);
  assert.equal(rows[1].status, "idle");
  const noGrandchild = buildGroups({ agents: agents.slice(0, 3), terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  assert.deepEqual(noGrandchild.filter((r) => r.kind === "group").map((r) => [r.key, r.count]), [["group:working", 1], ["group:idle", 1]]);
});

test("buildGroups: 孫は子の下、循環する parent でも止まる", () => {
  const agents = [ag("t1", "working"), ag("t2", "working"), ag("t3", "idle")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
  ];
  const rows = buildGroups({ agents, terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  assert.deepEqual(rows.filter((r) => r.kind === "agent").map((r) => [r.address, r.depth]), [["t1", 1], ["t2", 2], ["t3", 3]]);
  const loop = [
    { address: "t1", parent: "t2", state: "live" },
    { address: "t2", parent: "t1", state: "live" },
  ];
  const rows2 = buildGroups({ agents: agents.slice(0, 2), terminals: loop, subagents: {}, collapsed: new Set(), times: {} });
  assert.equal(rows2.filter((r) => r.kind === "agent").length, 2); // 循環は親なしとして扱い、両方出る
});

test("buildGroups: 親の行を畳むと子 (エージェントもサブエージェントも) を隠す", () => {
  const agents = [ag("t1", "working"), ag("t2", "idle")];
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const rows = buildGroups({ agents, terminals: terms, subagents: { t1: [{ id: "s1", type: "Explore" }] }, collapsed: new Set(["agent:t1"]), times: {} });
  assert.deepEqual(rows.map((r) => r.key), ["group:working", "agent:t1"]);
});

test("collectSubagents: 作業中の Claude Code のサブエージェントと hc run の端末", () => {
  const now = 10_000_000;
  const live = [ag("t1", "working"), ag("t2"), ag("laptop/t3")];
  const activity = {
    t1: {
      subagents: [
        { id: "a1", type: "Explore", status: "working", started_at: now },
        { id: "a2", type: "Plan", status: "done", started_at: now },
      ],
    },
    t3: { subagents: [{ id: "x", type: "Explore", status: "working", started_at: now }] }, // 別のコンピューターの t3 と結ばない
    gone: { subagents: [{ id: "y", type: "Explore", status: "working", started_at: now }] }, // agents() にない端末
  };
  const terms = [
    { address: "t9", parent: "t1", state: "live", name: "lint", argv: ["npm"] },
    { address: "t10", parent: "t2", state: "live", argv: ["pytest", "-x"] },
    { address: "t11", parent: "t2", state: "finished", argv: ["old"] },
    { address: "t12", parent: "t5", state: "live", argv: ["x"] },
  ];
  assert.deepEqual(collectSubagents(live, activity, terms, {}, now), {
    t1: [{ id: "a1", type: "Explore" }, { id: "t9", type: "lint" }],
    t2: [{ id: "t10", type: "pytest" }],
  });
  assert.deepEqual(collectSubagents(live, {}, [], {}, now), {});
});

test("collectSubagents: エージェントである子の端末は sub に入れない", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t5", parent: "t1", state: "live", name: "build" },
  ];
  assert.deepEqual(collectSubagents(agents, {}, terms, {}, 0), { t1: [{ id: "t5", type: "build" }] });
});

test("activityFor: agents() にない端末と別のコンピューターの端末は引かない", () => {
  const activity = { t1: { actions: [] }, t3: { actions: [] } };
  const live = [ag("t1"), ag("laptop/t3")];
  assert.deepEqual(activityFor("t1", activity, live), { actions: [] });
  assert.equal(activityFor("laptop/t3", activity, live), null);
  assert.equal(activityFor("t3", activity, live), null);
});

test("activityFor: セッションが変わった記録は使わない (Review Focus 4)", () => {
  const live = [ag("t1")];
  const activity = { t1: { session_id: "old", actions: [] } };
  assert.equal(activityFor("t1", activity, live, { t1: { session_id: "new" } }), null);
  assert.deepEqual(activityFor("t1", activity, live, { t1: { session_id: "old" } }), activity.t1);
  assert.deepEqual(activityFor("t1", activity, live, {}), activity.t1); // セッションが分からなければ使う
  assert.deepEqual(activityFor("t1", { t1: { actions: [] } }, live, { t1: { session_id: "new" } }), { actions: [] });
});

test("collectSubagents: 親の状態によらず、始まって 30 分までの作業中のサブエージェントを出す", () => {
  const now = 10_000_000;
  const fresh = { id: "a1", type: "agy:worker", status: "working", started_at: now - SUBAGENT_STALE_MS + 1 };
  const stale = { id: "a2", type: "Explore", status: "working", started_at: now - SUBAGENT_STALE_MS };
  const old = { id: "a3", type: "Explore", status: "working" }; // started_at のない古い記録
  const live = [ag("t1", "idle"), ag("t2", "done")];
  const activity = { t1: { subagents: [fresh, stale, old] }, t2: { subagents: [fresh] } };
  assert.deepEqual(collectSubagents(live, activity, [], {}, now), {
    t1: [{ id: "a1", type: "agy:worker" }],
    t2: [{ id: "a1", type: "agy:worker" }],
  });
});

test("collectSubagents: セッションが変わった記録のサブエージェントは出さない", () => {
  const now = 10_000_000;
  const live = [ag("t1", "working")];
  const activity = { t1: { session_id: "old", subagents: [{ id: "a1", type: "Explore", status: "working", started_at: now }] } };
  assert.deepEqual(collectSubagents(live, activity, [], { t1: { session_id: "new" } }, now), {});
});

test("stepAgent / stepGroup: 空なら null", () => {
  assert.equal(stepAgent([], null, 1), null);
  assert.equal(stepGroup([], null, 1), null);
});

test("stepAgent: 閉じたまとまりの中も数え、サブエージェントは数えない", () => {
  const agents = [ag("a1", "blocked"), ag("a2", "working")];
  const groups = buildGroups({ agents, subagents: { a1: [{ id: "sub1", type: "Explore" }] }, collapsed: new Set() });
  assert.equal(stepAgent(groups, { terminal: "a1" }, 1), "a2");
  assert.equal(stepAgent(groups, { terminal: "a2" }, 1), "a1");
  assert.equal(stepAgent(groups, { terminal: "a1" }, -1), "a2");
  assert.equal(stepAgent(groups, null, 1), "a1");
  assert.equal(stepAgent(groups, null, -1), "a2");
});

test("stepGroup: 次のまとまりの先頭", () => {
  const agents = [ag("a1", "blocked"), ag("a2", "blocked"), ag("a3", "working")];
  const groups = buildGroups({ agents, subagents: {}, collapsed: new Set() });
  assert.equal(stepGroup(groups, { terminal: "a2" }, 1), "a3");
  assert.equal(stepGroup(groups, { terminal: "a3" }, 1), "a1");
  assert.equal(stepGroup(groups, { terminal: "a1" }, -1), "a3");
  assert.equal(stepGroup(groups, null, 1), "a1");
  assert.equal(stepGroup(groups, null, -1), "a3");
});

test("agentOrder と stepAgent は子を含み、stepGroup は見出しの先頭の親だけ", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked"), ag("t3", "idle")];
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const rows = buildGroups({ agents, terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  assert.deepEqual(agentOrder(rows), ["t1", "t2", "t3"]);
  assert.equal(stepAgent(rows, { terminal: "t1" }, 1), "t2");
  assert.equal(stepGroup(rows, { terminal: "t2" }, 1), "t3");
});

test("oldestWith: 子は飛ばし、親はまとまりの状態で選ぶ", () => {
  const agents = [ag("t1", "idle"), ag("t2", "working"), ag("t3", "working")];
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const times = { t1: { status: "idle", since: 100 }, t2: { status: "working", since: 50 }, t3: { status: "working", since: 200 } };
  assert.equal(oldestWith(agents, times, "working", terms), "t1"); // t2 は子なので飛ばす。t1 は子が working なので Working
  assert.equal(oldestWith(agents, times, "idle", terms), null);
});

test("oldestWith: その状態で since が一番古いエージェント。記録の無いものは後ろ、いなければ null", () => {
  const agents = [ag("t1", "blocked"), ag("t2", "blocked"), ag("t3", "blocked"), ag("t4", "done")];
  const times = { t1: { status: "blocked", since: 300 }, t2: { status: "blocked", since: 100 } };
  assert.equal(oldestWith(agents, times, "blocked"), "t2");
  assert.equal(oldestWith(agents, {}, "blocked"), "t1"); // 全部記録なし: 今の順の先頭
  assert.equal(oldestWith(agents, times, "idle"), null);
});

test("focusContainers: 親なしはまとまりの鍵、子は外から内の順でまとまりと親たちの鍵", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked"), ag("t3", "idle")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
  ];
  const focus = { space: "s1", tab: "a", pane: "p1", terminal: "t1" };
  // まとまりは親と子孫で一番急ぐ状態 (t2 の blocked)
  assert.deepEqual(focusContainers({ agents, terminals: terms, focus }), ["group:blocked"]);
  assert.deepEqual(focusContainers({ agents, terminals: terms, focus: { ...focus, terminal: "t2" } }), ["group:blocked", "agent:t1"]);
  assert.deepEqual(focusContainers({ agents, terminals: terms, focus: { ...focus, terminal: "t3" } }), ["group:blocked", "agent:t1", "agent:t2"]);
  assert.deepEqual(focusContainers({ agents, terminals: terms, focus: { ...focus, terminal: "other" } }), []);
});

test("focusContainers: focus が null なら []", () => {
  assert.deepEqual(focusContainers({ agents: [ag("t1", "working")], focus: null }), []);
});

test("effectiveCollapsed: focus のまとまりは開き、held は閉じたまま、他はそのまま", () => {
  const collapsed = new Set(["group:working", "group:idle"]);
  const opened = effectiveCollapsed(collapsed, ["group:working"], new Set());
  assert.equal(opened.has("group:working"), false);
  assert.equal(opened.has("group:idle"), true);
  // 元の collapsed は変えない
  assert.equal(collapsed.has("group:working"), true);
  const kept = effectiveCollapsed(collapsed, ["group:working"], new Set(["group:working"]));
  assert.equal(kept.has("group:working"), true);
});

test("pruneHeld: 離れた鍵を捨てる", () => {
  const held = new Set(["group:working", "group:idle"]);
  const next = pruneHeld(held, ["group:working"]);
  assert.deepEqual([...next], ["group:working"]);
  assert.equal(held.size, 2);
});

test("highlightKey: 表に出ている focus のエージェントの行、閉じたまとまりならまとまりの行", () => {
  const agents = [ag("t1", "working")];
  const focusAgent = { space: "s1", tab: "a", pane: "p2", terminal: "t1" };
  const openRows = buildGroups({ agents, subagents: {}, collapsed: new Set() });
  assert.equal(highlightKey(openRows, focusAgent, ["group:working"]), "agent:t1");
  const groupClosed = buildGroups({ agents, subagents: {}, collapsed: new Set(["group:working"]) });
  assert.equal(highlightKey(groupClosed, focusAgent, ["group:working"]), "group:working");
  assert.equal(highlightKey(openRows, null, []), null);
});

test("buildGroups: まとまりの中を since の古い順", () => {
  const agents = [
    ag("t1", "working"),
    ag("t2", "working"),
    ag("t3", "working"),
    ag("t4", "working"),
    ag("t5", "working"),
  ];
  const times = {
    t1: { since: 3000 },
    t2: { since: 1000 },
    t4: { since: 1000 },
    // t3, t5 は since なし → 後ろに元の順で並ぶ
  };
  const rows = buildGroups({ agents, subagents: {}, collapsed: new Set(), times });
  assert.deepEqual(agentOrder(rows), ["t2", "t4", "t1", "t3", "t5"]);
});

test("attentionContainers: 入力待ちか完了の子は、親の見出しと親の行の鍵を返す", () => {
  const agents = [ag("t1", "idle"), ag("t2", "blocked"), ag("t3", "working"), ag("t4", "done")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t4", parent: "t3", state: "live" },
  ];
  assert.deepEqual(attentionContainers({ agents, terminals: terms }), ["group:blocked", "agent:t1", "group:done", "agent:t3"]);
});

test("attentionContainers: working と idle の子、親を持たないエージェントは何も返さない", () => {
  const agents = [ag("t1", "idle"), ag("t2", "working"), ag("t5", "blocked")];
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  assert.deepEqual(attentionContainers({ agents, terminals: terms }), []);
});

test("attentionContainers: 孫は一番上の親の見出しと、親たち全部の鍵", () => {
  const agents = [ag("t1", "idle"), ag("t2", "working"), ag("t3", "blocked")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
  ];
  assert.deepEqual(attentionContainers({ agents, terminals: terms }), ["group:blocked", "agent:t1", "agent:t2"]);
});

test("fitHeight: 行の数 × 1 行の高さを、下限と上限の間に収める", () => {
  assert.equal(fitHeight(3, { row: 24, min: 24, max: 480 }), 72);
  assert.equal(fitHeight(0, { row: 24, min: 24, max: 480 }), 24);
  assert.equal(fitHeight(40, { row: 24, min: 24, max: 480 }), 480);
});

test("agentTitle: 先頭の記号を落とし、既定の題は null", () => {
  const program = { name: "Claude Code", key: "claude" };
  assert.equal(agentTitle({ address: "t1", program, title: "✳ Herdr agent-list 表示仕様" }), "Herdr agent-list 表示仕様");
  assert.equal(agentTitle({ address: "t1", program, title: "✳" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "t1" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "Claude Code" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "claude" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "~/dotfiles" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "reinmuth@laptop: ~" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "" }), null);
  assert.equal(agentTitle({ address: "t1", program }), null);
});

test("buildGroups: エージェントの行は space 名、題、ブランチを持つ", () => {
  const agent = { address: "t1", status: "working", space: "s1", space_name: "dotfiles", tab: "tb1", title: "✳ Fix tree", program: { name: "Claude Code", key: "claude" } };
  const [, row] = buildGroups({ agents: [agent], subagents: {}, collapsed: new Set(), branches: { t1: "main" } });
  assert.equal(row.label, "dotfiles");
  assert.equal(row.title, "Fix tree");
  assert.equal(row.branch, "main");
  const [, bare] = buildGroups({ agents: [{ ...agent, title: "" }], subagents: {}, collapsed: new Set() });
  assert.equal(bare.title, null);
  assert.equal(bare.branch, null);
});
