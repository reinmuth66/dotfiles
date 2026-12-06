/**
 * Claude Code と agy を herdr の子端末として連携させる peer の純粋な判断ロジック。
 * Claude Code の mod の hooks からも読み込むため、Node の組み込みモジュールは使わない。
 */

/** 子プロセスへ渡す環境変数の名前 */
export const PEER_ENV = {
  result: "PEER_RESULT",
  pending: "PEER_PENDING",
  parent: "PEER_PARENT",
  depth: "PEER_DEPTH",
};

const ASK_OPTIONS = {
  "--task-file": "taskFile",
  "--model": "model",
  "--cwd": "cwd",
  "--timeout": "timeout",
  "--name": "name",
};

const VALID_STATUSES = new Set(["ok", "error", "canceled"]);

/**
 * `peer ask` の引数を解析する。
 * @param {string[]} argv
 */
export function parseAskArgs(argv) {
  const result = {
    target: null,
    taskFile: null,
    model: null,
    cwd: null,
    timeout: 1800,
    name: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = ASK_OPTIONS[arg];
      if (!key) {
        return { error: `未知のオプションです: ${arg}` };
      }
      if (i + 1 >= argv.length) {
        return { error: `${arg} の値がありません` };
      }
      const val = argv[++i];
      if (key === "timeout") {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) {
          return { error: `--timeout は正の数値で指定してください: ${val}` };
        }
        result.timeout = n;
      } else {
        result[key] = val;
      }
      continue;
    }

    if (result.target !== null) {
      return { error: `不要な引数です: ${arg}` };
    }
    result.target = arg;
  }

  if (!result.target) {
    return { error: "起動先のターゲット (agy / claude / 端末) が必要です" };
  }
  if (!result.taskFile) {
    return { error: "--task-file が必要です" };
  }
  return result;
}

/**
 * 子端末で起動する `[prefix...] env ... <program> [extraArgs...] ...` の argv を組み立てる。
 * prefix は env の前に置く包み (sandbox-exec など)、extraArgs は program の直後の引数。
 * @param {{ program: "agy" | "claude", model: string | null, taskText: string, env: Record<string, string>,
 *   prefix?: string[], extraArgs?: string[] }} opts
 * @returns {string[]}
 */
export function childArgv({ program, model, taskText, env, prefix = [], extraArgs = [] }) {
  const envArgs = Object.entries(env ?? {})
    .filter(([, value]) => typeof value === "string")
    .map(([key, value]) => `${key}=${value}`);
  const modelArgs = model ? ["--model", model] : [];
  const promptArgs = program === "agy" ? ["-i", taskText] : [taskText];
  return [...prefix, "env", ...envArgs, program, ...extraArgs, ...modelArgs, ...promptArgs];
}

/**
 * 親の環境変数から子へ引き継ぐべきものだけを取り出す。
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
export function forwardEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value !== "string") continue;
    if (
      key.startsWith("GIT_CONFIG_") ||
      key === "PEER_ROLE" ||
      key === "PEER_REPORT"
    ) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * 子端末へ渡す環境変数オブジェクトを組み立てる。
 * `PEER_*` の制御用変数は forward で上書きされない。
 * @param {{ resultFile: string, pendingFile: string, parent: string }} opts
 * @param {Record<string, string>} [forward]
 * @returns {Record<string, string>}
 */
export function childEnv({ resultFile, pendingFile, parent }, forward = {}) {
  return {
    ...forward,
    [PEER_ENV.result]: resultFile,
    [PEER_ENV.pending]: pendingFile,
    [PEER_ENV.parent]: parent,
    [PEER_ENV.depth]: "1",
  };
}

/**
 * 依頼ファイルを読むよう促す初期プロンプトを返す。
 * @param {string} taskFile
 * @returns {string}
 */
export function taskPrompt(taskFile) {
  return `次のファイルを読んで、書いてある依頼に答えてください: ${taskFile}`;
}

/**
 * 既に peer の子端末として動いている (深さ 1 以上) なら true を返す。
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function refuseDepth(env) {
  return Number(env?.[PEER_ENV.depth]) >= 1;
}

/**
 * 端末ごとの状態ディレクトリのパスを返す。
 * @param {string} home
 * @param {string} terminal
 * @returns {string}
 */
export function stateDir(home, terminal) {
  const base = home.replace(/\/+$/, "");
  return `${base}/.config/herdr-app/data/peer/${terminal}`;
}

/**
 * Stop フックが書いた結果 JSON 文字列を読み取る。壊れているか無ければ null。
 * @param {string | null} text
 */
