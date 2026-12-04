// agy と Claude Code が共有する Stop フック。
// 依頼中の印 (PEER_PENDING) があれば結果 (PEER_RESULT) を書いて印を消し、
// 印が無ければ依頼後の続きの turn とみなして親端末 (PEER_PARENT) へ知らせを送る。
// エージェントを止めないよう、どんな例外でも終了コード 0 で終わる。
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PEER_ENV, diffTree, noteText } from "./logic.mjs";

const str = (v) => (typeof v === "string" ? v : null);

function normalizeEvent(raw) {
  const isAgy = typeof raw.hookEventName === "string";
  return {
    isAgy,
    terminationReason: str(raw.terminationReason) ?? "",
    transcriptPath: str(raw.transcriptPath) ?? str(raw.transcript_path) ?? null,
    conversationId: str(raw.conversationId) ?? str(raw.session_id) ?? null,
    lastMessage: str(raw.lastMessage) ?? str(raw.last_assistant_message) ?? null,
    cwd: str(raw.cwd) ?? null,
    error: str(raw.error) ?? "",
  };
}

function statusFromReason(terminationReason) {
  if (terminationReason === "USER_CANCELED") return "canceled";
  if (terminationReason === "ERROR") return "error";
  return "ok";
}

function lastResponseFromTranscript(content) {
  if (typeof content !== "string" || content.length === 0) return "";
  let last = "";
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row && row.type === "PLANNER_RESPONSE" && typeof row.content === "string") {
      last = row.content;
    }
  }
  return last;
}

function readLastText(event, io) {
  if (event.lastMessage !== null) return event.lastMessage;
  if (!event.transcriptPath) return "";
  try {
    return lastResponseFromTranscript(io.readFile(event.transcriptPath));
  } catch {
    return "";
  }
}

function parsePorcelainPaths(stdout) {
  const paths = [];
  for (const line of stdout.split("\n")) {
    if (line.length <= 3) continue;
    let raw = line.slice(3).trim();
    if (!raw) continue;
    // リネーム (R / C) は "old -> new" の形になるため、現在のパス (右側) を取る
    const arrow = raw.indexOf(" -> ");
    if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
    if (raw) paths.push(raw);
  }
  return [...new Set(paths)];
}

function snapshotTree(io, cwd) {
  if (!cwd) return null;
  try {
    const res = io.run(["git", "status", "--porcelain", "-uall"], { cwd });
    if (!res || res.status !== 0 || typeof res.stdout !== "string") return null;
    const paths = parsePorcelainPaths(res.stdout);
    const tree = {};
    const present = [];
    for (const p of paths) {
      if (io.exists(join(cwd, p))) {
        present.push(p);
      } else {
        tree[p] = "deleted";
      }
    }
    if (present.length > 0) {
      const h = io.run(["git", "hash-object", "--", ...present], { cwd });
      if (h && h.status === 0 && typeof h.stdout === "string") {
        const hashes = h.stdout.split("\n").filter(Boolean);
        present.forEach((p, i) => {
          tree[p] = hashes[i] || "deleted";
        });
      } else {
        for (const p of present) {
          const one = io.run(["git", "hash-object", "--", p], { cwd });
          tree[p] = one && one.status === 0 ? one.stdout.trim() || "deleted" : "deleted";
        }
      }
    }
    return tree;
  } catch {
    return null;
  }
}

function readTree(io, treePath) {
  try {
    const raw = io.readFile(treePath);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const defaultIo = {
  readFile(path) {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
  writeFileAtomic(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
    try {
      writeFileSync(tmp, text);
      renameSync(tmp, path);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  },
  removeFile(path) {
    rmSync(path, { force: true });
  },
  exists(path) {
    return existsSync(path);
  },
  run(argv, opts) {
    const res = spawnSync(argv[0], argv.slice(1), {
      cwd: opts?.cwd,
      encoding: "utf8",
      timeout: 5000,
    });
    return { status: res.status ?? 1, stdout: res.stdout ?? "" };
  },
  spawnDetached(argv) {
    const child = spawn(argv[0], argv.slice(1), {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
  },
};

/**
 * Stop イベントを処理する。
 * @param {Record<string, unknown>} rawEvent
 * @param {Record<string, string | undefined>} env
 * @param {typeof defaultIo} [io]
 */
export function onStop(rawEvent, env, io = defaultIo) {
  if (!rawEvent || typeof rawEvent !== "object") return;
  const resultPath = str(env?.[PEER_ENV.result]);
  if (!resultPath) return;

  const event = normalizeEvent(rawEvent);
  const text = readLastText(event, io);
  const pendingPath = str(env?.[PEER_ENV.pending]);
  const treePath = join(dirname(resultPath), "tree.json");

  if (pendingPath && io.exists(pendingPath)) {
    const payload = {
      status: statusFromReason(event.terminationReason),
      text,
      reason: event.error || event.terminationReason,
      conversationId: event.conversationId,
      transcriptPath: event.transcriptPath,
    };
    io.writeFileAtomic(resultPath, JSON.stringify(payload));
    io.removeFile(pendingPath);
    const curr = snapshotTree(io, event.cwd);
    if (curr) io.writeFileAtomic(treePath, JSON.stringify(curr));
    return;
  }

  const parent = str(env?.[PEER_ENV.parent]);
  if (!parent) return;

  const terminal = str(env?.HC_TERMINAL_ID) || "unknown";
  const name = str(env?.PEER_NAME) || (event.isAgy ? "agy" : "claude");
  const prev = readTree(io, treePath);
  const curr = snapshotTree(io, event.cwd);
  const changed = curr ? diffTree(prev, curr) : [];
  if (curr) io.writeFileAtomic(treePath, JSON.stringify(curr));
  const message = noteText({ name, terminal, text, changed });
  io.spawnDetached(["hc", "send", parent, message]);
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  let isAgy = false;
  try {
    const event = JSON.parse(readFileSync(0, "utf8"));
    isAgy = typeof event?.hookEventName === "string";
    onStop(event, process.env, defaultIo);
  } catch {
    // 壊れた入力や IO の失敗でもエージェントを止めない
  }
  if (isAgy) process.stdout.write("{}\n");
  process.exitCode = 0;
}
