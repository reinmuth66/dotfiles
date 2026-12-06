import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readResult } from "./logic.mjs";
import { onStop } from "./stop.mjs";
import { agyOutput, decide } from "./guard.mjs";

// agy は decision の無い答えを拒否として扱う (2026-12-02 に実機で確かめた)
test("agyOutput: 何も言わないときは allow、判定があればそのまま", () => {
  assert.deepEqual(agyOutput(null), { decision: "allow" });
  assert.deepEqual(agyOutput({ decision: "deny", reason: "x" }), { decision: "deny", reason: "x" });
});

const HERE = dirname(fileURLToPath(import.meta.url));

function makeIo(overrides = {}) {
  const calls = {
    readFile: [],
    writeFileAtomic: [],
    removeFile: [],
    exists: [],
    run: [],
    spawnDetached: [],
  };
  const io = {
    readFile(path) {
      calls.readFile.push(path);
      return overrides.readFile ? overrides.readFile(path) : null;
    },
    writeFileAtomic(path, text) {
      calls.writeFileAtomic.push([path, text]);
      if (overrides.writeFileAtomic) overrides.writeFileAtomic(path, text);
    },
    removeFile(path) {
      calls.removeFile.push(path);
      if (overrides.removeFile) overrides.removeFile(path);
    },
    exists(path) {
      calls.exists.push(path);
      return overrides.exists ? overrides.exists(path) : false;
    },
    run(argv, opts) {
      calls.run.push([argv, opts]);
      return overrides.run ? overrides.run(argv, opts) : { status: 0, stdout: "" };
    },
    spawnDetached(argv) {
      calls.spawnDetached.push(argv);
      if (overrides.spawnDetached) overrides.spawnDetached(argv);
    },
  };
  return { io, calls };
}

// agy の transcript_full.jsonl の実物の形 (ツール呼び出しのみの PLANNER_RESPONSE、GENERIC、最終の PLANNER_RESPONSE)
const SAMPLE_AGY_TRANSCRIPT = [
  JSON.stringify({
    step_index: 1,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-12-02T07:21:26Z",
    model: "gemini-4-hydrogen-medium",
    tool_calls: [{ name: "read_file", args: { Path: "/w/a.js" } }],
  }),
  JSON.stringify({
    step_index: 2,
    source: "MODEL",
    type: "GENERIC",
    status: "DONE",
    created_at: "2026-12-02T07:21:48Z",
    content: "Created file.",
  }),
  JSON.stringify({
    step_index: 3,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-12-02T07:21:50Z",
    model: "gemini-4-hydrogen-medium",
    content: "Status: DONE\n実装が完了しました。",
  }),
].join("\n");

// --- Stop フック (onStop) ---

test("onStop: PEER_RESULT が無ければ何もしない", () => {
  const { io, calls } = makeIo();
  onStop(
    {
      hookEventName: "Stop",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: "/t/transcript_full.jsonl",
      conversationId: "conv-1",
      cwd: "/w",
    },
    {},
    io,
  );
  assert.equal(calls.readFile.length, 0);
  assert.equal(calls.writeFileAtomic.length, 0);
  assert.equal(calls.removeFile.length, 0);
  assert.equal(calls.exists.length, 0);
  assert.equal(calls.run.length, 0);
  assert.equal(calls.spawnDetached.length, 0);
});

test("onStop: 依頼中の印があれば結果を書いて印を消し、tree.json も書く", () => {
  const { io, calls } = makeIo({
    exists: (p) => p === "/s/pending" || p === "/w/dirty.js",
    readFile: (p) => (p === "/t/transcript_full.jsonl" ? SAMPLE_AGY_TRANSCRIPT : null),
    run: (argv) => {
      if (argv[1] === "status") return { status: 0, stdout: " M dirty.js\n" };
      if (argv[1] === "hash-object") return { status: 0, stdout: "aaa111\n" };
      return { status: 0, stdout: "" };
    },
  });
  onStop(
    {
      hookEventName: "Stop",
      terminationReason: "NO_TOOL_CALL",
      error: "",
      transcriptPath: "/t/transcript_full.jsonl",
      conversationId: "conv-1",
      cwd: "/w",
    },
    {
      PEER_RESULT: "/s/result.json",
      PEER_PENDING: "/s/pending",
      PEER_PARENT: "t1",
      HC_TERMINAL_ID: "t5",
    },
    io,
  );
  assert.equal(calls.writeFileAtomic.length, 2);
  const [path, body] = calls.writeFileAtomic[0];
  assert.equal(path, "/s/result.json");
  const parsed = readResult(body);
  assert.notEqual(parsed, null);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.text, "Status: DONE\n実装が完了しました。");
  assert.equal(parsed.conversationId, "conv-1");
  assert.equal(parsed.transcriptPath, "/t/transcript_full.jsonl");
  assert.deepEqual(calls.writeFileAtomic[1], ["/s/tree.json", JSON.stringify({ "dirty.js": "aaa111" })]);
  assert.deepEqual(calls.removeFile, ["/s/pending"]);
  assert.equal(calls.spawnDetached.length, 0);
});

