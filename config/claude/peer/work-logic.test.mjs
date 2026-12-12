import assert from "node:assert/strict";
import test from "node:test";
import {
  AGY_RULES,
  REVIEW_RULES,
  DEFAULT_MODEL,
  buildPrompt,
  formatReturn,
  fromPeer,
  gitHooksEnv,
  isAllowedDir,
  isLiveTerminal,
  shouldClose,
  modelFrom,
  outsideWrites,
  pendingBackgroundTasks,
  shouldWaitNextTurn,
  resolvePath,
  sandboxProfile,
  sandboxPrefix,
  agyWorkArgs,
  dataDirFrom,
  parseWorktrees,
  refsChanged,
  refsSnapshot,
  reportFileFrom,
  reportOutsideTmp,
  roleFrom,
  transcriptPath,
  treeChanged,
  treeSnapshot,
  workDirFrom,
} from "./work-logic.mjs";

test("workDirFrom: 指示の行を取り、なければ cwd", () => {
  assert.equal(workDirFrom("計画: x\n作業ディレクトリ: /r/wt  \n", "/r"), "/r/wt");
  assert.equal(workDirFrom("作業ディレクトリ：/r/wt\n", "/r"), "/r/wt");
  assert.equal(workDirFrom("作業ディレクトリ: `/r/wt`\n", "/r"), "/r/wt");
  assert.equal(workDirFrom("作業ディレクトリ:\n/r/wt\n", "/r"), "/r");
  assert.equal(workDirFrom("作業ディレクトリ:   \n/r/wt\n", "/r"), "/r");
  assert.equal(workDirFrom("なし", "/r"), "/r");
});
test("isAllowedDir: cwd の中と worktree の中だけ (Review Focus 4)", () => {
  const wts = ["/r", "/r-wt/feat"];
  assert.equal(isAllowedDir("/r", "/r", wts), true);
  assert.equal(isAllowedDir("/r/sub", "/r", wts), true);
  assert.equal(isAllowedDir("/r-wt/feat/a", "/r", wts), true);
  assert.equal(isAllowedDir("/r-evil", "/r", wts), false);
  assert.equal(isAllowedDir("/r/../etc", "/r", wts), false);
  assert.equal(isAllowedDir("/r-wt", "/r", wts), false);
});
test("resolvePath: POSIX の path.resolve と同じ", () => {
  assert.equal(resolvePath("/r/../etc"), "/etc");
  assert.equal(resolvePath("/r", "a/./b/"), "/r/a/b");
  assert.equal(resolvePath("/r", "/x"), "/x");
  assert.equal(resolvePath("/r", "../../.."), "/");
});
test("parseWorktrees: porcelain の worktree の行", () => {
  assert.deepEqual(parseWorktrees("worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /r-wt/feat\nHEAD def\n"), ["/r", "/r-wt/feat"]);
});
test("modelFrom: 指示の行を取り、なければ hydrogen の medium、不正なら error", () => {
  assert.deepEqual(modelFrom("作業ディレクトリ: /r\nモデル: gemini-3.8-flash-high \n"), { model: "gemini-3.8-flash-high" });
  assert.deepEqual(modelFrom("作業ディレクトリ: /r"), { model: "gemini-4-hydrogen-medium" });
  assert.equal(DEFAULT_MODEL, "gemini-4-hydrogen-medium");
  assert.ok("error" in modelFrom("モデル: x; rm -rf /"));
  assert.ok("error" in modelFrom("モデル: Gemini 4"));
});
test("gitHooksEnv: core.hooksPath と push 無効化を環境で向ける", () => {
  assert.deepEqual(gitHooksEnv("/m/git-hooks"), {
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: "/m/git-hooks",
    GIT_CONFIG_KEY_1: "url.agy-push-blocked:.pushInsteadOf",
    GIT_CONFIG_VALUE_1: "",
  });
});
test("refsChanged: 増えた、消えた、変わった ref と INDEX (利用者の決定)", () => {
  const before = refsSnapshot("aaa\n", "refs/heads/main aaa\nrefs/tags/v1 ttt\nINDEX idx1\n");
  assert.deepEqual(refsChanged(before, before), []);
  const after = refsSnapshot("bbb\n", "refs/heads/main bbb\nrefs/heads/x ccc\nINDEX idx2\n");
  assert.deepEqual(refsChanged(before, after).sort(), [
    "HEAD: aaa -> bbb",
    "INDEX: idx1 -> idx2",
    "refs/heads/main: aaa -> bbb",
    "refs/heads/x: - -> ccc",
    "refs/tags/v1: ttt -> -",
  ]);
});
test("outsideWrites: transcript の書き込みのうち作業ディレクトリの外", () => {
  const line = (name, args) => JSON.stringify({ step_index: 1, tool_calls: [{ name, args }] });
  const t = [
    line("write_file", { Path: JSON.stringify("/r/a.txt"), Content: '"x"' }),
    line("write_file", { Path: JSON.stringify("/tmp/outside.txt"), Content: '"x"' }),
    line("read_file", { Path: JSON.stringify("/etc/hosts") }),
    line("replace_file_content", { TargetFile: "/r-evil/b" }),
    "not json",
    line("write_file", { Path: JSON.stringify("/tmp/outside.txt") }),
  ].join("\n");
  assert.deepEqual(outsideWrites(t, "/r"), ["/tmp/outside.txt", "/r-evil/b"]);
  assert.deepEqual(outsideWrites("", "/r"), []);
  // 確認役の報告ファイルは外にあっても出さない (ほかの外の書き込みは出す)
  assert.deepEqual(outsideWrites(t, "/r", "/tmp/outside.txt"), ["/r-evil/b"]);
});
test("buildPrompt: 規則を最後に足し、commit の禁止と Status の行を含む (Review Focus 2)", () => {
  const p = buildPrompt("やること");
  assert.ok(p.startsWith("やること") && p.endsWith(AGY_RULES));
  assert.match(AGY_RULES, /commit は頼んだ側が行う/);
  assert.doesNotMatch(AGY_RULES, /git には -C や -c/);
  assert.match(AGY_RULES, /Status: DONE \| DONE_WITH_CONCERNS \| BLOCKED \| NEEDS_CONTEXT/);
  assert.match(AGY_RULES, /作業ディレクトリの外/);
});
test("shouldClose: 依頼が終わった (ok) 生きた子だけ閉じ、timeout や終了した子は閉じない", () => {
  assert.equal(shouldClose({ status: "ok", terminal: "t-1", childStatus: "idle" }), true);
  assert.equal(shouldClose({ status: "timeout", terminal: "t-1", childStatus: "blocked" }), false);
  assert.equal(shouldClose({ status: "error", terminal: "t-1", childStatus: "exit" }), false);
  assert.equal(shouldClose({ status: "ok", terminal: null }), false);
});

