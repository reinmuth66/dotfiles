import { test } from "node:test";
import assert from "node:assert/strict";
import { interruptChild, runWork } from "./work.mjs";

const ENV = { HC_TERMINAL_ID: "t1", HOME: "/Users/u", TMPDIR: "/var/folders/x/T/" };
const TASK = "/s/task.md";

// git と hc の答えを差し替えた io。refsAfter を渡すと、子が動いた後の for-each-ref の答えが変わる
function makeIo({ delegation, refsAfter = null, childExits = false, onWait = null, onGet = null, platform = "darwin", existing = [] } = {}) {
  const files = new Map([[TASK, delegation ?? "作業ディレクトリ: /w\n実装して"]]);
  const calls = [];
  let started = false;
  let childName = null;
  let nowMs = 0;
  let waitCount = 0;
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "", error: null });
  const io = {
    platform,
    files,
    calls,
    run(argv, opts) {
      calls.push({ argv, opts });
      const [cmd, sub] = argv;
      if (cmd === "git") {
        if (sub === "worktree") return ok("worktree /w\n");
        if (sub === "for-each-ref") return ok(started && refsAfter ? refsAfter : "refs/heads/main aaa\n");
        if (sub === "rev-parse") return ok("aaa\n");
        if (sub === "write-tree") return ok("ttt\n");
        if (sub === "ls-files") return ok("");
        return ok("");
      }
      if (cmd === "hc" && sub === "run") {
        started = true;
        childName = argv[argv.indexOf("--name") + 1];
        return ok(JSON.stringify({ address: "t9", name: childName, turn: 0 }));
      }
      if (cmd === "hc" && sub === "wait") {
        waitCount += 1;
        const custom = onWait?.({ waitCount, files, childName });
        if (custom && typeof custom === "object") return ok(JSON.stringify(custom));
        if (childExits) return ok(JSON.stringify({ ended: true, reason: "exit", exit_code: 1 }));
        files.set(`/Users/u/.config/herdr-app/data/peer/${childName}/result.json`, JSON.stringify({ status: "ok", text: "Status: DONE" }));
        return ok(JSON.stringify({ ended: true, reason: "status", status: "done", turn: 1 }));
      }
      if (cmd === "hc" && sub === "get") {
        const custom = onGet?.({ waitCount, files, childName });
        if (custom && typeof custom === "object") {
          return "status" in custom && "stdout" in custom ? custom : ok(JSON.stringify(custom));
        }
        return ok(JSON.stringify({ address: "t9", name: childName, turn: waitCount }));
      }
      return ok("{}");
    },
    mkdir() {},
    readFile: (p) => (files.has(p) ? files.get(p) : null),
    writeFile: (p, t) => files.set(p, t),
    removeFile: (p) => files.delete(p),
    now: () => nowMs,
    async sleep(ms) {
      nowMs += ms;
    },
    randomId: () => "abc123",
    cwd: () => "/w",
    homedir: () => "/Users/u",
    realpath: (p) => (p.startsWith("/var/") ? `/private${p.replace(/\/+$/, "")}` : p.replace(/\/+$/, "")),
    exists: (p) => platform !== "linux" || p === "/w" || existing.includes(p) || files.has(p),
  };
  return io;
}

const hcRun = (io) => io.calls.find((c) => c.argv[0] === "hc" && c.argv[1] === "run")?.argv ?? null;
const childPart = (argv) => argv.slice(argv.indexOf("--") + 1);

test("runWork: HC_TERMINAL_ID が無ければ no-herdr で、子を起動しない", async () => {
  const io = makeIo();
  const out = await runWork([TASK], { HOME: "/Users/u" }, io);
  assert.match(out, /status: no-herdr/);
  assert.equal(hcRun(io), null);
});

test("runWork: 作業ディレクトリが外なら outside", async () => {
  const io = makeIo({ delegation: "作業ディレクトリ: /elsewhere\nx" });
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /status: outside/);
  assert.equal(hcRun(io), null);
});

test("runWork: モデルと役の誤りは bad-model と bad-role", async () => {
  assert.match(await runWork([TASK], ENV, makeIo({ delegation: "モデル: Bad Model\nx" })), /status: bad-model/);
  assert.match(await runWork([TASK], ENV, makeIo({ delegation: "役: boss\nx" })), /status: bad-role/);
});

