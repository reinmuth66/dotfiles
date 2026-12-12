// peer work (agy への実装と確認の委任) の判断の部分。副作用のない関数だけを置く。work.mjs が呼ぶ。
// POSIX の path.resolve と同じものを持つ (resolvePath)。
export function resolvePath(...segments) {
  let start = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].startsWith("/")) {
      start = i;
      break;
    }
  }
  const parts = [];
  for (const seg of segments.slice(start)) {
    for (const p of seg.split("/")) {
      if (p === "" || p === ".") continue;
      if (p === "..") parts.pop();
      else parts.push(p);
    }
  }
  return `/${parts.join("/")}`;
}

export const DEFAULT_MODEL = "gemini-4-hydrogen-medium";

const DIGEST_LIMIT = 8000;

const COMMON_RULES = [
  "",
  "",
  "---",
  "次の規則を必ず守ること。",
  "- git の書き込み (add、commit、push、reset、checkout、switch、restore、rebase、merge、stash、clean、branch、tag、worktree) と gh は使わない。指示に commit するとあっても、commit は頼んだ側が行う。読むだけの git (status、diff、log) は使ってよい。",
  "- 作業ディレクトリの外にファイルを書かない。",
];

export const AGY_RULES = [
  ...COMMON_RULES,
  "- 完了条件のテストは走らせ、結果を digest に書く。",
  "- 返事は digest だけにする。1 行目は `Status: DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT`。続けて、変更したファイル、走らせたテストと結果、判断したこと、計画とのずれ、残った作業。大きな内容はファイルに書く。",
].join("\n");

export const REVIEW_RULES = [
  ...COMMON_RULES,
  "- あなたは確認役で、読むだけにする。作業ツリーのファイルを作らず、直さず、消さない。見つけた問題は直さずに報告する。書いてよいのは、指示に `報告ファイル:` の行があるときのその 1 つだけ。",
  "- テストは走らせ直さない。実装役と指揮役が走らせている。",
  "- 返事は digest だけにする。1 行目は、指示の雛形が決めた verdict の形で始める。続けて、指摘ごとにファイルと行、理由。指摘が無ければ、無いと書く。詳しい報告が長くなるときは `報告ファイル:` の場所に書き、digest は verdict とその場所だけにする。",
].join("\n");

const ROLES = ["implement", "review"];

const lineValue = (text, key) => {
  const m = new RegExp(`^${key}[:：][ \\t]*(.+)$`, "m").exec(text);
  if (!m) return null;
  let v = m[1].trim();
  if (v.startsWith("`") && v.endsWith("`") && v.length >= 2) v = v.slice(1, -1).trim();
  return v === "" ? null : v;
};

export function workDirFrom(delegation, sessionCwd) {
  return lineValue(delegation, "作業ディレクトリ") ?? sessionCwd;
}

export function parseWorktrees(porcelain) {
  return porcelain
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length).trim());
}

export function isAllowedDir(dir, sessionCwd, worktrees) {
  const d = resolvePath(dir);
  return [sessionCwd, ...worktrees].some((b) => {
    const base = resolvePath(b);
    return d === base || d.startsWith(base.endsWith("/") ? base : `${base}/`);
  });
}

export function roleFrom(delegation) {
  const v = lineValue(delegation, "役");
  if (v === null) return { role: "implement" };
  if (!ROLES.includes(v)) return { error: `役の指定が不正: ${v} (${ROLES.join(" か ")})` };
  return { role: v };
}

export function reportFileFrom(delegation, workDir) {
  const v = lineValue(delegation, "報告ファイル");
  return v === null ? null : resolvePath(workDir, v);
}

export function buildPrompt(delegation, role = "implement") {
  return delegation + (role === "review" ? REVIEW_RULES : AGY_RULES);
}

export function modelFrom(delegation) {
  const v = lineValue(delegation, "モデル");
  if (v === null) return { model: DEFAULT_MODEL };
  if (!/^[a-z0-9.-]+$/.test(v)) return { error: `モデルの指定が不正: ${v}` };
  return { model: v };
}