test("onStop: 印が無ければ (依頼の後の turn)、前の tree.json と変わったファイルだけを親へ知らせる", () => {
  const { io, calls } = makeIo({
    exists: (p) => p === "/w/config/a.js" || p === "/w/config/b.js",
    readFile: (p) => {
      if (p === "/t/transcript_full.jsonl") return SAMPLE_AGY_TRANSCRIPT;
      if (p === "/s/tree.json") return JSON.stringify({ "config/a.js": "h-a", "config/old.js": "h-old" });
      return null;
    },
    run: (argv) => {
      if (argv[1] === "status") {
        return { status: 0, stdout: " M config/a.js\n?? config/b.js\n D config/del.js\n" };
      }
      if (argv[1] === "hash-object") {
        return { status: 0, stdout: "h-a\nh-b\n" };
      }
      return { status: 0, stdout: "" };
    },
  });
  onStop(
    {
      hookEventName: "Stop",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: "/t/transcript_full.jsonl",
      conversationId: "conv-1",
      cwd: "/w",
    },
    {
      PEER_RESULT: "/s/result.json",
      PEER_PENDING: "/s/pending",
      PEER_PARENT: "t1",
      HC_TERMINAL_ID: "t5",
    },
    io,
  );
  assert.equal(calls.writeFileAtomic.length, 1);
  assert.deepEqual(calls.writeFileAtomic[0], [
    "/s/tree.json",
    JSON.stringify({ "config/del.js": "deleted", "config/a.js": "h-a", "config/b.js": "h-b" }),
  ]);
  assert.equal(calls.removeFile.length, 0);
  assert.deepEqual(calls.run[0], [["git", "status", "--porcelain", "-uall"], { cwd: "/w" }]);
  assert.deepEqual(calls.run[1], [["git", "hash-object", "--", "config/a.js", "config/b.js"], { cwd: "/w" }]);
  assert.equal(calls.spawnDetached.length, 1);
  const argv = calls.spawnDetached[0];
  assert.equal(argv[0], "hc");
  assert.equal(argv[1], "send");
  assert.equal(argv[2], "t1");
  assert.match(argv[3], /^\[peer\] .+ \(t5\) の turn が終わった。/);
  assert.match(argv[3], /Status: DONE/);
  // config/a.js は前の Stop から変わっていないので出ない
  assert.doesNotMatch(argv[3], /config\/a\.js/);
  assert.match(argv[3], /config\/b\.js/);
  assert.match(argv[3], /config\/del\.js/);
  assert.match(argv[3], /config\/old\.js/);
});

test("onStop: terminationReason が USER_CANCELED なら status は canceled、ERROR なら error", () => {
  for (const [terminationReason, expectedStatus] of [
    ["USER_CANCELED", "canceled"],
    ["ERROR", "error"],
  ]) {
    const { io, calls } = makeIo({
      exists: () => true,
      readFile: () => SAMPLE_AGY_TRANSCRIPT,
    });
    onStop(
      {
        hookEventName: "Stop",
        terminationReason,
        error: terminationReason === "ERROR" ? "failed" : "",
        transcriptPath: "/t/transcript_full.jsonl",
        conversationId: "conv-2",
        cwd: "/w",
      },
      { PEER_RESULT: "/s/result.json", PEER_PENDING: "/s/pending" },
      io,
    );
    assert.equal(calls.writeFileAtomic.length, 2);
    const parsed = readResult(calls.writeFileAtomic[0][1]);
    assert.equal(parsed.status, expectedStatus, terminationReason);
  }
});

test("onStop: Claude Code の形 (transcript_path、last_assistant_message) も読む", () => {
  const { io, calls } = makeIo({
    exists: (p) => p === "/s/pending",
  });
  onStop(
    {
      hook_event_name: "Stop",
      session_id: "sess-9",
      cwd: "/w",
      transcript_path: "/c/transcript.jsonl",
      last_assistant_message: "Claude の最後の応答",
    },
    { PEER_RESULT: "/s/result.json", PEER_PENDING: "/s/pending" },
    io,
  );
  assert.equal(calls.readFile.length, 0);
  assert.equal(calls.writeFileAtomic.length, 2);
  const parsed = readResult(calls.writeFileAtomic[0][1]);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.text, "Claude の最後の応答");
  assert.equal(parsed.conversationId, "sess-9");
  assert.equal(parsed.transcriptPath, "/c/transcript.jsonl");
});

// --- PreToolUse フック (guard / decide) ---

