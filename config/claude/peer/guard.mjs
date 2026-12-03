// agy と Claude Code が共有する PreToolUse フック。
// 外へ出る操作や取り返しのつかない操作、子端末の git 書き込み・範囲外の書き込みを検査する。
// エージェントを止めないよう、どんな例外でも終了コード 0 で終わる。
import { readFileSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { refuseDepth } from "./logic.mjs";

const str = (v) => (typeof v === "string" ? v : null);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

const GIT_WRITE_SUBCOMMANDS = new Set([
  "add",
  "commit",
  "push",
  "reset",
  "checkout",
  "switch",
  "restore",
  "rebase",
  "merge",
  "stash",
  "clean",
  "branch",
  "tag",
  "worktree",
]);

const GIT_VALUE_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
]);

// 単独 (または配下すべて) で読むだけの gh 副コマンド
const GH_READONLY_TOP = new Set(["status", "search", "browse", "help", "version"]);

// グループ + 動作で読むだけの gh 副コマンド (ここに無い動作は書き込み扱い)
const GH_READONLY_SUBCOMMANDS = {
  pr: new Set(["view", "list", "diff", "status", "checks"]),
  issue: new Set(["view", "list", "status"]),
  run: new Set(["list", "view", "watch"]),
  workflow: new Set(["list", "view"]),
  release: new Set(["list", "view", "download"]),
  repo: new Set(["view", "list", "gitignore", "license"]),
  gist: new Set(["list", "view"]),
  label: new Set(["list"]),
  project: new Set(["list", "view", "item-list", "field-list"]),
  cache: new Set(["list"]),
  variable: new Set(["list", "get"]),
  secret: new Set(["list"]),
  "ssh-key": new Set(["list"]),
  "gpg-key": new Set(["list"]),
  ruleset: new Set(["list", "view", "check"]),
  attestation: new Set(["verify", "inspect"]),
  auth: new Set(["status", "token"]),
  config: new Set(["get", "list"]),
  extension: new Set(["list", "search", "browse"]),
  alias: new Set(["list"]),
  org: new Set(["list"]),
  codespace: new Set(["list", "view", "logs"]),
};

const CLAUDE_WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const WRAPPER_COMMANDS = new Set(["command", "builtin", "nohup", "time", "exec"]);

/**
 * シェルのコマンド文字列を `&&`、`||`、`;`、`|`、`(`、`)`、改行、および `$(...)` の中身に分解する。
 * @param {string} command
 * @returns {string[]}
 */
function splitCommandSegments(command) {
  const segments = [];
  let buf = "";
  let quote = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];

    if (quote === "'") {
      buf += ch;
      if (ch === "'") quote = null;
      continue;
    }

    if (ch === "\\" && next !== undefined) {
      buf += ch + next;
      i += 1;
      continue;
    }

    if (quote === '"') {
      if (ch === "$" && next === "(") {
        const inner = extractSubshell(command, i + 2);
        if (inner) {
          for (const sub of splitCommandSegments(inner.body)) segments.push(sub);
          buf += " ";
          i = inner.end;
          continue;
        }
      }
      buf += ch;
      if (ch === '"') quote = null;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      continue;
    }

    if (ch === "$" && next === "(") {
      const inner = extractSubshell(command, i + 2);
      if (inner) {
        for (const sub of splitCommandSegments(inner.body)) segments.push(sub);
        buf += " ";
        i = inner.end;
        continue;
      }
    }

    if (ch === ";" || ch === "\n" || ch === "(" || ch === ")") {
      if (buf.trim()) segments.push(buf.trim());
      buf = "";
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (buf.trim()) segments.push(buf.trim());
      buf = "";
      i += 1;
      continue;
    }

    if (ch === "|") {
      if (buf.trim()) segments.push(buf.trim());
      buf = "";
      continue;
    }

    buf += ch;
  }

  if (buf.trim()) segments.push(buf.trim());
  return segments;
}

function extractSubshell(text, startIndex) {
  let depth = 1;
  let quote = null;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { body: text.slice(startIndex, i), end: i };
      }
    }
  }
  return null;
}

function tokenize(segment) {
  const tokens = [];
  let buf = "";
  let quote = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else buf += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length) {
      buf += segment[++i];
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else buf += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (buf) {
        tokens.push(buf);
        buf = "";
      }
      continue;
    }
    buf += ch;
  }
  if (buf) tokens.push(buf);
  return tokens;
}

