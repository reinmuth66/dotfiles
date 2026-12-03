// herdr-record.mjs: Claude Code のサブエージェントを herdr-app の data/ に書き出す
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { record } from "./herdr-record.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "herdr-record.mjs");
const tmp = mkdtempSync(join(tmpdir(), "herdr-record-"));
const app = join(tmp, "app");

const readJson = (rel) => JSON.parse(readFileSync(join(app, rel), "utf8"));
const env = (id = "t1") => ({ HC_TERMINAL_ID: id, HERDR_APP_HOME: app, HOME: tmp });
const subagent = (name, id, type = "Explore") => ({
  hook_event_name: name,
  session_id: "abc",
  cwd: "/r",
  agent_id: id,
  agent_type: type,
});

function runProcess(event, e, path = script) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path], { env: { PATH: process.env.PATH, ...e } });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(typeof event === "string" ? event : JSON.stringify(event));
  });
}

test("書いたものに actions が無く、PostToolUse を受けても何も書かない", () => {
  record(subagent("SubagentStart", "a0"), env("t2"), 10);
  const a = readJson("data/activity/t2.json");
  assert.deepEqual([a.terminal, a.session_id, a.cwd], ["t2", "abc", "/r"]);
  assert.equal(Object.hasOwn(a, "actions"), false);
  record({ hook_event_name: "PostToolUse", session_id: "abc", cwd: "/r", tool_name: "Edit", tool_input: { file_path: "/r/x" } }, env("t3"), 20);
  assert.equal(existsSync(join(app, "data/activity/t3.json")), false);
});

test("サブエージェントの開始と終了", () => {
  record(subagent("SubagentStart", "a1"), env("t7"), 10);
  assert.equal(readJson("data/activity/t7.json").subagents[0].status, "working");
  record(subagent("SubagentStop", "a1"), env("t7"), 20);
  assert.deepEqual(readJson("data/activity/t7.json").subagents[0], { id: "a1", type: "Explore", status: "done", started_at: 10, ended_at: 20 });
});

test("終わったサブエージェントは 10 件まで、動いているものは残す", () => {
  record(subagent("SubagentStart", "w"), env("t10"), 0);
  for (let i = 0; i < 12; i++) {
    record(subagent("SubagentStart", `d${i}`), env("t10"), i + 1);
    record(subagent("SubagentStop", `d${i}`), env("t10"), i + 2);
  }
  const s = readJson("data/activity/t10.json").subagents;
  assert.equal(s.filter((x) => x.status === "done").length, 10);
  assert.deepEqual(
    s.filter((x) => x.status === "working").map((x) => x.id),
    ["w"],
  );
  assert.equal(s.some((x) => x.id === "d0" || x.id === "d1"), false);
});

test("SessionStart の clear で空にする", () => {
  record(subagent("SubagentStart", "a1"), env("t1"), 1000);
  record({ hook_event_name: "SessionStart", session_id: "new", cwd: "/r", source: "clear" }, env("t1"), 3000);
  const a = readJson("data/activity/t1.json");
  assert.equal(Object.hasOwn(a, "actions"), false);
  assert.deepEqual([a.subagents, a.session_id], [[], "new"]);
});

test("SessionStart で、7 日より古い他の端末の activity、sessions を消す", () => {
  const home = join(tmp, "prune");
  const d = join(home, "data");
  const e = { HC_TERMINAL_ID: "cur", HERDR_APP_HOME: home, HOME: tmp };
  const now = Date.now();
  const old = (now - 8 * 24 * 3600 * 1000) / 1000;
  const recent = (now - 6 * 24 * 3600 * 1000) / 1000;
  const put = (rel, age) => {
    const p = join(d, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, "{}");
    utimesSync(p, age, age);
  };
  for (const t of ["old", "new", "cur"]) {
    const age = t === "new" ? recent : old;
    put(`activity/${t}.json`, age);
    put(`sessions/${t}.json`, age);
  }
  // data/ の外を指すリンクはたどらず消さない。ID の形でない名前、ロック中の端末も消さない
  const outside = join(tmp, "prune-outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "keep.json"), "{}");
  utimesSync(join(outside, "keep.json"), old, old);
  symlinkSync(join(outside, "keep.json"), join(d, "activity/link.json"));
  put("sessions/.x.json", old);
  put("activity/locked.json", old);
  mkdirSync(join(d, "activity/.locked.lock"));

  record({ hook_event_name: "SessionStart", session_id: "s", cwd: "/r", source: "startup" }, e, now);
  const ls = (rel) => readdirSync(join(d, rel)).sort();
  assert.deepEqual(ls("activity"), [".locked.lock", "cur.json", "link.json", "locked.json", "new.json"]);
  assert.deepEqual(ls("sessions"), [".x.json", "cur.json", "new.json"]);
  assert.equal(existsSync(join(outside, "keep.json")), true);
});

test("SubagentStart では古いファイルを消さない", () => {
  const home = join(tmp, "prune-subagent");
  const p = join(home, "data/sessions/old.json");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "{}");
  const old = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
  utimesSync(p, old, old);
  record(subagent("SubagentStart", "a1"), { HC_TERMINAL_ID: "cur", HERDR_APP_HOME: home, HOME: tmp }, Date.now());
  assert.equal(existsSync(p), true);
});