test("runWork: 実装役の子は sandbox-exec で、WORK と信頼の設定を渡し、締め切りなしで待つ", async () => {
  const io = makeIo();
  await runWork([TASK], ENV, io);
  const child = childPart(hcRun(io));
  assert.equal(child[0], "sandbox-exec");
  assert.ok(child.includes("WORK=/w"));
  assert.ok(child.includes("TMP=/private/var/folders/x/T"));
  assert.ok(child.includes("--dangerously-skip-permissions"));
  assert.ok(child.includes('{"trustedWorkspaces":["/w"]}'));
  assert.ok(child.includes("GIT_CONFIG_KEY_0=core.hooksPath"));
  assert.ok(!child.some((a) => a.startsWith("PEER_ROLE=")));
  const wait = io.calls.find((c) => c.argv[1] === "wait").argv;
  assert.equal(wait[wait.indexOf("--timeout") + 1], "5");
});

test("runWork: 確認役は REPORT に作業ディレクトリから解決したパスを渡し、WORK を許さない", async () => {
  const io = makeIo({ delegation: "役: review\n報告ファイル: out/r.md\nx" });
  await runWork([TASK], ENV, io);
  const child = childPart(hcRun(io));
  assert.ok(child.includes("REPORT=/w/out/r.md"));
  assert.ok(child.includes("PEER_ROLE=review"));
  assert.ok(child.includes("PEER_REPORT=/w/out/r.md"));
  assert.doesNotMatch(child[2], /param "WORK"/);
});

test("runWork: Linux では peer-sandbox で囲み、確認役の報告ファイルを先に作る", async () => {
  const io = makeIo({ platform: "linux", delegation: "役: review\n報告ファイル: out/r.md\nx" });
  await runWork([TASK], { ...ENV, HOME: "/home/u", TMPDIR: "/tmp" }, io);
  const child = childPart(hcRun(io));
  assert.equal(child[0], "peer-sandbox");
  assert.equal(child[child.indexOf("/w/out/r.md") - 1], "--rw");
  assert.ok(!child.includes("/w"));
  assert.equal(io.files.get("/w/out/r.md"), "");
});

test("runWork: Linux でも既にある報告ファイルは上書きしない", async () => {
  const io = makeIo({ platform: "linux", delegation: "役: review\n報告ファイル: r.md\nx" });
  io.files.set("/w/r.md", "前の報告");
  await runWork([TASK], { ...ENV, HOME: "/home/u", TMPDIR: "/tmp" }, io);
  assert.equal(io.files.get("/w/r.md"), "前の報告");
});

test("runWork: Linux で一時フォルダの中の報告ファイルは作らず、--rw も渡さない", async () => {
  const io = makeIo({ platform: "linux", delegation: "役: review\n報告ファイル: /tmp/s/r.md\nx" });
  await runWork([TASK], { ...ENV, HOME: "/home/u", TMPDIR: "/tmp" }, io);
  assert.ok(!io.files.has("/tmp/s/r.md"));
  assert.ok(!childPart(hcRun(io)).includes("/tmp/s/r.md"));
});

test("runWork: Linux の実装役は報告ファイルの行があっても作らない", async () => {
  const io = makeIo({ platform: "linux", delegation: "報告ファイル: r.md\nx" });
  await runWork([TASK], { ...ENV, HOME: "/home/u", TMPDIR: "/tmp" }, io);
  assert.ok(!io.files.has("/w/r.md"));
});

test("runWork: 子の名前に役が入る (herdr の枠が役を出す)", async () => {
  const implement = makeIo();
  await runWork([TASK], ENV, implement);
  const name = (argv) => argv[argv.indexOf("--name") + 1];
  assert.equal(name(hcRun(implement)), "agy-implement-abc123");
  const review = makeIo({ delegation: "役: review\nx" });
  await runWork([TASK], ENV, review);
  assert.equal(name(hcRun(review)), "agy-review-abc123");
});

test("runWork: ok なら子を hc kill し、DIGEST と META を返す", async () => {
  const io = makeIo();
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /^===DIGEST===\nStatus: DONE/);
  assert.match(out, /status: ok/);
  assert.match(out, /refs_changed: -/);
  assert.ok(io.calls.some((c) => c.argv[0] === "hc" && c.argv[1] === "kill" && c.argv[2] === "t9"));
});

test("runWork: 子が結果を書かずに終わったら error で、hc kill を呼ばない", async () => {
  const io = makeIo({ childExits: true });
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /status: error/);
  assert.ok(!io.calls.some((c) => c.argv[1] === "kill"));
});

