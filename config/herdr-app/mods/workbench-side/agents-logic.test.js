import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contextFor,
  trackAgentTimes,
  agentTime,
  nextTick,
  parentOf,
  groupStatuses,
  buildGroups,
  agentTitle,
  oldestWith,
  isFocusRow,
  isHelpersFolded,
  agentOrder,
  visibleAgentOrder,
  collectSubagents,
  stepAgent,
  stepGroup,
  focusContainers,
  attentionContainers,
  effectiveCollapsed,
  pruneHeld,
  highlightKey,
  fitHeight,
  realAgents,
  peerChildLabel,
  topAgentOrder,
  treeSegments,
  stemBelowIcon,
} from "./agents-logic.js";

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
  const rows = buildGroups({ agents, subagents: {}, collapsed: new Set(["group:idle"]) });
  assert.deepEqual(rows.map((r) => r.key), ["group:blocked", "agent:t2", "group:working", "agent:t1", "group:idle"]);
  assert.equal(rows.at(-1).count, 1);
  assert.equal(rows.at(-1).open, false);
  assert.deepEqual(agentOrder(rows), ["t2", "t1"]);
});

test("topAgentOrder: 開いた見出しの下の親のエージェントだけを上から (子と閉じた見出しの下は数えない)", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked"), ag("t3", "idle"), ag("t4", "working")];
  const terminals = [{ address: "t4", parent: "t1", state: "live" }];
  const rows = buildGroups({ agents, terminals, subagents: {}, collapsed: new Set(["group:idle"]) });
  assert.deepEqual(topAgentOrder(rows), ["t2", "t1"]);
});