test("SessionStart の resume では消さない", () => {
  record(subagent("SubagentStart", "a1"), env("t5"), 1000);
  record({ hook_event_name: "SessionStart", session_id: "abc", cwd: "/r", source: "resume" }, env("t5"), 3000);
  assert.equal(readJson("data/activity/t5.json").subagents.length, 1);
});

test("形に合わない HC_TERMINAL_ID では何も書かない", () => {
  for (const id of ["../x", "", "a/b", "-x", ".x"]) record(subagent("SubagentStart", "a1"), env(id), 1);
  record(subagent("SubagentStart", "a1"), { HERDR_APP_HOME: app, HOME: tmp }, 1);
  assert.equal(existsSync(join(app, "data/x.json")), false);
  assert.deepEqual(
    readdirSync(join(app, "data/activity")).filter((f) => !/^t\d+\.json$/.test(f)),
    [],
  );
});

test("HERDR_APP_HOME がなければ ~/.config/herdr-app に書く", () => {
  record(subagent("SubagentStart", "a1"), { HC_TERMINAL_ID: "h1", HOME: tmp }, 1);
  assert.equal(existsSync(join(tmp, ".config/herdr-app/data/activity/h1.json")), true);
});

test("ロックが取れなければ何も書かない。60 秒より古いロックは消して取る", () => {
  const lock = join(app, "data/activity/.t11.lock");
  mkdirSync(lock, { recursive: true });
  const t0 = Date.now();
  record(subagent("SubagentStart", "a1"), env("t11"), 1);
  assert.ok(Date.now() - t0 >= 1900);
  assert.equal(existsSync(join(app, "data/activity/t11.json")), false);
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(lock, old, old);
  record(subagent("SubagentStart", "a1"), env("t11"), 2);
  assert.equal(readJson("data/activity/t11.json").subagents.length, 1);
  assert.equal(existsSync(lock), false);
});

test("同時に 10 個走っても、subagents が 10 件残り、JSON が壊れない", async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => runProcess(subagent("SubagentStart", `a${i}`), env("t9"))));
  for (const r of rs) assert.deepEqual([r.code, r.stdout], [0, ""]);
  assert.equal(readJson("data/activity/t9.json").subagents.length, 10);
});

test("古いロックを 10 個が同時に見ても、subagents が 10 件残る", async () => {
  const lock = join(app, "data/activity/.t15.lock");
  mkdirSync(lock, { recursive: true });
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(lock, old, old);
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => runProcess(subagent("SubagentStart", `a${i}`), env("t15"))));
  for (const r of rs) assert.deepEqual([r.code, r.stdout], [0, ""]);
  assert.equal(readJson("data/activity/t15.json").subagents.length, 10);
  assert.deepEqual(
    readdirSync(join(app, "data/activity")).filter((f) => f.includes("t15") && f !== "t15.json"),
    [],
  );
});

test("直接実行: 壊れた入力でも標準出力に何も出さず 0 で終わる", async () => {
  for (const input of ["not json", "", "null", "[]"]) {
    assert.deepEqual(await runProcess(input, env("t12")), { code: 0, stdout: "" });
  }
  assert.deepEqual(await runProcess(subagent("SubagentStart", "a1"), { HC_TERMINAL_ID: "t12", HERDR_APP_HOME: "/dev/null/x", HOME: tmp }), {
    code: 0,
    stdout: "",
  });
});

test("直接実行: シンボリックリンク越しでも動く", async () => {
  const link = join(tmp, "link-herdr-record.mjs");
  symlinkSync(script, link);
  assert.deepEqual(await runProcess(subagent("SubagentStart", "a1"), env("t13"), link), { code: 0, stdout: "" });
  assert.equal(readJson("data/activity/t13.json").subagents.length, 1);
});

test("agy の hook 形式 (SessionStart) を記録し {} を返す", async () => {
  const start = await runProcess({ hookEventName: "SessionStart", conversationId: "c1", cwd: "/r" }, env("t-agy"));
  assert.deepEqual(start, { code: 0, stdout: "{}\n" });
  const a = readJson("data/activity/t-agy.json");
  assert.deepEqual([a.terminal, a.session_id, a.cwd, a.subagents], ["t-agy", "c1", "/r", []]);
  assert.equal(Object.hasOwn(a, "actions"), false);
});