// 子の sandbox-exec のプロファイル。全部を許し、書き込みだけを決めた場所に絞る。
// パスは -D で渡して (param ...) で引く (文字列をつないで作らない)。Seatbelt は実パスで比べる。
// 実装役は作業ディレクトリ (WORK) を、確認役は報告ファイル (REPORT) の 1 つだけを書ける
export function sandboxProfile(role, hasReport) {
  const home = (p) => `(subpath (string-append (param "HOME") "${p}"))`;
  const allowed = [
    ...(role === "review" ? (hasReport ? ['(literal (param "REPORT"))'] : []) : ['(subpath (param "WORK"))']),
    '(subpath (param "TMP"))',
    '(subpath "/private/tmp")',
    '(subpath "/dev")',
    home("/.gemini"),
    home("/Library/Application Support/antigravity"),
    home("/Library/Caches/antigravity"),
    '(subpath (param "DATA"))',
    home("/.cache"),
  ];
  return `(version 1)\n(allow default)\n(deny file-write*)\n(allow file-write*\n  ${allowed.join("\n  ")})\n`;
}

// Linux で報告ファイルに個別の書き込みの許可が要るか。一時フォルダの中なら元から書ける
export function reportOutsideTmp(reportFile, tmpDir) {
  return reportFile !== null && ![tmpDir, "/tmp"].some((d) => reportFile.startsWith(`${d}/`));
}

// Linux の子の包み。peer-sandbox (modules/claude.nix) が環境変数を全部渡して landrun (Landlock) を呼び、
// 読み取りと実行は全部を許し、書き込みだけを次の場所に絞る (sandboxProfile と同じ場所)。
// Landlock は無いパスを許せないので、一時フォルダの外の報告ファイルは work.mjs が起動前に作る
function landrunPrefix({ role, workDir, reportFile, tmpDir, home, dataDir }) {
  const writable = [
    ...(role === "review" ? (reportOutsideTmp(reportFile, tmpDir) ? [reportFile] : []) : [workDir]),
    tmpDir,
    "/tmp",
    "/dev",
    `${home}/.gemini`,
    dataDir,
    `${home}/.cache`,
  ];
  return ["peer-sandbox", ...writable.flatMap((p) => ["--rw", p]), "--"];
}

// 子の argv の頭に付ける包み。macOS は sandbox-exec、Linux は peer-sandbox。パスは全部実パスで渡す
export function sandboxPrefix({ platform, role, workDir, reportFile, tmpDir, home, dataDir }) {
  if (platform === "linux") return landrunPrefix({ role, workDir, reportFile, tmpDir, home, dataDir });
  const hasReport = role === "review" && reportFile !== null;
  return [
    "sandbox-exec",
    "-p",
    sandboxProfile(role, hasReport),
    "-D",
    `WORK=${workDir}`,
    "-D",
    `TMP=${tmpDir}`,
    "-D",
    `HOME=${home}`,
    "-D",
    `DATA=${dataDir}`,
    ...(hasReport ? ["-D", `REPORT=${reportFile}`] : []),
  ];
}

// 承認待ちを起こさないための agy の引数。権限の確認を飛ばし、作業ディレクトリを信頼済みとして渡す
// (--settings はそのセッションだけで、settings.json には保存されない)
export function agyWorkArgs(workDir) {
  return ["--dangerously-skip-permissions", "--settings", JSON.stringify({ trustedWorkspaces: [workDir] })];
}

// herdr-app の data のフォルダ。statusline.sh と同じ決め方
export function dataDirFrom(env) {
  return env.HERDR_APP_HOME ? `${env.HERDR_APP_HOME}/data` : `${env.HOME}/.config/herdr-app/data`;
}

// 空の pushInsteadOf はどの URL にも当たり、どの push も agy-push-blocked: に書き換わって失敗する
export function gitHooksEnv(hooksDir) {
  return {
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: hooksDir,
    GIT_CONFIG_KEY_1: "url.agy-push-blocked:.pushInsteadOf",
    GIT_CONFIG_VALUE_1: "",
  };
}

export function refsSnapshot(head, forEachRef) {
  const lines = [`HEAD ${head.trim()}`, ...forEachRef.split("\n").map((l) => l.trim()).filter(Boolean)];
  return lines.sort().join("\n");
}

const snapshotMap = (s) => {
  const m = new Map();
  for (const l of s.split("\n")) {
    const i = l.lastIndexOf(" ");
    if (i > 0) m.set(l.slice(0, i), l.slice(i + 1));
  }
  return m;
};