const agy = (cmd) => ({
  hookEventName: "PreToolUse",
  cwd: "/w",
  toolCall: { name: "run_command", args: { CommandLine: cmd } },
});
const agyWrite = (path) => ({
  hookEventName: "PreToolUse",
  cwd: "/w",
  toolCall: { name: "write_to_file", args: { TargetFile: path } },
});
const claudeBash = (cmd) => ({
  hook_event_name: "PreToolUse",
  cwd: "/w",
  tool_name: "Bash",
  tool_input: { command: cmd },
});
const claudeEdit = (path) => ({
  hook_event_name: "PreToolUse",
  cwd: "/w",
  tool_name: "Edit",
  tool_input: { file_path: path },
});
const claudeNotebookEdit = (path) => ({
  hook_event_name: "PreToolUse",
  cwd: "/w",
  tool_name: "NotebookEdit",
  tool_input: { notebook_path: path },
});

test("agy: ふつうの作業は null (cp、テスト、MCP)", () => {
  assert.equal(decide(agy("cp a b"), {}), null);
  assert.equal(decide(agy("nix flake check"), {}), null);
  assert.equal(
    decide(
      {
        hookEventName: "PreToolUse",
        cwd: "/w",
        toolCall: {
          name: "call_mcp_tool",
          args: { ServerName: "playwright", ToolName: "browser_navigate" },
        },
      },
      {},
    ),
    null,
  );
});

test("agy: 外へ出るものは deny", () => {
  for (const c of [
    "git push",
    "git push --force origin main",
    "gh pr create",
    "gh pr merge 1",
    "gh issue create",
    "gh run rerun 12345",
    "gh run cancel 12345",
    "gh workflow run ci.yml",
    "cd x && git push",
  ]) {
    assert.equal(decide(agy(c), {}).decision, "deny", c);
  }
  for (const c of [
    "gh pr view 1",
    "gh issue list",
    "gh pr diff 1",
    "gh run list",
    "gh run view 12345",
    "gh workflow list",
    "gh status",
    "gh search issues foo",
  ]) {
    assert.equal(decide(agy(c), {}), null, c);
  }
});

test("agy: 取り返しのつかない操作と作業ディレクトリの外への書き込みは force_ask", () => {
  for (const c of ["git reset --hard", "git clean -fd", "rm -rf /", "rm -rf ~/x"]) {
    assert.equal(decide(agy(c), {}).decision, "force_ask", c);
  }
  assert.equal(decide(agyWrite("/etc/hosts"), {}).decision, "force_ask");
  assert.equal(decide(agyWrite("/w/a.js"), {}), null);
  assert.equal(decide(agyWrite("/tmp/a.js"), {}), null);
  assert.equal(decide(agyWrite("/private/tmp/a.js"), {}), null);
  assert.equal(decide(agyWrite("/var/tmp/x/a.js"), { TMPDIR: "/var/tmp/x" }), null);
});

test("agy: 子では force_ask が同じ理由の deny になる", () => {
  const child = { PEER_DEPTH: "1" };
  for (const c of ["rm -rf ~/x", "git reset --hard", "git clean -fd"]) {
    const plain = decide(agy(c), {});
    const res = decide(agy(c), child);
    assert.equal(plain.decision, "force_ask", c);
    assert.equal(res.decision, "deny", c);
  }
  assert.deepEqual(decide(agy("rm -rf ~/x"), child), { decision: "deny", reason: decide(agy("rm -rf ~/x"), {}).reason });
});

test("agy: sandbox の後の 2 回目 (BypassSandbox) も同じ判定", () => {
  const e = agy("git push");
  e.toolCall.args.BypassSandbox = true;
  assert.equal(decide(e, {}).decision, "deny");
});

test("子 (PEER_DEPTH=1) は git の書き込みが deny", () => {
  for (const c of [
    "git commit -m x",
    "git add .",
    "git stash",
    "git checkout -b x",
    "git -C /w commit",
    "git --no-pager branch x",
  ]) {
    assert.equal(decide(agy(c), { PEER_DEPTH: "1" }).decision, "deny", c);
  }
  assert.equal(decide(agy("git status"), { PEER_DEPTH: "1" }), null);
  assert.equal(decide(agy("git commit -m x"), {}), null); // 単独なら自由
});

test("子 (PEER_DEPTH=1) の作業ディレクトリの外への書き込みは deny", () => {
  assert.equal(decide(agyWrite("/etc/hosts"), { PEER_DEPTH: "1" }).decision, "deny");
});

test("確認役 (PEER_ROLE=review) は PEER_REPORT 以外の書き込みが deny", () => {
  const env = { PEER_DEPTH: "1", PEER_ROLE: "review", PEER_REPORT: "/w/r.md" };
  assert.equal(decide(agyWrite("/w/a.js"), env).decision, "deny");
  assert.equal(decide(agyWrite("/w/r.md"), env), null);
});