test("isLiveTerminal: terminal があり childStatus が exit でなければ true", () => {
  assert.equal(isLiveTerminal({ terminal: "t-1", childStatus: "idle" }), true);
  assert.equal(isLiveTerminal({ terminal: "t-1", childStatus: "working" }), true);
  assert.equal(isLiveTerminal({ terminal: "t-1", childStatus: null }), true);
  assert.equal(isLiveTerminal({ terminal: "t-1", childStatus: "exit" }), false);
  assert.equal(isLiveTerminal({ terminal: "", childStatus: "idle" }), false);
  assert.equal(isLiveTerminal({ terminal: null, childStatus: "idle" }), false);
  assert.equal(isLiveTerminal(null), false);
});
test("fromPeer: peer の各 status を写す", () => {
  const ok = fromPeer(
    {
      status: "ok",
      terminal: "t-1",
      name: "agy-abc",
      text: "Status: DONE\n完了した",
      reason: "NO_TOOL_CALL",
      conversationId: "c1",
      transcriptPath: "/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript_full.jsonl",
      childStatus: "idle",
    },
    "/h",
  );
  assert.equal(ok.status, "ok");
  assert.equal(ok.digest, "Status: DONE\n完了した");
  assert.equal(ok.terminal, "agy-abc");
  assert.equal(ok.conversationId, "c1");
  assert.equal(ok.transcriptPath, "/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript_full.jsonl");
  assert.equal(ok.detail, "");
  assert.deepEqual(ok.refsChanged, []);
  assert.deepEqual(ok.outsideWrites, []);
  assert.deepEqual(ok.treeChanged, []);

  assert.equal(fromPeer({ status: "canceled", name: "agy-1", reason: "USER_CANCELED" }, "/h").status, "canceled");
  const to = fromPeer({ status: "timeout", name: "agy-1", reason: "待ち時間の上限を超えた" }, "/h");
  assert.equal(to.status, "timeout");
  assert.equal(to.detail, "待ち時間の上限を超えた");

  const nh = fromPeer({ status: "no-herdr", reason: "HC_TERMINAL_ID が無い" }, "/h");
  assert.equal(nh.status, "no-herdr");
  assert.equal(nh.detail, "HC_TERMINAL_ID が無い");

  for (const st of ["depth", "not-child", "spawn-failed", "error"]) {
    const r = fromPeer({ status: st, reason: `${st} の理由` }, "/h");
    assert.equal(r.status, "error");
    assert.equal(r.detail, `${st} の理由`);
  }
});
test("fromPeer: quota reached と authentication を判定する", () => {
  const q1 = fromPeer({ status: "error", reason: "Individual quota reached. Resets in 10h." }, "/h");
  assert.equal(q1.status, "quota");
  assert.match(q1.detail, /Resets in/);
  assert.match(formatReturn(q1, "/h"), /利用枠が尽きた/);

  const q2 = fromPeer({ status: "error", text: "Individual quota reached." }, "/h");
  assert.equal(q2.status, "quota");

  // 正常な応答本文に quota reached の語が含まれても quota に誤判定しない
  const qOk = fromPeer({ status: "ok", text: "quota reached の判定を追加した" }, "/h");
  assert.equal(qOk.status, "ok");

  const a1 = fromPeer({ status: "error", reason: "authentication failed" }, "/h");
  assert.equal(a1.status, "auth");
  assert.match(a1.detail, /authentication/);

  const a2 = fromPeer({ status: "error", text: "Authentication required" }, "/h");
  assert.equal(a2.status, "auth");

  // 正常な応答本文に authentication の語が含まれても auth に誤判定しない
  const normal = fromPeer({ status: "ok", text: "Added authentication middleware" }, "/h");
  assert.equal(normal.status, "ok");
});
test("fromPeer: transcriptPath が無ければ home と conversationId から補う、不正な入力は invalid-output", () => {
  const r = fromPeer({ status: "ok", terminal: "t-1", text: "ok", conversationId: "c1" }, "/h");
  assert.equal(r.terminal, "t-1");
  assert.equal(r.transcriptPath, "/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript.jsonl");
  assert.equal(fromPeer(null, "/h").status, "invalid-output");
});
const R = (o) => ({
  status: "ok",
  digest: "",
  terminal: null,
  conversationId: null,
  transcriptPath: null,
  refsChanged: [],
  outsideWrites: [],
  treeChanged: [],
  role: "implement",
  detail: "",
  ...o,
});
test("transcriptPath", () => {
  assert.equal(transcriptPath("/h", "c1"), "/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript.jsonl");
});
test("formatReturn: 形と切り詰め、terminal の行を出し gemini_tokens と denied は出さない", () => {
  const out = formatReturn(R({ digest: "x".repeat(9000), terminal: "agy-abc", conversationId: "c1" }), "/h");
  assert.match(out, /^===DIGEST===\n/);
  assert.match(out, /切り詰めた/);
  assert.match(
    out,
    /status: ok\nterminal: agy-abc\nconversation: c1\ntranscript: \/h\/\.gemini\/antigravity-cli\/brain\/c1\/\.system_generated\/logs\/transcript\.jsonl\nrefs_changed: -\noutside_writes: -\nverify: git status と git diff を確かめ、完了条件のテストを走らせ、計画書の commit を行う/,
  );
  assert.doesNotMatch(out, /gemini_tokens:/);
  assert.doesNotMatch(out, /denied:/);
});
test("formatReturn: refs や外への書き込みがあれば、META の前に警告を書く (利用者の決定)", () => {
  const out = formatReturn(R({ digest: "d", refsChanged: ["refs/heads/main: a -> b"], outsideWrites: ["/tmp/x"] }), "/h");
  assert.match(out, /refs_changed: refs\/heads\/main: a -> b/);
  assert.match(out, /outside_writes: \/tmp\/x/);
  assert.match(out, /警告: agy が git の ref か index を変えた[\s\S]*===META===/);
  assert.match(out, /警告: agy がファイルのツールで作業ディレクトリの外に書いた。そのファイルを確かめる \(シェルの書き込みはここに出ない\)[\s\S]*===META===/);
});
test("formatReturn: 失敗では git status を促し、起動前の失敗には付けない (Review Focus 5)", () => {
  const auth = formatReturn(R({ status: "auth" }), "/h");
  assert.match(auth, /agy を対話で起動してログインし直す/);
  assert.doesNotMatch(auth, /headless/);
  assert.match(auth, /git status/);
  assert.match(formatReturn(R({ status: "spawn-failed", detail: "ENOENT" }), "/h"), /ENOENT/);
  const bad = formatReturn(R({ status: "bad-model", detail: "モデルの指定が不正: x" }), "/h");
  assert.match(bad, /status: bad-model/);
  assert.match(bad, /モデルの指定が不正: x/);
  assert.doesNotMatch(bad, /ファイルが途中まで変わっている可能性がある/);
  const outside = formatReturn(R({ status: "outside", detail: "作業ディレクトリがセッションと worktree の外: /tmp" }), "/h");
  assert.match(outside, /status: outside/);
  assert.match(outside, /作業ディレクトリがセッションと worktree の外: \/tmp/);
  assert.doesNotMatch(outside, /ファイルが途中まで変わっている可能性がある/);
  const noHerdr = formatReturn(R({ status: "no-herdr", detail: "HC_TERMINAL_ID が無い" }), "/h");
  assert.match(noHerdr, /status: no-herdr/);
  assert.match(noHerdr, /herdr の外では peer work を使えない。Claude の実装役に戻す/);
  assert.doesNotMatch(noHerdr, /ファイルが途中まで変わっている可能性がある/);
});