export function readResult(text) {
  if (typeof text !== "string" || text.length === 0) {
    return null;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  if (!VALID_STATUSES.has(data.status)) {
    return null;
  }
  return {
    status: data.status,
    text: typeof data.text === "string" ? data.text : "",
    reason: typeof data.reason === "string" ? data.reason : "",
    conversationId:
      typeof data.conversationId === "string" ? data.conversationId : null,
    transcriptPath:
      typeof data.transcriptPath === "string" ? data.transcriptPath : null,
  };
}

/**
 * 前の Stop と今の Stop の作業ツリー snapshot ({ [path]: hash }) を比べ、
 * 値が変わった、増えた、または減ったファイルのパスを昇順で返す。
 * @param {Record<string, string> | null | undefined} prev
 * @param {Record<string, string> | null | undefined} curr
 * @returns {string[]}
 */
export function diffTree(prev, curr) {
  const a = prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {};
  const b = curr && typeof curr === "object" && !Array.isArray(curr) ? curr : {};
  const paths = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changed = [];
  for (const p of paths) {
    if (a[p] !== b[p]) changed.push(p);
  }
  return changed.sort();
}

/**
 * 依頼完了後に子が続けて動いた際、親へ送る 1 段落の通知文を組み立てる。
 * @param {{ name: string, terminal: string, text: string, changed: string[] }} opts
 * @returns {string}
 */
export function noteText({ name, terminal, text, changed }) {
  const header = `[peer] ${name} (${terminal}) の turn が終わった。`;
  const summary = typeof text === "string" ? text.trim().slice(0, 300) : "";
  const changedPart =
    Array.isArray(changed) && changed.length > 0
      ? `変わったファイル: ${changed.join(", ")}`
      : "";
  return [header, summary, changedPart].filter(Boolean).join(" ");
}

/**
 * `peer ask` の標準出力 JSON を既定値付きで組み立てる。
 * @param {Partial<{
 *   status: string,
 *   terminal: string | null,
 *   name: string | null,
 *   text: string,
 *   reason: string,
 *   conversationId: string | null,
 *   transcriptPath: string | null,
 *   childStatus: string | null,
 * }>} fields
 */
export function makePeerOutput(fields) {
  return {
    status: typeof fields.status === "string" ? fields.status : "error",
    terminal: typeof fields.terminal === "string" ? fields.terminal : null,
    name: typeof fields.name === "string" ? fields.name : null,
    text: typeof fields.text === "string" ? fields.text : "",
    reason: typeof fields.reason === "string" ? fields.reason : "",
    conversationId:
      typeof fields.conversationId === "string" ? fields.conversationId : null,
    transcriptPath:
      typeof fields.transcriptPath === "string" ? fields.transcriptPath : null,
    childStatus:
      typeof fields.childStatus === "string" ? fields.childStatus : null,
  };
}

/**
 * `hc ... --json` の標準出力を JSON オブジェクトとして読み取る。壊れていれば null。
 * @param {string | null | undefined} stdout
 * @returns {Record<string, unknown> | null}
 */
export function parseHcJson(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(stdout);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * `hc get --json` の出力から `labels["herdr.space"]` を取り出す。
 * @param {Record<string, unknown> | null | undefined} terminalInfo
 * @returns {string | null}
 */
export function extractSpaceId(terminalInfo) {
  const labels = terminalInfo?.labels;
  if (!labels || typeof labels !== "object" || Array.isArray(labels)) {
    return null;
  }
  const id = labels["herdr.space"];
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * 親ごとに子端末をまとめる tab の id。herdr は知らない id の tab を新しく作り、同じ id の端末を同じ tab に置く
 * @param {string} parent 親の端末の address
 * @returns {string}
 */
export function peerTabId(parent) {
  return `peer-${parent}`;
}

/**
 * `hc run` に渡す引数配列を組み立てる。
 * @param {{ name: string, cwd: string, spaceId: string | null, tabId?: string | null, argv: string[] }} opts
 * @returns {string[]}
 */
export function buildHcRunArgs({ name, cwd, spaceId, tabId = null, argv }) {
  const args = ["run", "--bg", "--json", "--no-notify"];
  if (spaceId) {
    args.push("--label", `herdr.space=${spaceId}`);
    if (tabId) args.push("--label", `herdr.tab=${tabId}`);
  }
  args.push("--name", name, "--cwd", cwd, "--", ...argv);
  return args;
}

/**
 * `hc wait --json` の結果を分類し、次の行動を決める。
 * @param {Record<string, unknown> | null} waitResult
 * @param {number} initialTurn
 * @returns
 *   | { action: "timeout", childStatus: string | null }
 *   | { action: "exit", childStatus: "exit", exitCode: number | null, signal: number | null }
 *   | { action: "retry", childStatus?: string | null }
 *   | { action: "read-result", childStatus: string | null }
 *   | { action: "error", childStatus: string | null, reason: string }
 */
export function classifyWait(waitResult, initialTurn) {
  if (!waitResult || typeof waitResult !== "object" || Array.isArray(waitResult)) {
    return {
      action: "error",
      childStatus: null,
      reason: "hc wait の出力が不正です",
    };
  }
  const childStatus =
    typeof waitResult.status === "string" ? waitResult.status : null;
  const reason =
    typeof waitResult.reason === "string" ? waitResult.reason : "";

  // ended: false は子が終わっていない途中の戻り。hc wait の確認の時刻 (reason: timeout) のほか、
  // 待っている側の端末に知らせが届いたとき (reason: message、別の子の [peer] の知らせなど) も返る。
  // どちらも待ち直す。全体の時間切れは呼ぶ側 (peer.mjs) の締め切りで決める
  if (waitResult.ended === false || reason === "timeout") {
    return { action: "retry", childStatus };
  }
  if (childStatus === "blocked") {
    return { action: "timeout", childStatus: "blocked" };
  }
  if (reason === "exit") {
    return {
      action: "exit",
      childStatus: "exit",
      exitCode: typeof waitResult.exit_code === "number" ? waitResult.exit_code : null,
      signal: typeof waitResult.signal === "number" ? waitResult.signal : null,
    };
  }
  if (reason === "not_started") {
    return { action: "retry" };
  }
  const turn = typeof waitResult.turn === "number" ? waitResult.turn : 0;
  if (turn <= initialTurn || childStatus === "working") {
    return { action: "retry" };
  }
  return { action: "read-result", childStatus };
}
