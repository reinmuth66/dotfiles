import { test } from "node:test";
import assert from "node:assert/strict";
import { interruptChild, runWork } from "./work.mjs";

const ENV = { HC_TERMINAL_ID: "t1", HOME: "/Users/u", TMPDIR: "/var/folders/x/T/" };
const TASK = "/s/task.md";

// git と hc の答えを差し替えた io。refsAfter を渡すと、子が動いた後の for-each-ref の答えが変わる
function makeIo({ delegation, refsAfter = null, childExits = false, onWait = null, platform = "darwin", existing = [] } = {}) {
  const files = new Map([[TASK, delegation ?? "作業ディレクトリ: /w\n実装して"]]);
  const calls = [];
  let started = false;
  let childName = null;
  let nowMs = 0;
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
        onWait?.();
        if (childExits) return ok(JSON.stringify({ ended: true, reason: "exit", exit_code: 1 }));
        files.set(`/Users/u/.config/herdr-app/data/peer/${childName}/result.json`, JSON.stringify({ status: "ok", text: "Status: DONE" }));
        return ok(JSON.stringify({ ended: true, reason: "status", status: "done", turn: 1 }));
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

test("runWork: 子の名前に役が入る (herdr の枠が agy · 役 と出す)", async () => {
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