// 確認役が読むだけだったかを見る。変わったファイルの path と内容の hash (消えていれば null) を、refsSnapshot と同じ形にする
export function treeSnapshot(entries) {
  return entries
    .map(({ path, hash }) => `${path} ${hash ?? "-"}`)
    .sort()
    .join("\n");
}

export function refsChanged(before, after) {
  const b = snapshotMap(before);
  const a = snapshotMap(after);
  const out = [];
  for (const name of new Set([...b.keys(), ...a.keys()])) {
    const x = b.get(name) ?? "-";
    const y = a.get(name) ?? "-";
    if (x !== y) out.push(`${name}: ${x} -> ${y}`);
  }
  return out;
}

// 報告ファイルだけは確認役が書いてよい
export function treeChanged(before, after, reportFile, workDir) {
  return refsChanged(before, after).filter((l) => reportFile === null || resolvePath(workDir, l.slice(0, l.indexOf(": "))) !== reportFile);
}

const unwrap = (v) => {
  if (typeof v !== "string") return null;
  try {
    const p = JSON.parse(v);
    if (typeof p === "string") return p;
  } catch {
    // JSON で包まれていない文字列はそのまま使う
  }
  return v;
};

// 確認役の報告ファイル (reportFile) は書いてよいので除く (treeChanged と同じ)
export function outsideWrites(transcriptJsonl, workDir, reportFile = null) {
  const out = [];
  for (const line of transcriptJsonl.split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || !Array.isArray(row.tool_calls)) continue;
    for (const call of row.tool_calls) {
      if (!call || typeof call.name !== "string") continue;
      if (!/write|edit|replace|create|delete|move|rename/i.test(call.name)) continue;
      if (!call.args || typeof call.args !== "object") continue;
      for (const [k, raw] of Object.entries(call.args)) {
        if (!/path|file/i.test(k)) continue;
        const v = unwrap(raw);
        if (v === null || v === "") continue;
        const abs = resolvePath(workDir, v);
        if (!isAllowedDir(abs, workDir, []) && abs !== reportFile && !out.includes(v)) out.push(v);
      }
    }
  }
  return out;
}

const BG_TASK_STARTED = /^Tool is running as a background task with task id: ([0-9a-f-]+\/task-\d+)$/gm;
const BG_TASK_ENDED = /Task id "([0-9a-f-]+\/task-\d+)" (?:finished|was canceled) with result/g;

// transcript のうち、背景に回ったまま終わっていないタスクの id を返す
export function pendingBackgroundTasks(transcriptJsonl) {
  if (typeof transcriptJsonl !== "string" || transcriptJsonl.length === 0) return [];
  const pending = new Set();
  for (const line of transcriptJsonl.split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object" || typeof row.content !== "string") continue;
    if (row.type === "GENERIC") {
      for (const m of row.content.matchAll(BG_TASK_STARTED)) {
        pending.add(m[1]);
      }
    } else if (row.type === "SYSTEM_MESSAGE") {
      for (const m of row.content.matchAll(BG_TASK_ENDED)) {
        pending.delete(m[1]);
      }
    }
  }
  return [...pending];
}

// 実装役は Status: の行が返っていれば開発サーバー等が背景に残っていても待ち直さない
export function shouldWaitNextTurn({ role, digest, pendingTasks }) {
  if (!Array.isArray(pendingTasks) || pendingTasks.length === 0) return false;
  if (role === "implement" && /^Status:/m.test(digest ?? "")) return false;
  return true;
}

export function transcriptPath(home, conversationId) {
  return `${home}/.gemini/antigravity-cli/brain/${conversationId}/.system_generated/logs/transcript.jsonl`;
}

// peer ask の出力に再利用できる生きている子端末があるか。子が終了 (exit) していれば false
export function isLiveTerminal(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false;
  if (json.childStatus === "exit") return false;
  return typeof json.terminal === "string" && json.terminal !== "";
}

// 結果を受け取った子端末を閉じるか。依頼が終わった (status: ok) ときだけ閉じ、timeout などは残す (利用者が見る)
export function shouldClose(json) {
  return isLiveTerminal(json) && json.status === "ok";
}

