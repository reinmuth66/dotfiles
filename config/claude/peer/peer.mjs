// herdr の子端末として agy / claude を起動し、依頼して結果を待つ CLI (`peer ask`)。
// 判断ロジックは ./logic.mjs に置き、このファイルは hc / herdr-app とファイル IO を担う。
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildHcRunArgs,
  childArgv,
  childEnv,
  classifyWait,
  extractSpaceId,
  forwardEnv,
  makePeerOutput,
  parseAskArgs,
  parseHcJson,
  peerTabId,
  readResult,
  refuseDepth,
  stateDir,
  taskPrompt,
} from "./logic.mjs";

const RESULT_WAIT_MS = 10_000;
const RESULT_POLL_MS = 100;
const EXIT_RESULT_WAIT_MS = 2_000;
const RETRY_SLEEP_MS = 200;
// agy は起動の直後に一瞬 blocked になることがある。この時間だけ blocked が続いたら承認待ちと見なす
const BLOCKED_GRACE_MS = 10_000;
const BLOCKED_POLL_MS = 1_000;

const defaultIo = {
  run(argv, opts) {
    const res = spawnSync(argv[0], argv.slice(1), {
      encoding: "utf8",
      timeout: opts?.timeoutMs,
    });
    return {
      status: res.status ?? 1,
      stdout: res.stdout ?? "",
      stderr: res.stderr ?? "",
      error: res.error ? String(res.error.message || res.error) : null,
    };
  },
  mkdir(dir) {
    mkdirSync(dir, { recursive: true });
  },
  readFile(path) {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
  writeFile(path, text) {
    writeFileSync(path, text);
  },
  removeFile(path) {
    rmSync(path, { force: true });
  },
  now() {
    return Date.now();
  },
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  },
  randomId() {
    return randomBytes(3).toString("hex");
  },
  cwd() {
    return process.cwd();
  },
  homedir() {
    return homedir();
  },
};

function describeRunFailure(label, res) {
  const detail = (res.stderr || res.error || "").trim();
  return detail ? `${label}: ${detail}` : `${label} (終了コード ${res.status})`;
}

async function waitForResultFile(io, resultFile, maxWaitMs) {
  const deadline = io.now() + maxWaitMs;
  while (true) {
    const parsed = readResult(io.readFile(resultFile));
    if (parsed) return parsed;
    const remaining = deadline - io.now();
    if (remaining <= 0) return null;
    await io.sleep(Math.min(RESULT_POLL_MS, remaining));
  }
}

/**
 * `peer ask ...` を実行し、標準出力に返すオブジェクトを返す。
 * @param {string[]} argv サブコマンドを含む引数 (`["ask", ...]`)
 * @param {Record<string, string | undefined>} env
 * @param {typeof defaultIo} [io]
 */
