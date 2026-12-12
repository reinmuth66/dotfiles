// `peer work <依頼ファイル>`: agy に実装か確認を任せる。親 (Claude Code) は Bash の背景実行で呼ぶ。
// 委任の行を確かめ、前後の git を写し、sandbox (macOS は sandbox-exec、Linux は landrun) の中の子の agy に渡して待ち、DIGEST/META の文を返す。
// 判断の部分は ./work-logic.mjs、子の起動と待ちは ./child.mjs (peer ask と共有)。
import { fileURLToPath } from "node:url";
import { forwardEnv, parseHcJson, refuseDepth, taskPrompt } from "./logic.mjs";
import { startChild, waitChild } from "./child.mjs";
import {
  agyWorkArgs,
  buildPrompt,
  dataDirFrom,
  formatReturn,
  fromPeer,
  gitHooksEnv,
  isAllowedDir,
  isLiveTerminal,
  modelFrom,
  outsideWrites,
  parseWorktrees,
  pendingBackgroundTasks,
  refsChanged,
  refsSnapshot,
  reportFileFrom,
  reportOutsideTmp,
  roleFrom,
  sandboxPrefix,
  shouldClose,
  shouldWaitNextTurn,
  treeChanged,
  treeSnapshot,
  workDirFrom,
} from "./work-logic.mjs";

const HOOKS_DIR = fileURLToPath(new URL("./git-hooks", import.meta.url));
const READ_LIMIT = 4 * 1024 * 1024;

const errorText = (err) => (err instanceof Error ? err.message : String(err));

// 子を起動する前や異常のときの結果。formatReturn が読む形
const failure = (status, detail, role = "implement") => ({
  status,
  digest: "",
  terminal: null,
  conversationId: null,
  transcriptPath: null,
  refsChanged: [],
  outsideWrites: [],
  treeChanged: [],
  role,
  detail,
});

// 作業ディレクトリの git の refs、HEAD、index。git のリポジトリでなければ空
function snapshot(io, cwd) {
  const refs = io.run(["git", "for-each-ref", "--format=%(refname) %(objectname)"], { cwd });
  if (refs.status !== 0) return "";
  const head = io.run(["git", "rev-parse", "HEAD"], { cwd });
  const tree = io.run(["git", "write-tree"], { cwd });
  const extra = tree.status === 0 ? `\nINDEX ${tree.stdout.trim()}` : "";
  return refsSnapshot(head.status === 0 ? head.stdout : "-", `${refs.stdout}${extra}`);
}

// 作業ツリーで変わっているファイル (tracked の変更と削除、untracked) の path と内容の hash
function treeEntries(io, cwd) {
  const ls = io.run(["git", "ls-files", "-m", "-d", "-o", "--exclude-standard", "-z"], { cwd });
  if (ls.status !== 0) return "";
  const paths = [...new Set(ls.stdout.split("\0").filter(Boolean))];
  const present = paths.filter((p) => io.exists(`${cwd}/${p}`));
  const entries = paths.filter((p) => !present.includes(p)).map((path) => ({ path, hash: null }));
  if (present.length > 0) {
    const h = io.run(["git", "hash-object", "--", ...present], { cwd });
    if (h.status !== 0) throw new Error(`git hash-object が失敗: ${h.stderr.trim()}`);
    const hashes = h.stdout.split("\n");
    present.forEach((path, i) => entries.push({ path, hash: hashes[i] ?? null }));
  }
  return treeSnapshot(entries);
}

// 止められたとき (SIGTERM、SIGINT) に、動いている子へ止める操作を送る
export function interruptChild(io, state) {
  if (state.terminal) io.run(["hc", "interrupt", state.terminal]);
}

/**
 * `peer work` の本体。返り値は DIGEST/META の文。
 * @param {string[]} argv `["<依頼ファイル>"]`
 * @param {Record<string, string | undefined>} env
 * @param {object} io peer.mjs の defaultIo と同じ形 (run の cwd、realpath、exists を含む)
 * @param {{ terminal: string | null }} [state] 待っている間の子の端末。止められたときに interruptChild が読む
 */