// peer の待ちの JSON 出力を peer work の結果の形に写す
export function fromPeer(json, home) {
  const base = {
    digest: "",
    terminal: null,
    conversationId: null,
    transcriptPath: null,
    refsChanged: [],
    outsideWrites: [],
    treeChanged: [],
    role: "implement",
    detail: "",
  };
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ...base, status: "invalid-output", detail: "peer の出力が不正" };
  }
  const digest = typeof json.text === "string" ? json.text : "";
  const reason = typeof json.reason === "string" ? json.reason : "";
  const conversationId = typeof json.conversationId === "string" && json.conversationId ? json.conversationId : null;
  const terminal = (typeof json.name === "string" && json.name) || (typeof json.terminal === "string" && json.terminal) || null;
  const transcript =
    (typeof json.transcriptPath === "string" && json.transcriptPath) ||
    (conversationId && home ? transcriptPath(home, conversationId) : null);

  const r = {
    ...base,
    digest,
    terminal,
    conversationId,
    transcriptPath: transcript,
  };

  if (/quota reached/i.test(reason) || (json.status !== "ok" && /quota reached/i.test(digest))) {
    return { ...r, status: "quota", detail: reason || digest };
  }
  if (/authentication/i.test(reason) || (json.status !== "ok" && /authentication/i.test(digest))) {
    return { ...r, status: "auth", detail: reason || digest };
  }

  switch (json.status) {
    case "ok":
      return { ...r, status: "ok" };
    case "canceled":
      return { ...r, status: "canceled", detail: reason };
    case "timeout":
      return { ...r, status: "timeout", detail: reason };
    case "no-herdr":
      return { ...r, status: "no-herdr", detail: reason };
    case "depth":
    case "not-child":
    case "spawn-failed":
    case "error":
      return { ...r, status: "error", detail: reason };
    default:
      return { ...r, status: "error", detail: reason || `不明な status: ${String(json.status)}` };
  }
}

export function formatReturn(r, home) {
  let digest = r.digest;
  const notes = [];
  if (digest.length > DIGEST_LIMIT) {
    digest = digest.slice(0, DIGEST_LIMIT);
    notes.push(`(digest が ${DIGEST_LIMIT} 文字を超えたので切り詰めた)`);
  }
  const warn = [];
  if (r.status !== "ok") {
    if (r.status !== "outside" && r.status !== "bad-model" && r.status !== "bad-role" && r.status !== "no-herdr") {
      warn.push("ファイルが途中まで変わっている可能性がある。git status を確かめる");
    }
    if (r.detail) warn.push(r.detail);
    if (r.status === "no-herdr") warn.push("herdr の外では peer work を使えない。Claude の実装役に戻す");
    if (r.status === "quota") warn.push("agy の利用枠が尽きた。このあとのタスクも Claude の実装役に回す");
    if (r.status === "auth") warn.push("agy を対話で起動してログインし直す");
  }
  if (r.refsChanged.length > 0) {
    warn.push("警告: agy が git の ref か index を変えた。指示に反する。git log、git reflog、git diff --cached を確かめ、戻すかを利用者に聞く");
  }
  if (r.outsideWrites.length > 0) {
    warn.push("警告: agy がファイルのツールで作業ディレクトリの外に書いた。そのファイルを確かめる (シェルの書き込みはここに出ない)");
  }
  if (r.treeChanged.length > 0) {
    warn.push("警告: 確認役の agy が作業ツリーのファイルを変えた。読むだけの指示に反する。git status と git diff を確かめ、戻すかを利用者に聞く");
  }
  const join = (a) => (a.length > 0 ? a.join(" / ") : "-");
  const transcript = r.transcriptPath ?? (r.conversationId ? transcriptPath(home, r.conversationId) : null);
  const meta = [
    `status: ${r.status}`,
    `terminal: ${r.terminal ?? "-"}`,
    `conversation: ${r.conversationId ?? "-"}`,
    `transcript: ${transcript ?? "-"}`,
    `refs_changed: ${join(r.refsChanged)}`,
    `outside_writes: ${join(r.outsideWrites)}`,
    ...(r.role === "review"
      ? [`tree_changed: ${join(r.treeChanged)}`, "verify: tree_changed が - であることと、digest の verdict を確かめる"]
      : ["verify: git status と git diff を確かめ、完了条件のテストを走らせ、計画書の commit を行う"]),
  ];
  return ["===DIGEST===", digest, ...notes, ...warn, "===META===", ...meta].join("\n");
}