test("runWork: 前後で refs が変わったら refs_changed に出る", async () => {
  const io = makeIo({ refsAfter: "refs/heads/main bbb\n" });
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /refs_changed: refs\/heads\/main: aaa -> bbb/);
});

test("runWork: 待つ間 state.terminal に子が入り、終わったら消える", async () => {
  const state = { terminal: null };
  let during = null;
  const io = makeIo({ onWait: () => (during = state.terminal) });
  await runWork([TASK], ENV, io, state);
  assert.equal(during, "t9");
  assert.equal(state.terminal, null);
});

test("runWork: 止められて待ちが失敗しても、state.terminal は子を指したまま (シグナルの処理が後で読む)", async () => {
  const state = { terminal: null };
  const io = makeIo();
  const run = io.run;
  io.run = (argv, opts) => (argv[1] === "wait" ? { status: 143, stdout: "", stderr: "", error: null } : run(argv, opts));
  const out = await runWork([TASK], ENV, io, state);
  assert.match(out, /status: error/);
  assert.equal(state.terminal, "t9");
});

test("runWork: 締め切りなしの待ちは hc wait を短く区切る (シグナルの処理を長く待たせない)", async () => {
  const io = makeIo();
  await runWork([TASK], ENV, io);
  const wait = io.calls.find((c) => c.argv[1] === "wait").argv;
  assert.ok(Number(wait[wait.indexOf("--timeout") + 1]) <= 10);
});

test("interruptChild: 子がいれば hc interrupt を送り、いなければ何もしない", () => {
  const io = makeIo();
  interruptChild(io, { terminal: null });
  assert.equal(io.calls.length, 0);
  interruptChild(io, { terminal: "t9" });
  assert.deepEqual(io.calls[0].argv, ["hc", "interrupt", "t9"]);
});

test("runWork: 背景のタスクが残っていれば子を閉じずに次の turn を待ち、完了後に 1 回だけ hc kill する", async () => {
  const transcript = "/logs/c1.jsonl";
  const pendingLine = JSON.stringify({ type: "GENERIC", content: "Tool is running as a background task with task id: c1/task-1\n" });
  const finishedLine = JSON.stringify({ type: "SYSTEM_MESSAGE", content: 'Task id "c1/task-1" finished with result\n' });
  let sawTurn1Retry = false;
  const io = makeIo({
    onGet: () => ({ turn: 1 }),
    onWait({ waitCount, files, childName }) {
      const resPath = `/Users/u/.config/herdr-app/data/peer/${childName}/result.json`;
      if (waitCount === 1) {
        files.set(transcript, pendingLine);
        files.set(resPath, JSON.stringify({ status: "ok", text: "テストの完了を待っています。", conversationId: "c1", transcriptPath: transcript }));
        return { ended: true, reason: "status", status: "done", turn: 1 };
      }
      if (waitCount === 2) {
        // 2 回目の waitChild は initialTurn=1 なので turn: 1 は retry になる (turn 1 より後を待つ)
        sawTurn1Retry = true;
        return { ended: true, reason: "status", status: "done", turn: 1 };
      }
      files.set(transcript, `${pendingLine}\n${finishedLine}`);
      files.set(resPath, JSON.stringify({ status: "ok", text: "Status: DONE\n完了した", conversationId: "c1", transcriptPath: transcript }));
      return { ended: true, reason: "status", status: "done", turn: 2 };
    },
  });
  const out = await runWork([TASK], ENV, io);
  assert.equal(sawTurn1Retry, true);
  assert.match(out, /^===DIGEST===\nStatus: DONE\n完了した/);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "kill").length, 1);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "wait").length, 3);
  assert.equal(io.files.has("/Users/u/.config/herdr-app/data/peer/agy-implement-abc123/pending"), false);
});

test("runWork: transcript に背景のタスクが無ければ 1 回で返る", async () => {
  const transcript = "/logs/c2.jsonl";
  const io = makeIo({
    onWait({ files, childName }) {
      files.set(transcript, JSON.stringify({ content: "普通の出力" }));
      files.set(
        `/Users/u/.config/herdr-app/data/peer/${childName}/result.json`,
        JSON.stringify({ status: "ok", text: "Status: DONE", conversationId: "c2", transcriptPath: transcript }),
      );
      return { ended: true, reason: "status", status: "done", turn: 1 };
    },
  });
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /^===DIGEST===\nStatus: DONE/);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "wait").length, 1);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "kill").length, 1);
  assert.equal(io.files.has("/Users/u/.config/herdr-app/data/peer/agy-implement-abc123/pending"), false);
});