test("roleFrom: 行が無ければ implement、review を読み、不正なら error", () => {
  assert.deepEqual(roleFrom("作業ディレクトリ: /r"), { role: "implement" });
  assert.deepEqual(roleFrom("役: review \n"), { role: "review" });
  assert.deepEqual(roleFrom("役: implement"), { role: "implement" });
  assert.ok("error" in roleFrom("役: reviewer"));
});
test("buildPrompt: review では確認役の規則に切り替わり、Status と テストの規則は付かない", () => {
  const p = buildPrompt("見て", "review");
  assert.ok(p.endsWith(REVIEW_RULES));
  assert.match(REVIEW_RULES, /読むだけ/);
  assert.match(REVIEW_RULES, /テストは走らせ直さない/);
  assert.match(REVIEW_RULES, /verdict/);
  assert.match(REVIEW_RULES, /commit は頼んだ側が行う/);
  assert.doesNotMatch(REVIEW_RULES, /Status: DONE/);
  assert.equal(buildPrompt("見て"), "見て" + AGY_RULES);
});
test("reportFileFrom: 作業ディレクトリからの絶対 path にし、行が無ければ null", () => {
  assert.equal(reportFileFrom("報告ファイル: /r/out/rep.md", "/r"), "/r/out/rep.md");
  assert.equal(reportFileFrom("報告ファイル: out/rep.md", "/r"), "/r/out/rep.md");
  assert.equal(reportFileFrom("なし", "/r"), null);
});
test("treeChanged: 作業ツリーが変わったら出し、報告ファイルだけは除く", () => {
  const before = treeSnapshot([{ path: "a.txt", hash: "h1" }]);
  assert.deepEqual(treeChanged(before, before, null, "/r"), []);
  const after = treeSnapshot([
    { path: "a.txt", hash: "h2" },
    { path: "b.txt", hash: "h3" },
    { path: "rep.md", hash: "h4" },
  ]);
  assert.deepEqual(treeChanged(before, after, "/r/rep.md", "/r"), ["a.txt: h1 -> h2", "b.txt: - -> h3"]);
  assert.equal(treeChanged(before, treeSnapshot([]), null, "/r")[0], "a.txt: h1 -> -");
});
test("formatReturn: review では tree_changed と警告を出し、implement には出さない", () => {
  const ok = formatReturn(R({ digest: "d", role: "review" }), "/h");
  assert.match(ok, /outside_writes: -\ntree_changed: -\nverify: tree_changed が - であること/);
  const bad = formatReturn(R({ digest: "d", role: "review", treeChanged: ["a.txt: h1 -> h2"] }), "/h");
  assert.match(bad, /tree_changed: a\.txt: h1 -> h2/);
  assert.match(bad, /警告: 確認役の agy が作業ツリーのファイルを変えた[\s\S]*===META===/);
  assert.doesNotMatch(formatReturn(R({ digest: "d" }), "/h"), /tree_changed/);
  const role = formatReturn(R({ status: "bad-role", detail: "役の指定が不正: x" }), "/h");
  assert.doesNotMatch(role, /ファイルが途中まで変わっている可能性がある/);
});

