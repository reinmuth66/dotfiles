import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PEER_ENV,
  parseAskArgs,
  childArgv,
  forwardEnv,
  childEnv,
  taskPrompt,
  refuseDepth,
  stateDir,
  readResult,
  diffTree,
  noteText,
  makePeerOutput,
  parseHcJson,
  extractSpaceId,
  buildHcRunArgs,
  classifyWait,
  peerTabId,
} from "./logic.mjs";

test("PEER_ENV: 必要な環境変数名が揃っている", () => {
  assert.deepEqual(PEER_ENV, {
    result: "PEER_RESULT",
    pending: "PEER_PENDING",
    parent: "PEER_PARENT",
    depth: "PEER_DEPTH",
  });
});

test("parseAskArgs: 相手と依頼のファイルが要り、timeout の既定は 1800", () => {
  assert.deepEqual(
    parseAskArgs([
      "agy",
      "--task-file",
      "/t/a.md",
      "--model",
      "gemini-4-neon-medium",
    ]),
    {
      target: "agy",
      taskFile: "/t/a.md",
      model: "gemini-4-neon-medium",
      cwd: null,
      timeout: 1800,
      name: null,
    },
  );
  assert.deepEqual(
    parseAskArgs([
      "claude",
      "--task-file",
      "/t/b.md",
      "--cwd",
      "/repo",
      "--timeout",
      "600",
      "--name",
      "c1",
    ]),
    {
      target: "claude",
      taskFile: "/t/b.md",
      model: null,
      cwd: "/repo",
      timeout: 600,
      name: "c1",
    },
  );
  assert.ok("error" in parseAskArgs(["agy"]));
  assert.ok("error" in parseAskArgs(["--task-file", "/t/a.md"]));
  assert.ok("error" in parseAskArgs(["agy", "--task-file", "/t/a.md", "--timeout", "abc"]));
  assert.ok("error" in parseAskArgs(["agy", "--task-file"]));
});

test("childArgv: prefix と extraArgs の位置", () => {
  assert.deepEqual(
    childArgv({ program: "agy", model: "m", taskText: "T", env: { A: "1" }, prefix: ["sandbox-exec", "-p", "P"], extraArgs: ["--x"] }),
    ["sandbox-exec", "-p", "P", "env", "A=1", "agy", "--x", "--model", "m", "-i", "T"],
  );
});

test("childArgv: env を頭に置き、agy は -i、claude は位置引数", () => {
  const env = { PEER_DEPTH: "1" };
  assert.deepEqual(
    childArgv({ program: "agy", model: "m", taskText: "x", env }),
    ["env", "PEER_DEPTH=1", "agy", "--model", "m", "-i", "x"],
  );
  assert.deepEqual(
    childArgv({ program: "claude", model: null, taskText: "x", env }),
    ["env", "PEER_DEPTH=1", "claude", "x"],
  );
});

test("forwardEnv: GIT_CONFIG_* と PEER_ROLE、PEER_REPORT だけ", () => {
  assert.deepEqual(
    forwardEnv({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "k",
      PEER_ROLE: "review",
      PEER_REPORT: "/w/r.md",
      HOME: "/h",
      PEER_DEPTH: "1",
    }),
    {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "k",
      PEER_ROLE: "review",
      PEER_REPORT: "/w/r.md",
    },
  );
});

test("childEnv: forward を重ね、PEER_* は上書きされない", () => {
  const e = childEnv(
    { resultFile: "/s/result.json", pendingFile: "/s/pending", parent: "t1" },
    { PEER_ROLE: "review", PEER_RESULT: "/x" },
  );
  assert.equal(e.PEER_ROLE, "review");
  assert.equal(e.PEER_RESULT, "/s/result.json");
  assert.equal(e.PEER_PENDING, "/s/pending");
  assert.equal(e.PEER_PARENT, "t1");
  assert.equal(e.PEER_DEPTH, "1");
});

test("taskPrompt: 依頼ファイルを読むプロンプトを返す", () => {
  assert.equal(
    taskPrompt("/t/a.md"),
    "次のファイルを読んで、書いてある依頼に答えてください: /t/a.md",
  );
});

test("refuseDepth: 子の中からは起動しない", () => {
  assert.equal(refuseDepth({ PEER_DEPTH: "1" }), true);
  assert.equal(refuseDepth({}), false);
});

test("stateDir: peer の状態ディレクトリのパスを返す", () => {
  assert.equal(
    stateDir("/Users/u", "t5"),
    "/Users/u/.config/herdr-app/data/peer/t5",
  );
});

test("readResult: 壊れた中身や無いファイルは null", () => {
  assert.equal(readResult(null), null);
  assert.equal(readResult("{"), null);
  assert.equal(
    readResult(JSON.stringify({ status: "ok", text: "Status: DONE" })).text,
    "Status: DONE",
  );
});

test("diffTree: 前の Stop から値が変わった、増えた、減ったファイルだけ返す", () => {
  // 前の turn から変わっていない未 commit のファイルは出ない
  const prev = { "keep.js": "h1", "edit.js": "h2", "gone.js": "h3", "del.js": "h4" };
  const curr = { "keep.js": "h1", "edit.js": "h2-new", "add.js": "h5", "del.js": "deleted" };
  assert.deepEqual(diffTree(prev, curr), ["add.js", "del.js", "edit.js", "gone.js"]);
  assert.deepEqual(diffTree(prev, prev), []);
  // 前の snapshot が無ければ今の全ファイルが出る
  assert.deepEqual(diffTree(null, { "b.js": "h1", "a.js": "h2" }), ["a.js", "b.js"]);
});