test("runWork: 背景のタスクが残り、1 回目が ended: false の途中結果でも hc get の turn より後を待つ", async () => {
  const transcript = "/logs/c3.jsonl";
  const pendingLine = JSON.stringify({ type: "GENERIC", content: "Tool is running as a background task with task id: c3/task-1\n" });
  const finishedLine = JSON.stringify({ type: "SYSTEM_MESSAGE", content: 'Task id "c3/task-1" finished with result\n' });
  let sawTurn1Retry = false;
  const io = makeIo({
    onGet: () => ({ turn: 1 }),
    onWait({ waitCount, files, childName }) {
      const resPath = `/Users/u/.config/herdr-app/data/peer/${childName}/result.json`;
      if (waitCount === 1) {
        files.set(transcript, pendingLine);
        files.set(resPath, JSON.stringify({ status: "ok", text: "待機中", conversationId: "c3", transcriptPath: transcript }));
        return { ended: false, reason: "timeout", status: "working", turn: 0 };
      }
      if (waitCount === 2) {
        sawTurn1Retry = true;
        return { ended: true, reason: "status", status: "done", turn: 1 };
      }
      files.set(transcript, `${pendingLine}\n${finishedLine}`);
      files.set(resPath, JSON.stringify({ status: "ok", text: "Status: DONE\n終わった", conversationId: "c3", transcriptPath: transcript }));
      return { ended: true, reason: "status", status: "done", turn: 2 };
    },
  });
  const out = await runWork([TASK], ENV, io);
  assert.equal(sawTurn1Retry, true);
  assert.match(out, /^===DIGEST===\nStatus: DONE\n終わった/);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "get").length, 1);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "wait").length, 3);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "kill").length, 1);
  assert.equal(io.files.has("/Users/u/.config/herdr-app/data/peer/agy-implement-abc123/pending"), false);
});

test("runWork: hc get が失敗するか turn が数でなければ 1 回目の結果を返し pending が残らない", async () => {
  const transcript = "/logs/c4.jsonl";
  const pendingLine = JSON.stringify({ type: "GENERIC", content: "Tool is running as a background task with task id: c4/task-1\n" });
  for (const badGet of [{ status: 1, stdout: "", stderr: "fail", error: null }, { status: "done" }]) {
    const io = makeIo({
      onGet: () => badGet,
      onWait({ files, childName }) {
        files.set(transcript, pendingLine);
        files.set(
          `/Users/u/.config/herdr-app/data/peer/${childName}/result.json`,
          JSON.stringify({ status: "ok", text: "1回目の結果", conversationId: "c4", transcriptPath: transcript }),
        );
        return { ended: true, reason: "status", status: "done", turn: 1 };
      },
    });
    const out = await runWork([TASK], ENV, io);
    assert.match(out, /^===DIGEST===\n1回目の結果/);
    assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "wait").length, 1);
    assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "kill").length, 1);
    assert.equal(io.files.has("/Users/u/.config/herdr-app/data/peer/agy-implement-abc123/pending"), false);
  }
});

test("runWork: 背景のタスクが残っていても、1 回目の digest に Status: DONE があれば 1 回で返り、hc get を呼ばず、pending が残らない", async () => {
  const transcript = "/logs/c5.jsonl";
  const pendingLine = JSON.stringify({ type: "GENERIC", content: "Tool is running as a background task with task id: c5/task-1\n" });
  const io = makeIo({
    onWait({ files, childName }) {
      files.set(transcript, pendingLine);
      files.set(
        `/Users/u/.config/herdr-app/data/peer/${childName}/result.json`,
        JSON.stringify({ status: "ok", text: "Status: DONE\nサーバーは起動したまま", conversationId: "c5", transcriptPath: transcript }),
      );
      return { ended: true, reason: "status", status: "done", turn: 1 };
    },
  });
  const out = await runWork([TASK], ENV, io);
  assert.match(out, /^===DIGEST===\nStatus: DONE\nサーバーは起動したまま/);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "wait").length, 1);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "get").length, 0);
  assert.equal(io.calls.filter((c) => c.argv[0] === "hc" && c.argv[1] === "kill").length, 1);
  assert.equal(io.files.has("/Users/u/.config/herdr-app/data/peer/agy-implement-abc123/pending"), false);
});
