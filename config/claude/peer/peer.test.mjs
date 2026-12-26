import { test } from "node:test";
import assert from "node:assert/strict";
import { waitChild } from "./child.mjs";
import { runPeer } from "./peer.mjs";

function makeMockIo(handlers = {}) {
  const files = new Map(Object.entries(handlers.files ?? {}));
  const calls = [];
  let nowMs = handlers.startMs ?? 1_000_000;

  return {
    files,
    calls,
    io: {
      run(argv, opts) {
        calls.push({ argv, opts });
        if (handlers.onRun) return handlers.onRun(argv, { files, calls, advance: (ms) => { nowMs += ms; } });
        return { status: 0, stdout: "{}", stderr: "", error: null };
      },
      mkdir() {},
      readFile(path) {
        return files.has(path) ? files.get(path) : null;
      },
      writeFile(path, text) {
        files.set(path, text);
      },
      removeFile(path) {
        files.delete(path);
      },
      now() {
        return nowMs;
      },
      async sleep(ms) {
        nowMs += ms;
        if (handlers.onSleep) handlers.onSleep(ms, { files, nowMs });
      },
      randomId() {
        return "abc123";
      },
      cwd() {
        return "/work";
      },
      homedir() {
        return "/Users/u";
      },
    },
  };
}

test("peer ask: 深さ 1 の子端末からは depth で拒否する", async () => {
  const { io, calls } = makeMockIo();
  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md"],
    { HC_TERMINAL_ID: "t1", PEER_DEPTH: "1", HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "depth");
  assert.equal(calls.length, 0);
});

test("peer ask: HC_TERMINAL_ID が無ければ no-herdr", async () => {
  const { io, calls } = makeMockIo();
  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md"],
    { HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "no-herdr");
  assert.equal(calls.length, 0);
});

test("peer ask: 新規子起動で herdr のラベルを付けず、PEER_NAME を渡し、idle を飛ばして結果を返す", async () => {
  let waitCount = 0;
  const resultPath = "/Users/u/.config/herdr-app/data/peer/agy-abc123/result.json";
  const pendingPath = "/Users/u/.config/herdr-app/data/peer/agy-abc123/pending";

  const { io, calls, files } = makeMockIo({
    onRun(argv) {
      if (argv[0] === "hc" && argv[1] === "run") {
        return {
          status: 0,
          stdout: JSON.stringify({ address: "t5", name: "agy-abc123", turn: 0 }),
          stderr: "",
          error: null,
        };
      }
      if (argv[0] === "hc" && argv[1] === "wait") {
        waitCount += 1;
        if (waitCount === 1) {
          // 起動直後の依頼前の idle (turn: 0)
          return {
            status: 0,
            stdout: JSON.stringify({ ended: true, reason: "status", status: "idle", turn: 0 }),
            stderr: "",
            error: null,
          };
        }
        return {
          status: 0,
          stdout: JSON.stringify({ ended: true, reason: "status", status: "done", turn: 1 }),
          stderr: "",
          error: null,
        };
      }
      throw new Error(`unexpected command: ${argv.join(" ")}`);
    },
    onSleep(_ms, ctx) {
      // Stop フックが少し遅れて result.json を書くのを再現
      if (waitCount >= 2 && !ctx.files.has(resultPath)) {
        ctx.files.set(
          resultPath,
          JSON.stringify({
            status: "ok",
            text: "Status: DONE",
            reason: "NO_TOOL_CALL",
            conversationId: "c1",
            transcriptPath: "/logs/t.jsonl",
          }),
        );
        ctx.files.delete(pendingPath);
      }
    },
  });

  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md", "--model", "gemini-4-neon-medium", "--cwd", "/repo"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u", PEER_ROLE: "review" },
    io,
  );

  assert.equal(res.status, "ok");
  assert.equal(res.terminal, "t5");
  assert.equal(res.name, "agy-abc123");
  assert.equal(res.text, "Status: DONE");
  assert.equal(res.conversationId, "c1");
  assert.equal(res.transcriptPath, "/logs/t.jsonl");
  assert.equal(res.childStatus, "done");
  assert.equal(waitCount, 2);

  // hc run の引数に PEER_NAME=agy-abc123 が入り、herdr のラベルは入らない (子に pane を作らない)
  const runCall = calls.find((c) => c.argv[0] === "hc" && c.argv[1] === "run");
  assert.ok(runCall);
  assert.ok(!runCall.argv.includes("--label"));
  assert.ok(runCall.argv.includes("PEER_NAME=agy-abc123"));
  assert.ok(runCall.argv.includes("PEER_ROLE=review"));
  assert.ok(runCall.argv.includes("PEER_DEPTH=1"));
  assert.equal(files.has(pendingPath), false);
  // 子を pane やタブに出す命令は呼ばない
  assert.ok(!calls.some((c) => c.argv[0] === "herdr-app"));
});