test("sandboxProfile: 実装役は WORK を許し、確認役は WORK を許さず REPORT だけ", () => {
  const impl = sandboxProfile("implement", false);
  assert.match(impl, /^\(version 1\)\s*\(allow default\)\s*\(deny file-write\*\)/);
  assert.match(impl, /\(subpath \(param "WORK"\)\)/);
  assert.doesNotMatch(impl, /REPORT/);
  for (const p of [
    '(subpath (param "TMP"))',
    '(subpath "/private/tmp")',
    '(subpath "/dev")',
    '"/.gemini"',
    '"/Library/Application Support/antigravity"',
    '"/Library/Caches/antigravity"',
    '(subpath (param "DATA"))',
    '"/.cache"',
  ]) {
    assert.ok(impl.includes(p), p);
  }
  const review = sandboxProfile("review", true);
  assert.doesNotMatch(review, /param "WORK"/);
  assert.match(review, /\(literal \(param "REPORT"\)\)/);
  assert.doesNotMatch(sandboxProfile("review", false), /REPORT/);
});

test("sandboxPrefix: パスは -D の 1 引数のまま渡し、プロファイルの文に混ぜない", () => {
  const args = sandboxPrefix({
    role: "implement",
    workDir: "/w/日本 語",
    reportFile: null,
    tmpDir: "/private/var/folders/x/T",
    home: "/Users/u",
    dataDir: "/Users/u/.config/herdr-app/data",
  });
  assert.equal(args[0], "sandbox-exec");
  assert.equal(args[1], "-p");
  assert.ok(args.includes("WORK=/w/日本 語"));
  assert.ok(args.includes("TMP=/private/var/folders/x/T"));
  assert.ok(args.includes("HOME=/Users/u"));
  assert.ok(args.includes("DATA=/Users/u/.config/herdr-app/data"));
  assert.ok(!args[2].includes("/w/"));
  assert.ok(!args.some((a) => a.startsWith("REPORT=")));
  const review = sandboxPrefix({ role: "review", workDir: "/w", reportFile: "/w/r.md", tmpDir: "/t", home: "/h", dataDir: "/d" });
  assert.ok(review.includes("REPORT=/w/r.md"));
  assert.match(review[2], /literal \(param "REPORT"\)/);
});

