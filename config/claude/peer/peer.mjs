// herdr の子端末として agy / claude を起動し、依頼して結果を待つ CLI (`peer ask`、`peer work`)。
// 子の起動と待ちは ./child.mjs、peer work の本体は ./work.mjs、判断ロジックは ./logic.mjs にある。
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { defaultIo, describeRunFailure, startChild, waitChild } from "./child.mjs";
import { forwardEnv, makePeerOutput, parseAskArgs, parseHcJson, refuseDepth, stateDir, taskPrompt } from "./logic.mjs";
import { interruptChild, runWork } from "./work.mjs";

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
        : "サブコマンド (ask か work) が必要です",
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
    const started = startChild(io, {
      parent,
      home,
      target: parsed.target,
      name: parsed.name || `${parsed.target}-${io.randomId()}`,
      model: parsed.model,
      cwd: parsed.cwd || io.cwd(),
      prompt,
      env: forwardEnv(env),
    });
    if ("error" in started) return started.error;
    ({ terminal, childName, resultFile, pendingFile, initialTurn } = started);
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

  return waitChild(io, {
    terminal,
    childName,
    resultFile,
    pendingFile,
    initialTurn,
    deadlineMs: io.now() + parsed.timeout * 1000,
  });
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain() && process.argv[2] === "work") {
  const state = { terminal: null };
  // TaskStop などで止められたら、子に止める操作を送ってから終わる
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, () => {
      interruptChild(defaultIo, state);
      process.exit(sig === "SIGINT" ? 130 : 143);
    });
  }
  process.stdout.write(`${await runWork(process.argv.slice(3), process.env, defaultIo, state)}\n`);
  process.exitCode = 0;
} else if (isMain()) {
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