test("buildGroups: サブエージェントは depth 2、エージェントのいないまとまりは出さない", () => {
  const agents = [ag("t1", "working")];
  const rows = buildGroups({ agents, subagents: { t1: [{ id: "x", type: "Explore" }] }, collapsed: new Set() });
  assert.deepEqual(rows.map((r) => [r.key, r.depth]), [["group:working", 0], ["agent:t1", 1], ["sub:t1:x", 2]]);
  assert.equal(rows[1].label, "dotfiles");
  assert.equal(rows[0].open, true);
  assert.deepEqual(buildGroups({ agents: [], subagents: {}, collapsed: new Set() }), []);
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

test("groupStatuses: 親と子孫で一番急ぐ状態", () => {
  const agents = [ag("t1", "idle"), ag("t2", "working"), ag("t3", "blocked")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
  ];
  assert.equal(groupStatuses(agents, terms).get("t1"), "blocked");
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

test("collectSubagents: hc run の端末だけ (Claude Code のサブエージェントは出さない)", () => {
  const live = [ag("t1", "working"), ag("t2"), ag("laptop/t3")];
  const terms = [
    { address: "t9", parent: "t1", state: "live", name: "lint", argv: ["npm"] },
    { address: "t10", parent: "t2", state: "live", argv: ["pytest", "-x"] },
    { address: "t11", parent: "t2", state: "finished", argv: ["old"] },
    { address: "t12", parent: "t5", state: "live", argv: ["x"] },
  ];
  assert.deepEqual(collectSubagents(live, terms), {
    t1: [{ id: "t9", type: "lint" }],
    t2: [{ id: "t10", type: "pytest" }],
  });
  assert.deepEqual(collectSubagents(live, []), {});
});

test("collectSubagents: エージェントである子の端末は sub に入れない", () => {
  const agents = [ag("t1", "working"), ag("t2", "blocked")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t5", parent: "t1", state: "live", name: "build" },
  ];
  assert.deepEqual(collectSubagents(agents, terms), { t1: [{ id: "t5", type: "build" }] });
});

test("collectSubagents: 報告前の peer の子は出さない", () => {
  const out = collectSubagents(
    [{ address: "t1" }],
    [
      { address: "t5", parent: "t1", state: "live", name: "agy-abc123" },
      { address: "t6", parent: "t1", state: "live", name: "helper" },
      { address: "t7", parent: "t1", state: "live", name: "claude-0b2e4d" },
      { address: "t8", parent: "t1", state: "live", name: "agyle" },
    ],
  );
  assert.deepEqual(out.t1.map((s) => s.id), ["t6", "t8"]);
});

test("peerChildLabel: peer work の子は役だけ、peer ask の子は相手の名前、ほかはそのまま", () => {
  assert.equal(peerChildLabel("agy-implement-abc123"), "implement");
  assert.equal(peerChildLabel("agy-review-0b2e4d"), "review");
  assert.equal(peerChildLabel("agy-abc123"), "agy");
  assert.equal(peerChildLabel("claude-0b2e4d"), "claude");
  assert.equal(peerChildLabel("helper"), "helper");
  assert.equal(peerChildLabel("agy-notes"), "agy-notes");
  assert.equal(peerChildLabel(undefined), undefined);
});

test("collectSubagents: 役の入った peer work の子も、報告前は出さない", () => {
  const out = collectSubagents(
    [{ address: "t1" }],
    [{ address: "t5", parent: "t1", state: "live", name: "agy-review-abc123" }],
  );
  assert.deepEqual(out, {});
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

test("isHelpersFolded: blocked の子があれば常に開き、無ければ選択または既定に従う", () => {
  assert.equal(isHelpersFolded([{ status: "blocked" }], true, true), false);
  assert.equal(isHelpersFolded([{ status: "working" }], true, false), true);
  assert.equal(isHelpersFolded([{ status: "working" }], false, true), false);
  assert.equal(isHelpersFolded([{ status: "working" }], undefined, true), true);
  assert.equal(isHelpersFolded([{ status: "working" }], undefined, false), false);
});

test("visibleAgentOrder と stepAgent: 畳んだ親の子は飛ばし、開いた親の子には止まる", () => {
  const agents = [ag("t1", "working"), ag("t2", "working"), ag("t3", "working"), ag("t4", "idle"), ag("t5", "idle")];
  const terms = [
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
    { address: "t5", parent: "t4", state: "live" },
  ];
  const rows = buildGroups({ agents, terminals: terms, subagents: {}, collapsed: new Set(), times: {} });
  const folded = new Set(["t1"]);
  assert.deepEqual(visibleAgentOrder(rows, folded), ["t1", "t4", "t5"]);
  assert.equal(stepAgent(rows, { terminal: "t1" }, 1, folded), "t4");
  assert.equal(stepAgent(rows, { terminal: "t4" }, -1, folded), "t1");
  assert.equal(stepAgent(rows, { terminal: "t4" }, 1, folded), "t5");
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

test("agentTitle: 先頭の記号を落とし、既定の題は null", () => {
  const program = { name: "Claude Code", key: "claude" };
  assert.equal(agentTitle({ address: "t1", program, title: "✳ Herdr agent-list 表示仕様" }), "Herdr agent-list 表示仕様");
  assert.equal(agentTitle({ address: "t1", program, title: "✳" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "t1" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "Claude Code" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "claude" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "~/dotfiles" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "user@laptop: ~" }), null);
  assert.equal(agentTitle({ address: "t1", program, title: "" }), null);
  assert.equal(agentTitle({ address: "t1", program }), null);
});

test("buildGroups: 1 段目は space の名前、2 段目は題。branch は持たず、別のコンピューターは machine を持つ", () => {
  const groups = buildGroups({
    agents: [{ address: "srv/t3", status: "working", space_name: "gpu", title: "train" }],
    subagents: {},
    collapsed: new Set(),
    spaceNames: {},
  });
  const row = groups.flatMap((g) => g.rows ?? g).find((r) => r.kind === "agent");
  assert.equal(row.label, "gpu");
  assert.equal(row.title, "train");
  assert.equal(row.machine, "srv");
  assert.equal("branch" in row, false);

  const localAgent = {
    address: "t1",
    status: "working",
    space: "s1",
    space_name: "Downloads",
    tab: "tb1",
    title: "",
    program: { name: "Claude Code", key: "claude" },
  };
  const [, localRow] = buildGroups({ agents: [localAgent], subagents: {}, collapsed: new Set(), spaceNames: { s1: "dotfiles" } });
  assert.equal(localRow.label, "dotfiles");
  assert.equal(localRow.title, null);
  assert.equal(localRow.machine, null);
  assert.equal("branch" in localRow, false);
});

test("fitHeight: 行の数 × 1 行の高さを、下限と上限の間に収める", () => {
  assert.equal(fitHeight(3, { row: 24, min: 24, max: 480 }), 72);
  assert.equal(fitHeight(0, { row: 24, min: 24, max: 480 }), 24);
  assert.equal(fitHeight(40, { row: 24, min: 24, max: 480 }), 480);
});

test("realAgents: 状態を報告するだけの mole はエージェントにしない (Issue #193)", () => {
  const list = [
    { address: "t1", app: "claude-code" },
    { address: "t2", app: "mole" },
    { address: "t3", app: null },
  ];
  assert.deepEqual(realAgents(list).map((a) => a.address), ["t1", "t3"]);
});

test("treeSegments: 縦の線は親のアイコンの中心の真下、├ と │ は行いっぱい、└ は上半分、横の線は子のアイコンの絵の gap 手前まで", () => {
  const dim = { padLeft: 10, indent: 24, icon: 16, glyph: 16, row: 24, stroke: 2, gap: 8 };
  assert.deepEqual(treeSegments(["├"], false, dim), [
    { left: 17, top: 0, width: 2, height: 24 },
    { left: 17, top: 11, width: 9, height: 2 },
  ]);
  assert.deepEqual(treeSegments(["└"], false, dim), [
    { left: 17, top: 0, width: 2, height: 13 },
    { left: 17, top: 11, width: 9, height: 2 },
  ]);
  // 2 段目: 1 段目の "│" は縦だけ、"" は何も引かない
  assert.deepEqual(treeSegments(["│", "└"], false, dim), [
    { left: 17, top: 0, width: 2, height: 24 },
    { left: 41, top: 0, width: 2, height: 13 },
    { left: 41, top: 11, width: 9, height: 2 },
  ]);
  assert.deepEqual(treeSegments(["", "├"], false, dim).map((s) => s.left), [41, 41]);
  // 補助の行のアイコン (glyph 9) は左端を親の名前の書き出しに揃えるので、段 1 の縦の線は 34 + 4.5 - 1。
  // 段 0 は親の輪 (icon 16) の中央のまま。横の線は子のアイコンの左端 (58) の gap 手前まで
  const small = { ...dim, glyph: 9, gap: 2 };
  assert.deepEqual(treeSegments(["│", "└"], false, small), [
    { left: 17, top: 0, width: 2, height: 24 },
    { left: 37.5, top: 0, width: 2, height: 13 },
    { left: 37.5, top: 11, width: 18.5, height: 2 },
  ]);
  assert.deepEqual(treeSegments(["└"], false, small).at(-1), { left: 17, top: 11, width: 15, height: 2 });
});

test("treeSegments / stemBelowIcon: 孫を持つ行は、自分のアイコンの gap 下から行の下端まで引く", () => {
  const dim = { padLeft: 10, indent: 24, icon: 16, glyph: 16, row: 24, stroke: 2, gap: 8 };
  assert.deepEqual(treeSegments(["├"], true, dim).at(-1), { left: 41, top: 28, width: 2, height: null });
  assert.deepEqual(treeSegments(["├"], true, { ...dim, glyph: 9 }).at(-1), { left: 37.5, top: 24.5, width: 2, height: null });
  assert.deepEqual(stemBelowIcon(10, dim), { left: 17, top: 28, width: 2, height: null });
});