test("sandboxPrefix: Linux は peer-sandbox に書ける場所を --rw で 1 つずつ渡す", () => {
  const base = { platform: "linux", tmpDir: "/tmp/x", home: "/home/u", dataDir: "/home/u/.config/herdr-app/data" };
  const impl = sandboxPrefix({ ...base, role: "implement", workDir: "/w/日本 語", reportFile: null });
  assert.equal(impl[0], "peer-sandbox");
  assert.equal(impl.at(-1), "--");
  const rw = impl.slice(1, -1).filter((_, i) => i % 2 === 1);
  assert.ok(impl.slice(1, -1).every((a, i) => i % 2 === 1 || a === "--rw"));
  assert.deepEqual(rw, ["/w/日本 語", "/tmp/x", "/tmp", "/dev", "/home/u/.gemini", "/home/u/.config/herdr-app/data", "/home/u/.cache"]);
  const review = sandboxPrefix({ ...base, role: "review", workDir: "/w", reportFile: "/w/r.md" });
  assert.ok(review.includes("/w/r.md"));
  assert.ok(!review.includes("/w"));
  assert.ok(!sandboxPrefix({ ...base, role: "review", workDir: "/w", reportFile: null }).includes("/w"));
});

test("reportOutsideTmp: 一時フォルダと /tmp の中は false", () => {
  assert.equal(reportOutsideTmp("/tmp/x/T/r.md", "/tmp/x/T"), false);
  assert.equal(reportOutsideTmp("/tmp/s/r.md", "/var/t"), false);
  assert.equal(reportOutsideTmp("/tmpfoo/r.md", "/var/t"), true);
  assert.equal(reportOutsideTmp("/w/r.md", "/tmp"), true);
  assert.equal(reportOutsideTmp(null, "/tmp"), false);
});