export async function runWork(argv, env, io, state = { terminal: null }) {
  const home = env.HOME || io.homedir();
  const [taskFile] = argv;
  if (!taskFile || argv.length > 1) {
    return formatReturn(failure("error", "使い方: peer work <依頼ファイル>"), home);
  }
  const delegation = io.readFile(taskFile);
  if (delegation === null) return formatReturn(failure("error", `依頼ファイルを読めない: ${taskFile}`), home);

  const parent = env.HC_TERMINAL_ID;
  if (!parent) return formatReturn(failure("no-herdr", "HC_TERMINAL_ID が無い"), home);
  if (refuseDepth(env)) return formatReturn(failure("error", "子端末の中からは peer work を起動できない"), home);

  const sessionCwd = io.realpath(io.cwd()) ?? io.cwd();
  const workDir = io.realpath(workDirFrom(delegation, sessionCwd));
  if (workDir === null) {
    return formatReturn(failure("spawn-failed", `作業ディレクトリを解決できない: ${workDirFrom(delegation, sessionCwd)}`), home);
  }
  const wt = io.run(["git", "worktree", "list", "--porcelain"], { cwd: sessionCwd });
  const worktrees = wt.status === 0 ? parseWorktrees(wt.stdout) : [];
  if (!isAllowedDir(workDir, sessionCwd, worktrees)) {
    return formatReturn(failure("outside", `作業ディレクトリがセッションと worktree の外: ${workDir}`), home);
  }

  const chosen = modelFrom(delegation);
  if ("error" in chosen) return formatReturn(failure("bad-model", chosen.error), home);
  const picked = roleFrom(delegation);
  if ("error" in picked) return formatReturn(failure("bad-role", picked.error), home);
  const role = picked.role;
  const reportFile = reportFileFrom(delegation, workDir);

  try {
    const before = snapshot(io, workDir);
    const treeBefore = role === "review" ? treeEntries(io, workDir) : "";

    const tmpDir = io.realpath(env.TMPDIR || "/tmp") ?? "/private/tmp";
    const taskDir = `${tmpDir}/peer-tasks`;
    const taskPath = `${taskDir}/work-${io.randomId()}.md`;
    io.mkdir(taskDir);
    io.writeFile(taskPath, buildPrompt(delegation, role));
    // Landlock は無いファイルを書き込み先として許せないので、一時フォルダの外の報告ファイルは先に作る
    if (io.platform === "linux" && role === "review" && reportOutsideTmp(reportFile, tmpDir) && !io.exists(reportFile)) {
      io.writeFile(reportFile, "");
    }

    const started = startChild(io, {
      parent,
      home,
      target: "agy",
      // 役を名前に入れる。herdr のエージェントの枠が役 (`implement` など) を出す (workbench-side の peerChildLabel)
      name: `agy-${role}-${io.randomId()}`,
      model: chosen.model,
      cwd: workDir,
      prompt: taskPrompt(taskPath),
      env: {
        ...forwardEnv(env),
        ...gitHooksEnv(HOOKS_DIR),
        ...(role === "review" ? { PEER_ROLE: "review", ...(reportFile ? { PEER_REPORT: reportFile } : {}) } : {}),
      },
      prefix: sandboxPrefix({
        platform: io.platform,
        role,
        workDir,
        reportFile,
        tmpDir,
        home: io.realpath(home) ?? home,
        dataDir: io.realpath(dataDirFrom({ ...env, HOME: home })) ?? dataDirFrom({ ...env, HOME: home }),
      }),
      extraArgs: agyWorkArgs(workDir),
    });
    if ("error" in started) return formatReturn({ ...fromPeer(started.error, home), role }, home);

    // 子を閉じるまで消さない。止められて hc wait が失敗したときも、後で走るシグナルの処理が子を止められるように
    state.terminal = started.terminal;
    let initialTurn = started.initialTurn;
    let out;
    let r;
    while (true) {
      out = await waitChild(io, { ...started, initialTurn, deadlineMs: null });
      r = { ...fromPeer(out, home), refsChanged: [], outsideWrites: [], treeChanged: [], role };
      if (out.status !== "ok" || !isLiveTerminal(out) || !r.transcriptPath) break;

      // 結果を取りこぼさないよう、transcript を読む前に次の turn の待ちの準備をする
      io.removeFile(started.resultFile);
      io.writeFile(started.pendingFile, "");
      const text = io.readFile(r.transcriptPath);
      const tail = text !== null && text.length > READ_LIMIT ? text.slice(-READ_LIMIT) : text;
      if (tail === null || !shouldWaitNextTurn({ role, digest: r.digest, pendingTasks: pendingBackgroundTasks(tail) })) {
        io.removeFile(started.pendingFile);
        break;
      }
      const getRes = io.run(["hc", "get", started.terminal, "--json"]);
      const info = getRes.status === 0 ? parseHcJson(getRes.stdout) : null;
      if (typeof info?.turn !== "number" || !Number.isFinite(info.turn)) {
        io.removeFile(started.pendingFile);
        break;
      }
      initialTurn = info.turn;
    }

    // 結果を受け取ったら子を閉じる (子は依頼 1 つで終わる)
    if (shouldClose(out)) {
      io.run(["hc", "kill", out.terminal]);
      state.terminal = null;
    }

    // 比べられなくても agy の結果は捨てない
    try {
      r.refsChanged = refsChanged(before, snapshot(io, workDir));
    } catch (err) {
      r.refsChanged = [`比べられなかった: ${errorText(err)}`];
    }
    if (role === "review") {
      try {
        r.treeChanged = treeChanged(treeBefore, treeEntries(io, workDir), reportFile, workDir);
      } catch (err) {
        r.treeChanged = [`比べられなかった: ${errorText(err)}`];
      }
    }
    if (r.transcriptPath) {
      const text = io.readFile(r.transcriptPath);
      // 4 MiB を超えたら末尾を使う (切れた先頭の行は outsideWrites が読み飛ばす)
      r.outsideWrites =
        text === null
          ? ["transcript を読めなかった"]
          : outsideWrites(
              text.length > READ_LIMIT ? text.slice(-READ_LIMIT) : text,
              workDir,
              role === "review" ? reportFile : null,
            );
    }
    return formatReturn(r, home);
  } catch (err) {
    return formatReturn(failure("spawn-failed", errorText(err), role), home);
  }
}