export async function runPeer(argv, env, io = defaultIo) {
  const [subcommand, ...rest] = argv;
  if (subcommand !== "ask") {
    return makePeerOutput({
      status: "error",
      reason: subcommand
        ? `未知のサブコマンドです: ${subcommand}`
        : "サブコマンド (ask) が必要です",
    });
  }

  const parsed = parseAskArgs(rest);
  if ("error" in parsed) {
    return makePeerOutput({ status: "error", reason: parsed.error });
  }

  if (refuseDepth(env)) {
    return makePeerOutput({
      status: "depth",
      reason: "子端末の中からは peer を起動できない",
    });
  }

  const parent = typeof env?.HC_TERMINAL_ID === "string" ? env.HC_TERMINAL_ID : "";
  if (!parent) {
    return makePeerOutput({
      status: "no-herdr",
      reason: "HC_TERMINAL_ID が無いため herdr の外からは起動できない",
    });
  }

  const home = (typeof env?.HOME === "string" && env.HOME) || io.homedir();
  const prompt = taskPrompt(parsed.taskFile);

  let terminal;
  let childName;
  let resultFile;
  let pendingFile;
  let initialTurn = 0;

  if (parsed.target === "agy" || parsed.target === "claude") {
    childName = parsed.name || `${parsed.target}-${io.randomId()}`;
    const dir = stateDir(home, childName);
    resultFile = join(dir, "result.json");
    pendingFile = join(dir, "pending");

    io.mkdir(dir);
    io.removeFile(resultFile);
    io.writeFile(pendingFile, "");

    const parentGet = io.run(["hc", "get", parent, "--json"]);
    const spaceId =
      parentGet.status === 0 ? extractSpaceId(parseHcJson(parentGet.stdout)) : null;

    const envForChild = {
      ...childEnv({ resultFile, pendingFile, parent }, forwardEnv(env)),
      PEER_NAME: childName,
    };
    const childCmd = childArgv({
      program: parsed.target,
      model: parsed.model,
      taskText: prompt,
      env: envForChild,
    });
    const cwd = parsed.cwd || io.cwd();
    const runRes = io.run([
      "hc",
      ...buildHcRunArgs({
        name: childName,
        cwd,
        spaceId,
        tabId: peerTabId(parent),
        argv: childCmd,
      }),
    ]);
    const runJson = runRes.status === 0 ? parseHcJson(runRes.stdout) : null;
    if (!runJson || typeof runJson.address !== "string" || !runJson.address) {
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "spawn-failed",
        name: childName,
        reason: describeRunFailure("子端末の起動に失敗した", runRes),
      });
    }

    terminal = runJson.address;
    initialTurn = typeof runJson.turn === "number" ? runJson.turn : 0;

    if (!spaceId) {
      io.run([
        "herdr-app",
        "do",
        "terminal.keep",
        JSON.stringify({ terminal, place: "tab" }),
      ]);
    }
  } else {
    const getRes = io.run(["hc", "get", parsed.target, "--json"]);
    const info = getRes.status === 0 ? parseHcJson(getRes.stdout) : null;
    if (!info) {
      return makePeerOutput({
        status: "not-child",
        reason: describeRunFailure("指定された端末が見つからない", getRes),
      });
    }

    terminal =
      typeof info.address === "string" && info.address ? info.address : parsed.target;
    childName = typeof info.name === "string" && info.name ? info.name : null;

    if (info.parent !== parent) {
      return makePeerOutput({
        status: "not-child",
        terminal,
        name: childName,
        reason: "指定された端末はこの端末の子ではない",
      });
    }

    const dir = stateDir(home, childName || terminal);
    resultFile = join(dir, "result.json");
    pendingFile = join(dir, "pending");
    initialTurn = typeof info.turn === "number" ? info.turn : 0;

    io.mkdir(dir);
    io.removeFile(resultFile);
    io.writeFile(pendingFile, "");

    const sendRes = io.run(["hc", "send", terminal, prompt]);
    if (sendRes.status !== 0) {
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "error",
        terminal,
        name: childName,
        reason: describeRunFailure("子端末への送信に失敗した", sendRes),
      });
    }
  }

  const deadlineMs = io.now() + parsed.timeout * 1000;
  let lastChildStatus = null;
  let blockedSince = null;

  while (true) {
    const remainingMs = deadlineMs - io.now();
    if (remainingMs <= 0) {
      const late = readResult(io.readFile(resultFile));
      if (late) {
        return makePeerOutput({
          ...late,
          terminal,
          name: childName,
          childStatus: lastChildStatus,
        });
      }
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "timeout",
        terminal,
        name: childName,
        childStatus: lastChildStatus,
        reason: "待ち時間の上限を超えた",
      });
    }

    const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
    const waitRes = io.run(
      ["hc", "wait", terminal, "--timeout", String(remainingSec), "--json"],
      { timeoutMs: (remainingSec + 15) * 1000 },
    );
    const waitJson = parseHcJson(waitRes.stdout);
    if (!waitJson) {
      const late = readResult(io.readFile(resultFile));
      if (late) {
        return makePeerOutput({
          ...late,
          terminal,
          name: childName,
          childStatus: lastChildStatus,
        });
      }
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "error",
        terminal,
        name: childName,
        childStatus: lastChildStatus,
        reason: describeRunFailure("hc wait に失敗した", waitRes),
      });
    }

    const verdict = classifyWait(waitJson, initialTurn);
    if ("childStatus" in verdict && verdict.childStatus !== null) {
      lastChildStatus = verdict.childStatus;
    }

    if (verdict.action === "retry") {
      const early = readResult(io.readFile(resultFile));
      if (early) {
        return makePeerOutput({
          ...early,
          terminal,
          name: childName,
          childStatus: typeof waitJson.status === "string" ? waitJson.status : lastChildStatus,
        });
      }
      const left = deadlineMs - io.now();
      if (left <= 0) continue;
      await io.sleep(Math.min(RETRY_SLEEP_MS, left));
      continue;
    }

    if (verdict.action === "timeout" && verdict.childStatus === "blocked") {
      blockedSince ??= io.now();
      const left = deadlineMs - io.now();
      if (io.now() - blockedSince < BLOCKED_GRACE_MS && left > 0) {
        const early = readResult(io.readFile(resultFile));
        if (early) {
          return makePeerOutput({ ...early, terminal, name: childName, childStatus: "blocked" });
        }
        await io.sleep(Math.min(BLOCKED_POLL_MS, left));
        continue;
      }
    } else {
      blockedSince = null;
    }

    if (verdict.action === "timeout") {
      const late = readResult(io.readFile(resultFile));
      if (late) {
        return makePeerOutput({
          ...late,
          terminal,
          name: childName,
          childStatus: verdict.childStatus,
        });
      }
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "timeout",
        terminal,
        name: childName,
        childStatus: verdict.childStatus,
        reason:
          verdict.childStatus === "blocked"
            ? "子端末が承認待ちで止まった"
            : "待ち時間の上限を超えた",
      });
    }

    if (verdict.action === "exit") {
      const result = await waitForResultFile(io, resultFile, EXIT_RESULT_WAIT_MS);
      if (result) {
        return makePeerOutput({
          ...result,
          terminal,
          name: childName,
          childStatus: "exit",
        });
      }
      io.removeFile(pendingFile);
      const codeInfo =
        verdict.exitCode !== null
          ? `exit_code=${verdict.exitCode}`
          : verdict.signal !== null
            ? `signal=${verdict.signal}`
            : "終了コード不明";
      return makePeerOutput({
        status: "error",
        terminal,
        name: childName,
        childStatus: "exit",
        reason: `子端末が終了した (${codeInfo})`,
      });
    }

    if (verdict.action === "read-result") {
      const result = await waitForResultFile(io, resultFile, RESULT_WAIT_MS);
      if (result) {
        return makePeerOutput({
          ...result,
          terminal,
          name: childName,
          childStatus: verdict.childStatus,
        });
      }
      io.removeFile(pendingFile);
      return makePeerOutput({
        status: "error",
        terminal,
        name: childName,
        childStatus: verdict.childStatus,
        reason: "結果ファイル (result.json) が 10 秒以内に書かれなかった",
      });
    }

    io.removeFile(pendingFile);
    return makePeerOutput({
      status: "error",
      terminal,
      name: childName,
      childStatus: verdict.childStatus,
      reason: verdict.reason,
    });
  }
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  let output;
  try {
    output = await runPeer(process.argv.slice(2), process.env, defaultIo);
  } catch (err) {
    output = makePeerOutput({
      status: "error",
      reason: String(err instanceof Error ? err.message : err),
    });
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exitCode = output.status === "ok" ? 0 : 1;
}