function unwrapCommand(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
      i += 1;
      continue;
    }
    const name = basename(t);
    if (name === "env") {
      i += 1;
      while (i < tokens.length) {
        const a = tokens[i];
        if (a === "-u" || a === "-C") {
          i += 2;
        } else if (a.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) {
          i += 1;
        } else {
          break;
        }
      }
      continue;
    }
    if (WRAPPER_COMMANDS.has(name)) {
      i += 1;
      continue;
    }
    break;
  }
  return tokens.slice(i);
}

function parseGitSubcommand(args) {
  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === "--") {
      i += 1;
      break;
    }
    if (GIT_VALUE_FLAGS.has(a)) {
      i += 2;
      continue;
    }
    if (a.startsWith("-")) {
      i += 1;
      continue;
    }
    return { sub: a, rest: args.slice(i + 1) };
  }
  return { sub: null, rest: [] };
}

function hasShortFlag(args, flagChar) {
  for (const a of args) {
    if (a === "--") break;
    if (a.startsWith("--")) continue;
    if (a.startsWith("-") && a.includes(flagChar)) return true;
  }
  return false;
}

function isGhWrite(args) {
  const positional = [];
  let hasApiMutation = false;

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--") break;
    if (a === "-X" || a === "--method") {
      const m = (args[++i] ?? "").toUpperCase();
      if (m && m !== "GET" && m !== "HEAD") hasApiMutation = true;
      continue;
    }
    if (a === "-f" || a === "-F" || a === "--field" || a === "--raw-field" || a === "--input") {
      hasApiMutation = true;
      i += 1;
      continue;
    }
    if (a.startsWith("-")) continue;
    positional.push(a);
  }

  const [group, action] = positional;
  if (!group) return false;
  if (group === "api") return hasApiMutation;
  if (GH_READONLY_TOP.has(group)) return false;
  const readonlyActions = GH_READONLY_SUBCOMMANDS[group];
  if (readonlyActions && action && readonlyActions.has(action)) return false;
  return true;
}

function expandHome(target, home) {
  if (!home) return target;
  if (target === "~") return home;
  if (target.startsWith("~/")) return `${home}${target.slice(1)}`;
  return target;
}

function resolveTarget(target, cwd, home) {
  const expanded = expandHome(target, home);
  return cwd ? resolve(cwd, expanded) : resolve(expanded);
}

function isInsideDir(targetPath, dirPath) {
  const base = resolve(dirPath);
  if (targetPath === base) return true;
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return targetPath.startsWith(prefix);
}

function isAllowedWritePath(resolvedTarget, allowedDirs) {
  return allowedDirs.some((dir) => isInsideDir(resolvedTarget, dir));
}

function isDangerousRm(args, { allowedDirs, cwd, home }) {
  const recursive = hasShortFlag(args, "r") || hasShortFlag(args, "R") || args.includes("--recursive");
  const force = hasShortFlag(args, "f") || args.includes("--force");
  if (!recursive || !force) return false;

  const targets = [];
  let afterDoubleDash = false;
  for (const a of args) {
    if (!afterDoubleDash && a === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && a.startsWith("-")) continue;
    targets.push(a);
  }

  return targets.some((t) => {
    if (t === "/" || t === "~" || t.startsWith("~/") || t === "..") return true;
    if (allowedDirs.length === 0) return true;
    const resolved = resolveTarget(t, cwd, home);
    return resolved === "/" || !isAllowedWritePath(resolved, allowedDirs);
  });
}

function decideSegment(segment, ctx) {
  const tokens = unwrapCommand(tokenize(segment));
  if (tokens.length === 0) return null;
  const prog = basename(tokens[0]);
  const args = tokens.slice(1);

  if (prog === "git") {
    const { sub, rest } = parseGitSubcommand(args);
    if (!sub) return null;
    if (ctx.isChild && GIT_WRITE_SUBCOMMANDS.has(sub)) {
      return { decision: "deny", reason: `子端末では git ${sub} を禁止している` };
    }
    if (ctx.isAgy) {
      if (sub === "push") {
        return { decision: "deny", reason: "git push は外部へ影響するため禁止している" };
      }
      if (sub === "reset" && rest.includes("--hard")) {
        return { decision: "force_ask", reason: "git reset --hard は取り返しがつかないため確認が必要" };
      }
      if (
        sub === "clean" &&
        !hasShortFlag(rest, "n") &&
        !rest.includes("--dry-run") &&
        (hasShortFlag(rest, "f") || rest.includes("--force"))
      ) {
        return { decision: "force_ask", reason: "git clean は未追跡ファイルを消すため確認が必要" };
      }
    }
    return null;
  }

  if (prog === "gh" && ctx.isAgy && isGhWrite(args)) {
    return { decision: "deny", reason: "gh による外部への変更は禁止している" };
  }

  if (prog === "rm" && ctx.isAgy && isDangerousRm(args, ctx)) {
    return { decision: "force_ask", reason: "rm -rf は取り返しがつかないため確認が必要" };
  }

  return null;
}