test("peer ask: 続きの依頼は自分の子でなければ not-child", async () => {
  const { io } = makeMockIo({
    onRun(argv) {
      if (argv[0] === "hc" && argv[1] === "get" && argv[2] === "t9") {
        return {
          status: 0,
          stdout: JSON.stringify({ address: "t9", name: "other", parent: "t2", turn: 1 }),
          stderr: "",
          error: null,
        };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });

  const res = await runPeer(
    ["ask", "t9", "--task-file", "/t/next.md"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "not-child");
  assert.equal(res.terminal, "t9");
});

test("peer ask: 続きの依頼は古い result.json を消してから hc send し、新しい結果だけを読む", async () => {
  const resultPath = "/Users/u/.config/herdr-app/data/peer/agy-1/result.json";
  const pendingPath = "/Users/u/.config/herdr-app/data/peer/agy-1/pending";
  let resultExistedAtSend = null;

  const { io } = makeMockIo({
    files: {
      [resultPath]: JSON.stringify({ status: "ok", text: "OLD RESULT" }),
    },
    onRun(argv, ctx) {
      if (argv[0] === "hc" && argv[1] === "get" && argv[2] === "agy-1") {
        return {
          status: 0,
          stdout: JSON.stringify({ address: "t5", name: "agy-1", parent: "t1", turn: 2 }),
          stderr: "",
          error: null,
        };
      }
      if (argv[0] === "hc" && argv[1] === "send") {
        resultExistedAtSend = ctx.files.has(resultPath);
        assert.equal(ctx.files.has(pendingPath), true);
        return { status: 0, stdout: "", stderr: "", error: null };
      }
      if (argv[0] === "hc" && argv[1] === "wait") {
        ctx.files.set(resultPath, JSON.stringify({ status: "ok", text: "NEW RESULT" }));
        return {
          status: 0,
          stdout: JSON.stringify({ ended: true, reason: "status", status: "done", turn: 3 }),
          stderr: "",
          error: null,
        };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });

  const res = await runPeer(
    ["ask", "agy-1", "--task-file", "/t/next.md"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u" },
    io,
  );
  assert.equal(resultExistedAtSend, false);
  assert.equal(res.status, "ok");
  assert.equal(res.text, "NEW RESULT");
});

test("peer ask: 起動の直後に一瞬 blocked になっても待ち続け、結果を返す", async () => {
  const resultPath = "/Users/u/.config/herdr-app/data/peer/agy-abc123/result.json";
  let waitCount = 0;
  const { io } = makeMockIo({
    onRun(argv, { files }) {
      if (argv[0] === "hc" && argv[1] === "run") {
        return { status: 0, stdout: JSON.stringify({ address: "t5", name: "agy-abc123", turn: 0 }), stderr: "", error: null };
      }
      if (argv[0] === "hc" && argv[1] === "wait") {
        waitCount++;
        if (waitCount === 1) {
          return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "blocked", turn: 0 }), stderr: "", error: null };
        }
        files.set(resultPath, JSON.stringify({ status: "ok", text: "DONE" }));
        return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "done", turn: 1 }), stderr: "", error: null };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });

  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "ok");
  assert.equal(res.text, "DONE");
  assert.equal(waitCount, 2);
});

test("waitChild: deadlineMs が null なら blocked が続いても timeout を返さず、結果を待つ", async () => {
  const resultFile = "/r/result.json";
  let waits = 0;
  const { io } = makeMockIo({
    startMs: 0,
    onRun(argv, { files }) {
      if (argv[0] === "hc" && argv[1] === "wait") {
        waits++;
        if (waits <= 30) {
          return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "blocked", turn: 0 }), stderr: "", error: null };
        }
        files.set(resultFile, JSON.stringify({ status: "ok", text: "DONE" }));
        return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "done", turn: 1 }), stderr: "", error: null };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });
  const res = await waitChild(io, { terminal: "t5", childName: "agy-x", resultFile, pendingFile: "/r/pending", initialTurn: 0, deadlineMs: null });
  assert.equal(res.status, "ok");
  assert.equal(res.text, "DONE");
  assert.equal(waits, 31);
  assert.ok(io.now() > 10_000);
});

