// 単一ディレクトリ型ファイルブラウザ (yazi 準拠) の判断。git 状態、アイコン、並び替え、絞り込み、パス操作。herdr に依存しない。
import { GLYPH, METRICS, PALETTE, isRemoteAddress, isRemoteSpace } from "./ui.js";

// ルート行の数の並び (ignored は集計に含めない)
export const ORDER = ["staged", "added", "modified", "deleted", "untracked", "conflict"];
// 前ほど強い (git.yazi の CODES と同じ)。フォルダは配下で最も強いものを引き継ぐ
export const STRENGTH = ["untracked", "modified", "staged", "added", "deleted", "conflict"];

export const GIT_STYLE = {
  staged: { glyph: GLYPH.diffModified, color: PALETTE.blue },
  added: { glyph: GLYPH.diffAdded, color: PALETTE.green },
  modified: { glyph: GLYPH.diffModified, color: PALETTE.yellow },
  deleted: { glyph: GLYPH.diffRemoved, color: PALETTE.red },
  untracked: { glyph: "?", color: PALETTE.overlay2 },
  conflict: { glyph: GLYPH.diffModified, color: PALETTE.peach },
  ignored: { glyph: GLYPH.diffIgnored, color: PALETTE.overlay0 },
};

function stateOf(x, y) {
  if (x === "?" && y === "?") return "untracked";
  if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) return "conflict";
  if (y === "M" || y === "T") return "modified";
  if (y === "D") return "deleted";
  if (y === "A") return "added";
  if (x === "A") return "added";
  if ("MDRCT".includes(x) && x !== " ") return "staged";
  return null;
}

// `git status --porcelain=v1 -z --no-renames --untracked-files=all` の出力から、パスごとの状態を作る
export function parseStatus(z) {
  const out = {};
  for (const entry of String(z ?? "").split("\0")) {
    if (entry.length < 4) continue;
    const state = stateOf(entry[0], entry[1]);
    if (state) out[entry.slice(3)] = state;
  }
  return out;
}

export function folderState(states, folder) {
  const prefix = folder === "" ? "" : `${folder}/`;
  let best = null;
  for (const [rel, state] of Object.entries(states)) {
    if (prefix && !rel.startsWith(prefix)) continue;
    if (best === null || STRENGTH.indexOf(state) < STRENGTH.indexOf(best)) best = state;
  }
  return best;
}

// rel 自身、またはその親フォルダが .gitignore 対象か (git.yazi の excluded 伝播と同じ)
export function isIgnoredPath(ignored, rel) {
  if (!ignored || ignored.size === 0 || !rel) return false;
  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    if (ignored.has(parts.slice(0, i).join("/"))) return true;
  }
  return false;
}

// 行の右端に出す git の印。変更があればそれを優先し、なければ .gitignore 対象に ignored 印を出す
export function entryState(states, ignored, entry) {
  const git = entry.dir ? folderState(states, entry.rel) : (states[entry.rel] ?? null);
  if (git) return git;
  if (isIgnoredPath(ignored, entry.rel)) return "ignored";
  return null;
}

export function counts(states) {
  const n = {};
  for (const state of Object.values(states)) n[state] = (n[state] ?? 0) + 1;
  return ORDER.filter((state) => n[state]).map((state) => ({ state, n: n[state] }));
}

const DEFAULT_ICON = { text: "\u{f0214}", fg: PALETTE.text };

// yazi の表 (files、exts、conds の !dir の順) から、ファイルのアイコンを選ぶ
export function fileIcon(name, table) {
  if (!table) return DEFAULT_ICON;
  const lower = name.toLowerCase();
  const byName = table.files?.find((f) => f.name === name) ?? table.files?.find((f) => f.name.toLowerCase() === lower);
  if (byName) return { text: byName.text, fg: byName.fg };
  const trimmed = name.startsWith(".") ? name.slice(1) : name;
  const parts = trimmed.split(".");
  if (parts.length >= 3 && table.exts) {
    const ext2 = `${parts.at(-2)}.${parts.at(-1)}`.toLowerCase();
    const byExt2 = table.exts.find((e) => e.name.toLowerCase() === ext2);
    if (byExt2) return { text: byExt2.text, fg: byExt2.fg };
  }
  if (parts.length >= 2 && table.exts) {
    const ext = parts.at(-1).toLowerCase();
    const byExt = table.exts.find((e) => e.name.toLowerCase() === ext);
    if (byExt) return { text: byExt.text, fg: byExt.fg };
  }
  const fallback = table.conds?.find((c) => c.if === "!dir");
  return fallback ? { text: fallback.text, fg: fallback.fg } : DEFAULT_ICON;
}