test("agyWorkArgs と dataDirFrom", () => {
  assert.deepEqual(agyWorkArgs("/w"), ["--dangerously-skip-permissions", "--settings", '{"trustedWorkspaces":["/w"]}']);
  assert.equal(dataDirFrom({ HOME: "/Users/u" }), "/Users/u/.config/herdr-app/data");
  assert.equal(dataDirFrom({ HOME: "/Users/u", HERDR_APP_HOME: "/h" }), "/h/data");
});

test("pendingBackgroundTasks: 背景に回った id を返し、finished と canceled を除き、still running と壊れた行を無視する", () => {
  const id1 = "4b39c66d-6b53-4ae6-a67e-7b07ce639302/task-1";
  const id2 = "4b39c66d-6b53-4ae6-a67e-7b07ce639302/task-2";
  const id3 = "4b39c66d-6b53-4ae6-a67e-7b07ce639302/task-3";
  const idIgnored = "4b39c66d-6b53-4ae6-a67e-7b07ce639302/task-99";
  const jsonl = [
    "not json",
    JSON.stringify({ type: "GENERIC", content: 123 }),
    JSON.stringify({ type: "GENERIC", content: `Tool is running as a background task with task id: ${id1}\nwaiting...` }),
    JSON.stringify({ type: "GENERIC", content: `Tool is running as a background task with task id: ${id2}\nwaiting...` }),
    JSON.stringify({ type: "GENERIC", content: `Tool is running as a background task with task id: ${id3}\nwaiting...` }),
    JSON.stringify({ type: "GENERIC", content: `Background command is still running after 30s (${id1})` }),
    JSON.stringify({ type: "PLANNER_RESPONSE", content: `Tool is running as a background task with task id: ${idIgnored}\n` }),
    JSON.stringify({ type: "GENERIC", content: `Showing lines 1-20 of 20\n15: Tool is running as a background task with task id: ${idIgnored}\n` }),
    JSON.stringify({ type: "GENERIC", content: `Task id "${id1}" finished with result\nnot a system message` }),
    JSON.stringify({ type: "SYSTEM_MESSAGE", content: `Task id "${id2}" finished with result\nok` }),
    JSON.stringify({ type: "SYSTEM_MESSAGE", content: `Task id "${id3}" was canceled with result\ncanceled` }),
  ].join("\n");
  assert.deepEqual(pendingBackgroundTasks(jsonl), [id1]);
  assert.deepEqual(pendingBackgroundTasks(""), []);
});

test("shouldWaitNextTurn: 実装役は Status: の行があれば待たず、確認役は背景のタスクがあれば待つ", () => {
  const tasks = ["c1/task-1"];
  assert.equal(shouldWaitNextTurn({ role: "implement", digest: "途中", pendingTasks: [] }), false);
  assert.equal(shouldWaitNextTurn({ role: "review", digest: "APPROVE", pendingTasks: [] }), false);
  assert.equal(shouldWaitNextTurn({ role: "implement", digest: "Status: DONE\n完了", pendingTasks: tasks }), false);
  assert.equal(shouldWaitNextTurn({ role: "implement", digest: "前置き\nStatus: BLOCKED\n理由", pendingTasks: tasks }), false);
  assert.equal(shouldWaitNextTurn({ role: "implement", digest: "途中 (Status: DONE ではない)", pendingTasks: tasks }), true);
  assert.equal(shouldWaitNextTurn({ role: "implement", digest: "テスト待ち", pendingTasks: tasks }), true);
  assert.equal(shouldWaitNextTurn({ role: "review", digest: "Status: DONE", pendingTasks: tasks }), true);
});