// agy は依頼を受け取る前に working から idle になり、herdr がそれを turn 1 と数える (2026-12-26 に実機で起きた)
async function waitAfterStartupTurn(getResult) {
  const resultFile = "/r/result.json";
  const pendingFile = "/r/pending";
  let waits = 0;
  const { io, files } = makeMockIo({
    startMs: 0,
    files: { [pendingFile]: "" },
    onRun(argv, { files }) {
      if (argv[0] === "hc" && argv[1] === "wait") {
        waits++;
        if (waits === 1) {
          return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "idle", turn: 1 }), stderr: "", error: null };
        }
        assert.equal(files.has(pendingFile), true);
        files.set(resultFile, JSON.stringify({ status: "ok", text: "DONE" }));
        return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "done", turn: 2 }), stderr: "", error: null };
      }
      if (argv[0] === "hc" && argv[1] === "get") return getResult;
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });
  const res = await waitChild(io, { terminal: "t5", childName: "agy-x", resultFile, pendingFile, initialTurn: 0, deadlineMs: null });
  return { res, waits, files, pendingFile };
}

const getOk = (info) => ({ status: 0, stdout: JSON.stringify(info), stderr: "", error: null });

test("waitChild: 起動の途中の turn の終わりで結果が無くても、子が動いていれば待ち直す", async () => {
  for (const info of [
    { turn: 1, status: { state: "working" } },
    { turn: 1, status: { state: "blocked" } },
    { turn: 2, status: { state: "done" } },
  ]) {
    const { res, waits } = await waitAfterStartupTurn(getOk(info));
    assert.equal(res.status, "ok");
    assert.equal(res.text, "DONE");
    assert.equal(waits, 2);
  }
});

test("waitChild: 結果が無く、子が止まったままか状態を読めなければ error を返す", async () => {
  for (const got of [
    getOk({ turn: 1, status: { state: "idle" } }),
    { status: 1, stdout: "", stderr: "no such terminal", error: null },
  ]) {
    const { res, waits, files, pendingFile } = await waitAfterStartupTurn(got);
    assert.equal(res.status, "error");
    assert.match(res.reason, /10 秒以内に書かれなかった/);
    assert.equal(waits, 1);
    assert.equal(files.has(pendingFile), false);
  }
});

test("peer ask: 子が blocked のまま 10 秒たったら pending を消して timeout と childStatus: blocked を返す", async () => {
  const pendingPath = "/Users/u/.config/herdr-app/data/peer/agy-abc123/pending";
  const { io, files } = makeMockIo({
    onRun(argv) {
      if (argv[0] === "hc" && argv[1] === "run") {
        return { status: 0, stdout: JSON.stringify({ address: "t5", name: "agy-abc123", turn: 0 }), stderr: "", error: null };
      }
      if (argv[0] === "hc" && argv[1] === "wait") {
        return { status: 0, stdout: JSON.stringify({ ended: true, reason: "status", status: "blocked", turn: 0 }), stderr: "", error: null };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });

  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "timeout");
  assert.equal(res.childStatus, "blocked");
  assert.equal(res.terminal, "t5");
  assert.equal(files.has(pendingPath), false);
});

test("peer ask: hc run が失敗したら spawn-failed で pending を掃除する", async () => {
  const pendingPath = "/Users/u/.config/herdr-app/data/peer/agy-abc123/pending";
  const { io, files } = makeMockIo({
    onRun(argv) {
      if (argv[0] === "hc" && argv[1] === "run") {
        return { status: 1, stdout: "", stderr: "name already exists", error: null };
      }
      throw new Error(`unexpected: ${argv.join(" ")}`);
    },
  });

  const res = await runPeer(
    ["ask", "agy", "--task-file", "/t/a.md"],
    { HC_TERMINAL_ID: "t1", HOME: "/Users/u" },
    io,
  );
  assert.equal(res.status, "spawn-failed");
  assert.match(res.reason, /name already exists/);
  assert.equal(files.has(pendingPath), false);
});