// フォルダとファイルのアイコン。特別フォルダは yazi の dirs の記号を使い、色は Catppuccin の blue に揃える
export function entryIcon(entry, table, active = false) {
  if (!entry.dir) return fileIcon(entry.name, table);
  const byDir = table?.dirs?.find((d) => d.name === entry.name);
  if (byDir) return { text: byDir.text, fg: PALETTE.blue };
  return { text: active ? GLYPH.folderOpen : GLYPH.folder, fg: PALETTE.blue };
}

const naturalCompare = (a, b) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) || a.localeCompare(b);

// 現在のフォルダ直下の一覧を並べる。フォルダ先頭 + natural sort。
// showHidden は dotfiles (`.` 始まり) のみ制御し、.gitignore 対象は yazi 同様に隠さず残す
export function listEntries({ entries, cwd = "", showHidden = false, filter = "" }) {
  const words = String(filter ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return (entries ?? [])
    .filter((e) => (showHidden || !e.name.startsWith(".")) && words.every((w) => e.name.toLowerCase().includes(w)))
    .sort((a, b) => (a.dir === b.dir ? naturalCompare(a.name, b.name) : a.dir ? -1 : 1))
    .map((e) => ({ name: e.name, dir: e.dir, rel: cwd ? `${cwd}/${e.name}` : e.name }));
}

// 根は space のフォルダで決める: space の folder の git のルート、space の folder (空ならホーム) の順。
// 枠の cwd は見ない (cd しても動かない)。別のコンピューターの space と、space がないときは null
export function treeRoot({ space, repoRoot, home }) {
  if (!space || isRemoteSpace(space)) return null;
  return repoRoot ?? (space.folder || home);
}

// 親フォルダ (ルート "" なら "" のまま止める)
export function parentDir(cwd) {
  if (!cwd) return "";
  const i = cwd.lastIndexOf("/");
  return i < 0 ? "" : cwd.slice(0, i);
}

// 現在のフォルダ名 (親へ戻ったとき、カーソルを合わせる対象)
export function dirName(cwd) {
  if (!cwd) return "";
  const i = cwd.lastIndexOf("/");
  return i < 0 ? cwd : cwd.slice(i + 1);
}

// パンくず用のセグメント一覧。"" なら空配列
export function breadcrumbs(cwd) {
  if (!cwd) return [];
  const parts = cwd.split("/").filter(Boolean);
  return parts.map((label, i) => ({ label, rel: parts.slice(0, i + 1).join("/") }));
}

// 記憶していた項目名にカーソルを戻す。見つからなければ fallbackIndex を範囲内に収める (空なら -1)
export function resolveCursor(entries, preferredName = null, fallbackIndex = 0) {
  if (!entries || entries.length === 0) return -1;
  if (preferredName != null) {
    const i = entries.findIndex((e) => e.name === preferredName);
    if (i >= 0) return i;
  }
  return Math.max(0, Math.min(entries.length - 1, fallbackIndex));
}

// `git status --porcelain=v2 --branch --show-stash -z` のヘッダ行 (# ...) からブランチ情報を読む
export function parseBranchHeader(output) {
  let head = null;
  let oid = null;
  let detached = false;
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  let stash = 0;
  for (const line of String(output ?? "").split(/[\0\n]/)) {
    if (!line.startsWith("# ")) continue;
    if (line.startsWith("# branch.oid ")) {
      const v = line.slice("# branch.oid ".length).trim();
      oid = v && v !== "(initial)" ? v.slice(0, 7) : null;
    } else if (line.startsWith("# branch.head ")) {
      const v = line.slice("# branch.head ".length).trim();
      if (v === "(detached)") {
        detached = true;
        head = null;
      } else if (v) {
        detached = false;
        head = v;
      }
    } else if (line.startsWith("# branch.upstream ")) {
      const v = line.slice("# branch.upstream ".length).trim();
      upstream = v || null;
    } else if (line.startsWith("# branch.ab ")) {
      const m = line.slice("# branch.ab ".length).match(/^\+(\d+)\s+-(\d+)$/);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (line.startsWith("# stash ")) {
      const n = Number(line.slice("# stash ".length).trim());
      if (Number.isFinite(n) && n > 0) stash = n;
    }
  }
  return { head, oid, detached, upstream, ahead, behind, stash };
}

function positiveInt(v) {
  const n = Number(String(v ?? "").trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

// .git 配下の状態ファイルから、作業の途中 (REBASE 2/5、MERGE など) の表示文字列を決める
export function detectGitOperation(files) {
  if (!files) return null;
  if (files.rebaseMerge) {
    const cur = positiveInt(files.rebaseMerge.msgnum);
    const total = positiveInt(files.rebaseMerge.end);
    return cur && total ? `REBASE ${cur}/${total}` : "REBASE";
  }
  if (files.rebaseApply) {
    const label = files.rebaseApply.rebasing ? "REBASE" : files.rebaseApply.applying ? "AM" : "AM/REBASE";
    const cur = positiveInt(files.rebaseApply.next);
    const total = positiveInt(files.rebaseApply.last);
    return cur && total ? `${label} ${cur}/${total}` : label;
  }
  if (files.mergeHead) return "MERGE";
  if (files.cherryPickHead) return "CHERRY-PICK";
  if (files.revertHead) return "REVERT";
  if (files.bisectLog) return "BISECT";
  return null;
}

// 一番下のブランチ欄の表示データを組み立てる (Issue #97)。
// 記号の色は、ファイル状態とブランチ状態のどれとも被らない teal にする (Issue #165)
export function branchView(info, fallbackBranch = null) {
  if (!info) {
    if (!fallbackBranch) return null;
    return {
      glyph: GLYPH.branch,
      color: PALETTE.teal,
      label: fallbackBranch,
      detached: false,
      operation: null,
      badges: [],
    };
  }
  const detached = Boolean(info.detached);
  const label = detached ? info.oid || "HEAD" : info.head || fallbackBranch;
  if (!label) return null;
  const badges = [];
  if (!detached && !info.upstream) {
    badges.push({ kind: "noUpstream", glyph: GLYPH.cloudOff, color: PALETTE.overlay0, text: null });
  }
  if (info.behind > 0) {
    badges.push({ kind: "behind", glyph: GLYPH.arrowDown, color: PALETTE.blue, text: String(info.behind) });
  }
  if (info.ahead > 0) {
    badges.push({ kind: "ahead", glyph: GLYPH.arrowUp, color: PALETTE.green, text: String(info.ahead) });
  }
  if (info.stash > 0) {
    badges.push({ kind: "stash", glyph: GLYPH.stack, color: PALETTE.mauve, text: String(info.stash) });
  }
  return {
    glyph: detached ? GLYPH.commit : GLYPH.branch,
    color: PALETTE.teal,
    label,
    detached,
    operation: info.operation ?? null,
    badges,
  };
}

// program の名前が name の端末の枠。今のタブのものを先に、なければ別のタブのもの。別のコンピューターの枠と mod の枠は除く
function findProgramPane(panes, tab, name) {
  const all = panes.filter((p) => p.terminal && p.program?.name === name && !isRemoteAddress(p.pane));
  return all.find((p) => p.tab === tab) ?? all[0] ?? null;
}

// wtr を動かしている枠
export function findWtrPane(panes, tab) {
  return findProgramPane(panes, tab, "wtr");
}

// terminal-browser を動かしている枠
export function findBrowserPane(panes, tab) {
  return findProgramPane(panes, tab, "terminal-browser");
}

// wtr の status.json の open のうち、tree が出した依頼 (id が pendingId) の段階。
// started (同じ端末でツールを始めた)、ended (終わった)、browsed (ブラウザーに開かせた) だけを返し、
// external (macOS の open に渡した)、failed (wtr が自分で知らせる)、別の依頼のものは null
export function wtrOpenPhase(status, pendingId) {
  const open = status?.open;
  if (pendingId == null || open?.id !== pendingId) return null;
  return ["started", "ended", "browsed"].includes(open.phase) ? open.phase : null;
}

// フッター (git 状態 + ブランチ名) の縦寸法 (px)。
// 0 / 1 / 2 行のいずれでも METRICS.row (24px) の倍数に揃え、一覧の最下行が見切れないようにする。
// borderTop + padTop + padBottom + rowHeight * rows === height
export function footerLayout(rows) {
  if (rows <= 0) return { height: 0, rowHeight: 0, padTop: 0, padBottom: 0, borderTop: 0 };
  const borderTop = 1;
  const height = METRICS.row * rows;
  if (rows === 1) {
    return { height, rowHeight: height - borderTop, padTop: 0, padBottom: 0, borderTop };
  }
  const rowHeight = 20;
  const pad = height - borderTop - rowHeight * rows;
  const padTop = Math.floor(pad / 2);
  const padBottom = pad - padTop;
  return { height, rowHeight, padTop, padBottom, borderTop };
}