test("noteText: 応答は 300 文字で切り、変わったファイルを並べる", () => {
  const s = noteText({
    name: "agy-1",
    terminal: "t5",
    text: "a".repeat(400),
    changed: ["x.js"],
  });
  assert.match(s, /^\[peer\] agy-1 \(t5\) の turn が終わった。/);
  assert.ok(!s.includes("a".repeat(301)));
  assert.match(s, /x\.js/);
});

test("makePeerOutput: 欠けた項目を既定値で埋める", () => {
  assert.deepEqual(makePeerOutput({ status: "depth", reason: "深い" }), {
    status: "depth",
    terminal: null,
    name: null,
    text: "",
    reason: "深い",
    conversationId: null,
    transcriptPath: null,
    childStatus: null,
  });
});

test("parseHcJson: 有効な JSON オブジェクトだけ返す", () => {
  assert.deepEqual(parseHcJson('{"address":"t1"}\n'), { address: "t1" });
  assert.equal(parseHcJson(""), null);
  assert.equal(parseHcJson("[]"), null);
  assert.equal(parseHcJson("not json"), null);
});

test("extractSpaceId: labels の herdr.space を取り出す", () => {
  assert.equal(extractSpaceId({ labels: { "herdr.space": "sp1" } }), "sp1");
  assert.equal(extractSpaceId({ labels: { "herdr.space": "" } }), null);
  assert.equal(extractSpaceId({ labels: {} }), null);
  assert.equal(extractSpaceId(null), null);
});

test("buildHcRunArgs: tabId は spaceId があるときだけ herdr.tab を付ける (子を親ごとに 1 つの tab にまとめる)", () => {
  assert.equal(peerTabId("t16c"), "peer-t16c");
  assert.deepEqual(
    buildHcRunArgs({ name: "a", cwd: "/r", spaceId: "sp1", tabId: "peer-t1", argv: ["x"] }).slice(4, 8),
    ["--label", "herdr.space=sp1", "--label", "herdr.tab=peer-t1"],
  );
  assert.ok(
    !buildHcRunArgs({ name: "a", cwd: "/r", spaceId: null, tabId: "peer-t1", argv: ["x"] }).includes(
      "herdr.tab=peer-t1",
    ),
  );
});

test("buildHcRunArgs: spaceId があるときだけ --label herdr.space を付ける", () => {
  assert.deepEqual(
    buildHcRunArgs({
      name: "agy-1",
      cwd: "/repo",
      spaceId: "sp1",
      argv: ["env", "agy", "-i", "hi"],
    }),
    [
      "run",
      "--bg",
      "--json",
      "--no-notify",
      "--label",
      "herdr.space=sp1",
      "--name",
      "agy-1",
      "--cwd",
      "/repo",
      "--",
      "env",
      "agy",
      "-i",
      "hi",
    ],
  );
  assert.deepEqual(
    buildHcRunArgs({
      name: "agy-1",
      cwd: "/repo",
      spaceId: null,
      argv: ["env", "agy", "-i", "hi"],
    }),
    [
      "run",
      "--bg",
      "--json",
      "--no-notify",
      "--name",
      "agy-1",
      "--cwd",
      "/repo",
      "--",
      "env",
      "agy",
      "-i",
      "hi",
    ],
  );
});

test("classifyWait: turn 進捗・blocked・timeout・exit を分類する", () => {
  // 起動直後の依頼前の idle (turn が進んでいない) は待ち直す
  assert.deepEqual(
    classifyWait({ ended: true, reason: "status", status: "idle", turn: 0 }, 0),
    { action: "retry" },
  );
  // not_started も待ち直す
  assert.deepEqual(
    classifyWait({ ended: true, reason: "not_started", status: "idle", turn: 1 }, 1),
    { action: "retry" },
  );
  // turn が進んで done / idle なら結果を読む
  assert.deepEqual(
    classifyWait({ ended: true, reason: "status", status: "done", turn: 1 }, 0),
    { action: "read-result", childStatus: "done" },
  );
  assert.deepEqual(
    classifyWait({ ended: true, reason: "status", status: "idle", turn: 2 }, 1),
    { action: "read-result", childStatus: "idle" },
  );
  // blocked は timeout 扱い
  assert.deepEqual(
    classifyWait({ ended: true, reason: "status", status: "blocked", turn: 0 }, 0),
    { action: "timeout", childStatus: "blocked" },
  );
  // hc wait の確認の時刻: 子はまだ動いているので待ち直す (全体の時間切れは peer.mjs の締め切り)
  assert.deepEqual(
    classifyWait({ ended: false, reason: "timeout", status: "working", turn: 0 }, 0),
    { action: "retry", childStatus: "working" },
  );
  // 待っている側に知らせが届いた途中の戻り (2026-12-02 に実機で起きた): 待ち直す
  assert.deepEqual(
    classifyWait({ ended: false, reason: "message", from: "t176", status: null, turn: 0 }, 0),
    { action: "retry", childStatus: null },
  );
  // 子プロセス終了
  assert.deepEqual(
    classifyWait({ ended: true, reason: "exit", status: null, turn: 1, exit_code: 1, signal: null }, 0),
    { action: "exit", childStatus: "exit", exitCode: 1, signal: null },
  );
  // 不正出力
  assert.equal(classifyWait(null, 0).action, "error");
});
