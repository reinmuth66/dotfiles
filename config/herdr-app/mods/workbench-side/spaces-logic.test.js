import { test } from "node:test";
import assert from "node:assert/strict";
import { agentsShown, buildSpaceRows, gitFor, moveSpace, stepSpace } from "./spaces-logic.js";

const a = { id: "a", name: "dotfiles", machine: null, active: false, g: { name: "dotfiles", branch: "main", ahead: 0, behind: 0, repo: "r1", linked: false }, tree: false };
const aw = { id: "aw", name: "fix-herdr", machine: null, active: false, g: { name: "dotfiles", branch: "fix/herdr", ahead: 2, behind: 0, repo: "r1", linked: true }, tree: true };
const b = { id: "b", name: "~", machine: null, active: false, g: null, tree: false };
const r = { id: "r", name: "gpu", machine: "srv", active: false, g: { name: "gpu", branch: "main", ahead: 0, behind: 0, repo: "r9", linked: false }, tree: false };

test("buildSpaceRows: worktree は元の space の下の branch の行になり、git の外は git が null", () => {
  const rows = buildSpaceRows([a, aw, b], []);
  assert.deepEqual(
    rows.map((x) => [x.kind, x.spaceId]),
    [["space", "a"], ["worktree", "aw"], ["space", "b"]],
  );
  assert.deepEqual(rows[0].git, { branch: "main", ahead: 0, behind: 0 });
  assert.equal(rows[1].parentId, "a");
  assert.equal(rows[2].git, null);
});

test("buildSpaceRows: 別のコンピューターがあるときだけ見出しを出す (つながっていなくても space を出す)", () => {
  assert.equal(buildSpaceRows([a, b], []).some((x) => x.kind === "machine"), false);
  const rows = buildSpaceRows([a, r], [{ name: "srv", connected: false }]);
  assert.deepEqual(
    rows.map((x) => x.kind),
    ["machine", "space", "machine", "space"],
  );
  assert.deepEqual(rows[2], { kind: "machine", machine: "srv", connected: false });
});

test("buildSpaceRows: 元の space が無い worktree は、ふつうの space の行", () => {
  const lone = { ...aw, tree: false };
  assert.equal(buildSpaceRows([lone], [])[0].kind, "space");
});

test("buildSpaceRows: detached と upstream 無し", () => {
  const d = { ...a, g: { ...a.g, branch: null } };
  assert.equal(buildSpaceRows([d], [])[0].git.branch, "detached");
});

test("stepSpace: worktree の行にも止まり、端で回る", () => {
  const rows = buildSpaceRows([{ ...a, active: true }, aw, b], []);
  assert.equal(stepSpace(rows, 1), "aw");
  assert.equal(stepSpace(rows, -1), "b");
});

test("moveSpace: 元の space は worktree ごと隣のまとまりを越える。worktree では何もしない。コンピューターを越えない", () => {
  const order = [{ id: "a", machine: null }, { id: "aw", machine: null }, { id: "b", machine: null }];
  assert.deepEqual(moveSpace(buildSpaceRows([{ ...a, active: true }, aw, b], []), order, 1), { id: "a", index: 3 });
  assert.deepEqual(moveSpace(buildSpaceRows([a, aw, { ...b, active: true }], []), order, -1), { id: "b", index: 1 });
  assert.equal(moveSpace(buildSpaceRows([a, { ...aw, active: true }, b], []), order, 1), null);
  // 同じコンピューターの中に 1 まとまりしかないので、回って自分の位置に戻る (srv の space は越えない)
  const order2 = [{ id: "a", machine: null }, { id: "r", machine: "srv" }];
  assert.deepEqual(moveSpace(buildSpaceRows([{ ...a, active: true }, r], [{ name: "srv", connected: true }]), order2, 1), { id: "a", index: 1 });
  // 端で回る: 先頭のまとまりを上へ動かすと、同じコンピューターの末尾へ
  assert.deepEqual(moveSpace(buildSpaceRows([{ ...a, active: true }, aw, b], []), order, -1), { id: "a", index: 3 });
  // 別のコンピューターの space では何もしない
  const r2 = { ...r, id: "r2", name: "gpu2" };
  const order3 = [{ id: "a", machine: null }, { id: "r", machine: "srv" }, { id: "r2", machine: "srv" }];
  assert.equal(moveSpace(buildSpaceRows([a, { ...r, active: true }, r2], [{ name: "srv", connected: true }]), order3, 1), null);
  assert.equal(moveSpace(buildSpaceRows([a, { ...r, active: true }, r2], [{ name: "srv", connected: true }]), order3, -1), null);
});

test("agentsShown", () => {
  assert.equal(agentsShown(0), false);
  assert.equal(agentsShown(2), true);
});

test("gitFor: 今の場所を読むまでは前の git を出し、読んだら (git の外の null も) その結果を出す", () => {
  const prev = { name: "dotfiles", branch: "main", ahead: 0, behind: 0 };
  const next = { name: "dotfiles", branch: "main", ahead: 1, behind: 0 };
  assert.equal(gitFor({}, "k2", prev), prev);
  assert.equal(gitFor({}, "k2", undefined), null);
  assert.equal(gitFor({ k2: next }, "k2", prev), next);
  assert.equal(gitFor({ k2: null }, "k2", prev), null);
});