test("Claude Code: 単独なら null (auto mode に任せる)、子なら git の書き込みだけ deny", () => {
  assert.equal(decide(claudeBash("git commit -m x"), {}), null);
  assert.equal(decide(claudeBash("git commit -m x"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(claudeBash("ls"), { PEER_DEPTH: "1" }), null);
});

test("Claude Code の子: Edit / NotebookEdit は範囲外と review の報告ファイル以外を deny", () => {
  assert.equal(decide(claudeEdit("/etc/hosts"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(claudeEdit("/w/a.js"), { PEER_DEPTH: "1" }), null);
  const reviewEnv = { PEER_DEPTH: "1", PEER_ROLE: "review", PEER_REPORT: "/w/r.md" };
  assert.equal(decide(claudeEdit("/w/a.js"), reviewEnv).decision, "deny");
  assert.equal(decide(claudeEdit("/w/r.md"), reviewEnv), null);
  assert.equal(decide(claudeNotebookEdit("/w/a.ipynb"), reviewEnv).decision, "deny");
  assert.equal(decide(claudeNotebookEdit("/w/r.md"), reviewEnv), null);
});

test("区切り (;、|、$(...)、(...)) と git 大域オプション (-c、--git-dir=)、workspacePaths を判定する", () => {
  assert.equal(decide(agy("echo ok; git push"), {}).decision, "deny");
  assert.equal(decide(agy("echo $(git push)"), {}).decision, "deny");
  assert.equal(decide(agy("(cd subdir && git push)"), {}).decision, "deny");
  assert.equal(decide(agy("(cd subdir && git commit -m fix)"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(agy("(git commit -m fix)"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(agy('echo "(git push)"'), {}), null);
  assert.equal(decide(agy("echo ok | git commit -m x"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(agy("git -c user.name=a commit -m x"), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(decide(agy("git --git-dir=/tmp/g add ."), { PEER_DEPTH: "1" }).decision, "deny");
  assert.equal(
    decide(
      {
        hookEventName: "PreToolUse",
        cwd: "/w",
        workspacePaths: ["/w", "/extra"],
        toolCall: { name: "write_file", args: { Path: "/extra/a.js" } },
      },
      {},
    ),
    null,
  );
});

test("CLI 実行: agy / Claude Code の標準出力形式と壊れた入力時の終了コード 0", () => {
  const runHook = (file, stdin, env = {}) =>
    spawnSync(process.execPath, [join(HERE, file)], {
      input: stdin,
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });

  // guard.mjs: agy deny
  const agyDeny = runHook("guard.mjs", JSON.stringify(agy("git push")));
  assert.equal(agyDeny.status, 0);
  assert.equal(JSON.parse(agyDeny.stdout).decision, "deny");

  // guard.mjs: agy null -> allow (agy は decision の無い答えを拒否として扱う)
  const agyOk = runHook("guard.mjs", JSON.stringify(agy("cp a b")));
  assert.equal(agyOk.status, 0);
  assert.deepEqual(JSON.parse(agyOk.stdout), { decision: "allow" });

  // guard.mjs: Claude Code deny -> hookSpecificOutput
  const claudeDeny = runHook("guard.mjs", JSON.stringify(claudeBash("git commit -m x")), {
    PEER_DEPTH: "1",
  });
  assert.equal(claudeDeny.status, 0);
  const out = JSON.parse(claudeDeny.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(typeof out.hookSpecificOutput.permissionDecisionReason, "string");

  // guard.mjs: Claude Code null -> 標準出力は空
  const claudeOk = runHook("guard.mjs", JSON.stringify(claudeBash("ls")), { PEER_DEPTH: "1" });
  assert.equal(claudeOk.status, 0);
  assert.equal(claudeOk.stdout, "");

  // stop.mjs: agy -> {}、壊れた入力でも終了コード 0
  const stopOk = runHook("stop.mjs", JSON.stringify({ hookEventName: "Stop" }));
  assert.equal(stopOk.status, 0);
  assert.deepEqual(JSON.parse(stopOk.stdout), {});

  const broken = runHook("stop.mjs", "{broken");
  assert.equal(broken.status, 0);

  // stop.mjs: hc が PATH に無く spawnDetached が失敗しても終了コード 0
  const missingHc = runHook(
    "stop.mjs",
    JSON.stringify({ hookEventName: "Stop", cwd: "/w" }),
    {
      PATH: "",
      PEER_RESULT: "/tmp/nonexistent-peer-result.json",
      PEER_PENDING: "/tmp/nonexistent-peer-pending",
      PEER_PARENT: "t1",
    },
  );
  assert.equal(missingHc.status, 0);
  assert.deepEqual(JSON.parse(missingHc.stdout), {});
});