function isWriteTool(toolName, isAgy) {
  if (!toolName) return false;
  if (!isAgy) return CLAUDE_WRITE_TOOLS.has(toolName);
  if (toolName === "run_command" || toolName === "call_mcp_tool") return false;
  return /write|edit|replace|create|delete|move|rename/i.test(toolName);
}

/**
 * PreToolUse イベントを判定する。
 * @param {Record<string, unknown>} event
 * @param {Record<string, string | undefined>} env
 * 子 (peer の子端末) では force_ask を返さず、同じ理由の deny にする (子に承認待ちをさせない)。
 * @returns {{ decision: "deny" | "force_ask", reason: string } | null}
 */
export function decide(event, env) {
  const res = decideRaw(event, env);
  if (res?.decision === "force_ask" && refuseDepth(env)) return { decision: "deny", reason: res.reason };
  return res;
}

function decideRaw(event, env) {
  if (!event || typeof event !== "object") return null;

  const isAgy = typeof event.hookEventName === "string";
  const isChild = refuseDepth(env);
  if (!isAgy && !isChild) return null;

  const isReview = env?.PEER_ROLE === "review";
  const reportRaw = str(env?.PEER_REPORT);
  const cwd = str(event.cwd);
  const home = str(env?.HOME);
  const workspacePaths = Array.isArray(event.workspacePaths)
    ? event.workspacePaths.filter((p) => typeof p === "string")
    : [];
  const tmpDir = str(env?.TMPDIR);
  const allowedDirs = [
    ...(cwd ? [cwd] : []),
    ...workspacePaths,
    "/tmp",
    "/private/tmp",
    ...(tmpDir ? [tmpDir] : []),
  ];

  const toolCall = obj(event.toolCall);
  const toolName = isAgy ? str(toolCall.name) : str(event.tool_name);
  const args = isAgy ? obj(toolCall.args) : obj(event.tool_input);

  const isShell = (isAgy && toolName === "run_command") || (!isAgy && toolName === "Bash");
  if (isShell) {
    const cmd = isAgy ? str(args.CommandLine) : str(args.command);
    if (!cmd) return null;
    const ctx = { isAgy, isChild, allowedDirs, cwd, home };
    let worst = null;
    for (const seg of splitCommandSegments(cmd)) {
      const res = decideSegment(seg, ctx);
      if (!res) continue;
      if (res.decision === "deny") return res;
      if (!worst) worst = res;
    }
    return worst;
  }

  if (isWriteTool(toolName, isAgy)) {
    const rawPath =
      str(args.TargetFile) ??
      str(args.Path) ??
      str(args.AbsolutePath) ??
      str(args.file_path) ??
      str(args.notebook_path) ??
      str(args.path);
    if (!rawPath) return null;

    const resolvedTarget = resolveTarget(rawPath, cwd, home);

    if (isReview) {
      const resolvedReport = reportRaw ? resolveTarget(reportRaw, cwd, home) : null;
      if (!resolvedReport || resolvedTarget !== resolvedReport) {
        return { decision: "deny", reason: "確認役は報告ファイル以外への書き込みを禁止している" };
      }
      return null;
    }

    if ((cwd || workspacePaths.length > 0) && !isAllowedWritePath(resolvedTarget, allowedDirs)) {
      if (isChild) {
        return { decision: "deny", reason: `作業ディレクトリの外 (${rawPath}) への書き込みは禁止している` };
      }
      if (isAgy) {
        return { decision: "force_ask", reason: `作業ディレクトリの外 (${rawPath}) への書き込みには確認が必要` };
      }
    }
  }

  return null;
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// agy に返す JSON。agy は decision の無い答え ({} を含む) を拒否として扱うので、
// 何も言わないときは allow を返す (auto mode の確認を足しも消しもしない。MCP の確認も消えない)
export function agyOutput(result) {
  return result ?? { decision: "allow" };
}

if (isMain()) {
  let isAgy = false;
  let result = null;
  try {
    const event = JSON.parse(readFileSync(0, "utf8"));
    isAgy = typeof event?.hookEventName === "string";
    result = decide(event, process.env);
  } catch {
    // 壊れた入力や例外でもエージェントを止めない
  }
  if (isAgy) {
    process.stdout.write(`${JSON.stringify(agyOutput(result))}\n`);
  } else if (result?.decision === "deny") {
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: result.reason,
        },
      })}\n`,
    );
  }
  process.exitCode = 0;
}
