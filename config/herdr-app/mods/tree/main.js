// 帯のファイルブラウザ (yazi 型の単一ディレクトリ表示)。
// 今の space のリポジトリ (なければフォルダ) を根に、現在のフォルダ直下をフラットに並べ、
// 一番下にブランチ状態と git ファイル状態の専用行、その下にブランチ名を出す。判断は logic.js、
// 記号と色と寸法は ui.js、ブランチを選ぶ窓の判断は branches.js、描画は picker.js
import * as fs from "fs/promises";
import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  agents,
  appHome,
  checking,
  exec,
  focused,
  home,
  nextCommand,
  panes,
  readTextFile,
  run,
  shared,
  spaces,
  theme,
  watchFolder,
} from "herdr";
import { GLYPH, GLYPH_INK, METRICS, PALETTE, REMOTE_LABEL, cells, isRemoteAddress, isRemoteSpace } from "./ui.js";
import { RETRY_MS, repoRoot } from "./data.js";
import {
  GIT_STYLE,
  branchView,
  breadcrumbs,
  counts,
  detectGitOperation,
  dirName,
  entryIcon,
  entryState,
  listEntries,
  parentDir,
  parseBranchHeader,
  parseStatus,
  resolveCursor,
  treeRoot,
  WTR_OPEN_KEY,
  findWtrPane,
} from "./logic.js";
import { REFS_ARGS, failureReason, filterBranches, parseRefs, switchPlan } from "./branches.js";
import { renderPicker } from "./picker.js";

const FONT = "Moralerspace Neon HW";
const PAD_RIGHT = 10;
const PER_FOLDER = 500; // 同梱の files と同じ
const GIT_TIMEOUT = 5000;
const SWITCH_TIMEOUT = 15000;
const HOME_POLL = 10000;
const FOCUS_POLL = 100;
const SELECT_DEBOUNCE_MS = 35;
// state.json を書いてから wtr が読み替えるまで待つ時間 (wtr の見張りの間引き 50ms と読み込み)。
// 待たずにキーを送ると、wtr が前のファイルを開く
const WTR_SETTLE_MS = 300;
const WTR_START_MS = 3000; // キーを送ってから、開いたもの (nvim など) が始まるのを待つ上限
const WTR_WATCH_MS = 200; // 開いたものが終わったかを見る間隔
const STEP_JUMP = 5;
const PAGE_JUMP = 10;
const MAX_BREADCRUMBS = 3;

// ステータスバーと行右端の git 記号の描画領域 (16px 時、Moralerspace Neon HW の実寸)。
// x はグリフ左側の空き、w は描画幅。これに合わせて箱を作るとマークと数字・状態同士の間隔が全記号で均一になる
const STATUS_GLYPH_BOX = {
  [GLYPH.diffModified]: { w: 14, x: 0 },
  [GLYPH.diffAdded]: { w: 14, x: 0 },
  [GLYPH.diffRemoved]: { w: 14, x: 0 },
  [GLYPH.diffIgnored]: { w: 14, x: 0 },
  "?": { w: 7, x: 0.5 },
  [GLYPH.cloudOff]: { w: 16, x: 0 },
  [GLYPH.arrowUp]: { w: 10, x: 3.25 },
  [GLYPH.arrowDown]: { w: 10, x: 3.25 },
  [GLYPH.stack]: { w: 13, x: 0 },
};
const STATUS_MARK_GAP = 3; // マークと数字の間 (px)
const STATUS_ITEM_GAP = 10; // 状態同士の間 (px)
const FOOTER_ROW = 20; // フッター内の 1 行の高さ (git 状態とブランチ名の縦の間隔を詰める)
const FOOTER_PAD_Y = 5; // フッター上下の余白 (区切り線とウィンドウ下端にゆとりを持たせる)

function load(key, fallback) {
  try {
    const text = localStorage.getItem(key);
    return text == null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 覚えられなくても表示はする
  }
}

const baseName = (path) => path.replace(/\/+$/, "").split("/").pop() || path;
const trimSlash = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);
const isHome = (path) => trimSlash(path) === trimSlash(home());

// 今の space (focused() の space、なければ表示中の space)
function currentSpace() {
  const list = spaces();
  const id = focused()?.space;
  return list.find((s) => s.id === id) ?? list.find((s) => s.active) ?? null;
}

// 今見ているタブの枠。focused() の枠、なければそのタブの最初の端末の枠。
// 根とブランチの欄は、どちらもこの枠の場所で決める
function currentPane() {
  const f = focused();
  if (!f) return null;
  const all = panes();
  return (
    (f.pane && all.find((p) => p.pane === f.pane)) ||
    all.find((p) => p.tab === f.tab && p.focused) ||
    all.find((p) => p.tab === f.tab && p.terminal) ||
    null
  );
}

async function readFolder(path) {
  const entries = await fs.readdir(path, { withFileTypes: true });
  const out = [];
  for (const e of entries) {
    if (e.name === ".git") continue;
    // herdr の Dirent は name と isDirectory() だけを持つ (stat も isSymbolicLink もない)
    out.push({ name: e.name, dir: e.isDirectory() });
    if (out.length >= PER_FOLDER) break;
  }
  return out;
}

// pid の子プロセスの pid の一覧。子がなければ []、調べられなければ null
async function childPids(pid) {
  const r = await exec("pgrep", ["-P", String(pid)]).catch(() => null);
  if (r == null || r.code > 1) return null;
  return r.stdout.split("\n").filter(Boolean);
}

async function readSmallFile(path) {
  try {
    return (await fs.readFile(path, "utf8")).trim();
  } catch {
    return null;
  }
}

// .git (worktree 対応で --git-dir) の状態ファイルから、rebase / merge などの作業の途中を読む
async function readGitOperation(root, opts) {
  const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-dir"], opts).catch(() => null);
  const gitDir = r?.code === 0 ? r.stdout.trim() : null;
  if (!gitDir) return null;
  const names = await fs.readdir(gitDir).catch(() => null);
  if (!names) return null;
  const entries = new Set(names);
  let rebaseMerge = null;
  if (entries.has("rebase-merge")) {
    const [msgnum, end] = await Promise.all([
      readSmallFile(`${gitDir}/rebase-merge/msgnum`),
      readSmallFile(`${gitDir}/rebase-merge/end`),
    ]);
    rebaseMerge = { msgnum, end };
  }
  let rebaseApply = null;
  if (entries.has("rebase-apply")) {
    const applyNames = new Set(await fs.readdir(`${gitDir}/rebase-apply`).catch(() => []));
    const [next, last] = await Promise.all([
      readSmallFile(`${gitDir}/rebase-apply/next`),
      readSmallFile(`${gitDir}/rebase-apply/last`),
    ]);
    rebaseApply = {
      next,
      last,
      rebasing: applyNames.has("rebasing"),
      applying: applyNames.has("applying"),
    };
  }
  return detectGitOperation({
    rebaseMerge,
    rebaseApply,
    mergeHead: entries.has("MERGE_HEAD"),
    cherryPickHead: entries.has("CHERRY_PICK_HEAD"),
    revertHead: entries.has("REVERT_HEAD"),
    bisectLog: entries.has("BISECT_LOG"),
  });
}

async function readGit(root) {
  const opts = { cwd: root, timeout: GIT_TIMEOUT };
  // .git の下に何も書かない (索引の鍵、fsmonitor)。書くと見張りがまた読み直す
  const [status, listed, branchRes, operation] = await Promise.all([
    exec(
      "git",
      ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"],
      opts,
    ),
    exec("git", ["ls-files", "-o", "-i", "--exclude-standard", "--directory", "-z"], opts).catch(() => null),
    exec(
      "git",
      ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--show-stash", "-z", "--no-renames", "--untracked-files=no"],
      opts,
    ).catch(() => null),
    readGitOperation(root, opts).catch(() => null),
  ]);
  if (status.code !== 0) return null;
  const ignored = new Set();
  if (listed?.code === 0) {
    for (const p of listed.stdout.split("\0")) if (p) ignored.add(p.replace(/\/+$/, ""));
  }
  const branchInfo = branchRes?.code === 0 ? { ...parseBranchHeader(branchRes.stdout), operation } : null;
  return { states: parseStatus(status.stdout), ignored, branchInfo };
}

export default class Tree extends View {
  init(_props, cx) {
    this.showHidden = load("showHidden", false) === true;
    this.spaceKey = null; // 根を決めた space (id とフォルダ)
    this.noRepoAt = null; // git が見つからなかった時刻 (ms)。見つかったか読んでいるあいだは null
    this.root = null; // 絶対パス。null: 根がない (別のコンピューター、space がない、まだ決めていない)
    this.remote = false;
    this.isRepo = false;
    this.cwd = ""; // 根からの相対パス (ルート直下は "")
    this.cursorByDir = new Map(); // フォルダ相対パス → 最後にカーソルがあった項目名
    this.cache = new Map(); // フォルダ相対パス → [{ name, dir }]
    this.loadingDirs = new Set(); // 読み込み中のフォルダ相対パス
    this.states = {};
    this.ignored = new Set();
    this.saved = new Map(); // 根 → { cwd, cursorByDir }。space を行き来しても位置を覚える
    this.context = null; // 根ごとの読み込みと見張り
    this.icons = null;
    this.entries = [];
    this.cursor = -1;
    this.pendingG = false; // gg / gh の 1 つ目の g を押した
    this.filterMode = false; // / や f で絞り込み入力中
    this.filter = "";
    this.picker = null; // ブランチを選ぶ窓。{ root, current, all, query, cursor, message, busy }
    this.branch = null;
    this.branchInfo = null;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.scrollReveal = false; // 次の描画でカーソルの行を最小スクロールで画面に入れる
    this.wtrDirReady = false;
    this.selectTimer = null;
    this.lastSelected = null;
    this.lastWriteAt = 0; // state.json を最後に書いた時刻 (ms)
    this.openToken = null; // wtr で開いたものの終わりを見張っている印。新しく開くと差し替わる
    this.lastPrefetchKey = null;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/data/yazi-icons.json`);
        if (text != null) this.icons = JSON.parse(text);
      } catch {
        // 表がなければ既定のアイコン
      }
      cx.notify();
    });
    if (checking()) return;
    this.poll = cx.timer.every(HOME_POLL, (cx) => {
      if (this.root && isHome(this.root)) this.reload(cx);
    });
    // focus が外れても再描画されないので、選んだ行の色が 1 回遅れる。変わったときだけ描き直す
    this.wasFocused = false;
    this.focusPoll = cx.timer.every(FOCUS_POLL, (cx) => {
      const now = this.handle.is_focused();
      // tree.toggle で戻る先。tree の外で最後に focus していた pane
      if (!now) this.lastPane = focused()?.pane ?? this.lastPane;
      if (now === this.wasFocused) return;
      this.wasFocused = now;
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        if (c === "toggle") this.toggleFocus();
        cx.notify();
      }
    });
  }

  // tree にいなければ tree へ、いれば最後に focus していた pane へ戻す
  toggleFocus() {
    if (!this.handle.is_focused()) {
      this.handle.focus();
    } else if (this.lastPane) {
      run("pane.focus", { pane: this.lastPane });
    }
  }

  close() {
    this.stopContext();
    this.poll?.cancel();
    this.focusPoll?.cancel();
    this.selectTimer?.cancel();
  }

  stopContext() {
    if (!this.context) return;
    this.context.stopped = true;
    this.context.watch?.cancel();
    this.context = null;
    this.loadingDirs.clear();
  }

  dirPath(rel) {
    return rel ? `${this.root}/${rel}` : this.root;
  }

  absPath(entry) {
    return `${this.root}/${entry.rel}`;
  }

  // space か、今見ている枠の場所が変わったら根を決め直す。git のルートは非同期なので、決まるまでは前の根のまま
  updateRoot(pane, cx) {
    const space = currentSpace();
    const cwd = pane?.cwd || null;
    const remote = isRemoteSpace(space) || (pane != null && isRemoteAddress(pane.pane));
    const key = space ? JSON.stringify([space.id, space.folder, space.machine, remote, cwd]) : null;
    // git が見つからなかった根は、RETRY_MS たったら決め直す (後からの git init を拾う)
    const retry = this.noRepoAt != null && Date.now() - this.noRepoAt >= RETRY_MS;
    if (key === this.spaceKey && !retry) return;
    this.spaceKey = key;
    this.noRepoAt = null;
    if (!space || remote) {
      this.setRoot(null, false, Boolean(space), cx);
      return;
    }
    if (checking()) return;
    cx.spawn(async (cx) => {
      const cwdTop = cwd ? await repoRoot(cwd) : null;
      const top = cwdTop ? null : space.folder ? await repoRoot(space.folder) : null;
      if (this.spaceKey !== key) return;
      if (!(cwdTop ?? top)) this.noRepoAt = Date.now();
      const root = treeRoot({ space, repoRoot: top, cwdRepoRoot: cwdTop, home: home() });
      this.setRoot(root, Boolean(cwdTop ?? top), false, cx);
      cx.notify();
    });
  }

  setRoot(root, isRepo, remote, cx) {
    this.remote = remote;
    if (root === this.root && isRepo === this.isRepo) return;
    if (this.root) {
      this.saved.set(this.root, { cwd: this.cwd, cursorByDir: new Map(this.cursorByDir) });
    }
    this.stopContext();
    this.picker = null; // 窓は前の根のリポジトリのもの
    this.filterMode = false;
    this.filter = "";
    this.pendingG = false;
    this.root = root;
    this.isRepo = isRepo;
    const saved = root ? this.saved.get(root) : null;
    this.cwd = saved?.cwd ?? "";
    this.cursorByDir = new Map(saved?.cursorByDir);
    this.cache = new Map();
    this.states = {};
    this.ignored = new Set();
    this.branchInfo = null;
    this.entries = [];
    this.cursor = -1;
    this.lastPrefetchKey = null;
    this.scrollReveal = true;
    if (!root) return;
    this.context = { root, stopped: false, watch: null, loading: false, again: false };
    this.reload(cx);
    this.watchRoot(this.context, cx);
  }

  // ホームは見張らない (ホーム全体の見張りは重い。10 秒ごとに読み直す)
  watchRoot(context, cx) {
    if (isHome(context.root)) return;
    cx.spawn(async (cx) => {
      while (!context.stopped) {
        try {
          context.watch = watchFolder(context.root);
          const changed = await context.watch;
          if (context.stopped) return;
          if (changed.length === 0) await cx.sleep(2000); // 取り上げられた見張りで空回りしない
          else await cx.sleep(150); // 続けて来る変更をまとめる
          this.reload(cx);
        } catch {
          if (!context.stopped) await cx.sleep(HOME_POLL); // 見張れないときは時間で読み直す
          if (!context.stopped) this.reload(cx);
        }
      }
    });
  }

  // 現在のフォルダと git を読み直す。フォルダが消えていたら存在する親へ戻る
  reload(cx) {
    const context = this.context;
    if (!context || checking()) return;
    if (context.loading) {
      context.again = true;
      return;
    }
    context.loading = true;
    cx.spawn(async (cx) => {
      try {
        do {
          context.again = false;
          let target = this.cwd;
          let entries = null;
          while (true) {
            if (context.stopped) return;
            try {
              entries = await readFolder(target ? `${context.root}/${target}` : context.root);
              break;
            } catch {
              if (!target) {
                entries = [];
                break;
              }
              target = parentDir(target);
            }
          }
          const git = this.isRepo ? await readGit(context.root).catch(() => null) : null;
          if (context.stopped) return;
          // 読み直し中に別のフォルダへ移っていたら、そのフォルダの結果だけ残す
          const nextCache = new Map();
          if (this.cwd === target) {
            nextCache.set(target, entries);
          } else {
            nextCache.set(target, entries);
            if (this.cache.has(this.cwd)) nextCache.set(this.cwd, this.cache.get(this.cwd));
          }
          this.cache = nextCache;
          this.lastPrefetchKey = null;
          if (target !== this.cwd && !this.cache.has(this.cwd)) this.cwd = target;
          this.states = git?.states ?? {};
          this.ignored = git?.ignored ?? new Set();
          this.branchInfo = git?.branchInfo ?? null;
          cx.notify();
        } while (context.again && !context.stopped);
      } finally {
        context.loading = false;
      }
    });
  }

  // 指定フォルダを読み込んでキャッシュに入れる (移動時と先読みの両方で使う)
  loadDir(rel, cx, { onReady = null } = {}) {
    const context = this.context;
    if (!context || checking()) return;
    if (this.loadingDirs.has(rel)) return;
    this.loadingDirs.add(rel);
    cx.spawn(async (cx) => {
      try {
        const entries = await readFolder(rel ? `${context.root}/${rel}` : context.root);
        if (context.stopped) return;
        this.cache.set(rel, entries);
        onReady?.(entries, cx);
        cx.notify();
      } catch {
        // 読めないフォルダは親に留める
        if (!context.stopped && this.cwd === rel && rel) {
          this.cwd = parentDir(rel);
          cx.notify();
        }
      } finally {
        this.loadingDirs.delete(rel);
      }
    });
  }

  // カーソルが乗っているフォルダの 1 段下を先読みしておき、l を押した瞬間に遅延なく入れるようにする
  prefetchHovered(cx) {
    const entry = this.entries[this.cursor];
    if (!entry?.dir || !this.context || checking()) return;
    const key = `${this.root}:${entry.rel}`;
    if (this.cache.has(entry.rel) || this.lastPrefetchKey === key) return;
    this.lastPrefetchKey = key;
    this.loadDir(entry.rel, cx);
  }

  // 今の表示一覧を再計算し、記憶していた項目名に合わせてカーソルを合わせる
  syncEntries(fallbackIndex = 0) {
    const raw = this.cache.get(this.cwd);
    this.entries = listEntries({
      entries: raw,
      cwd: this.cwd,
      showHidden: this.showHidden,
      filter: this.filter,
    });
    const preferred = this.cursorByDir.get(this.cwd) ?? null;
    this.cursor = resolveCursor(this.entries, preferred, fallbackIndex);
  }

  // 指定したフォルダ (ルートからの相対、ルートは "") へ移動する
  navigateTo(rel, cx, { focusName = null } = {}) {
    const cur = this.entries[this.cursor];
    if (cur) this.cursorByDir.set(this.cwd, cur.name);
    if (focusName != null) this.cursorByDir.set(rel, focusName);
    this.cwd = rel;
    this.filterMode = false;
    this.filter = "";
    this.pendingG = false;
    this.scrollReveal = true;
    if (this.cache.has(rel)) {
      this.syncEntries(0);
      this.selectCurrent(cx, { immediate: false });
      this.prefetchHovered(cx);
      // 親や既訪問フォルダはキャッシュで即表示しつつ、裏で最新化
      this.loadDir(rel, cx);
    } else {
      this.entries = [];
      this.cursor = -1;
      this.loadDir(rel, cx, {
        onReady: (_entries, cx) => {
          if (this.cwd !== rel) return;
          this.syncEntries(0);
          this.scrollReveal = true;
          this.selectCurrent(cx, { immediate: false });
          this.prefetchHovered(cx);
        },
      });
    }
  }

  enterDir(rel, cx) {
    this.navigateTo(rel, cx);
  }

  // 親フォルダへ戻る (リポジトリルート "" で止める)。さっき居たフォルダにカーソルを合わせる
  leaveDir(cx) {
    if (!this.cwd) return;
    const child = dirName(this.cwd);
    const parent = parentDir(this.cwd);
    this.navigateTo(parent, cx, { focusName: child });
  }

  // wtr に表示対象を知らせる。j/k 連打時は軽く間引き、Enter・クリックは即時書く
  writeSelect(file, { force = false } = {}) {
    if (!file || checking()) return;
    const tab = focused()?.tab ?? null;
    const key = `${tab ?? ""}\0${file}`;
    if (!force && this.lastSelected === key) return;
    this.lastSelected = key;
    this.lastWriteAt = Date.now();
    const dir = `${appHome()}/data/wtr`;
    const state = JSON.stringify({ tab, file });
    const write = () => fs.writeFile(`${dir}/state.json`, state).catch(() => {});
    if (this.wtrDirReady) {
      write();
    } else {
      fs.mkdir(dir, { recursive: true })
        .then(() => {
          this.wtrDirReady = true;
          return write();
        })
        .catch(() => {});
    }
  }

  selectCurrent(cx, { immediate = false, force = false } = {}) {
    if (!this.root) return;
    const entry = this.entries[this.cursor];
    const file = entry ? this.absPath(entry) : this.dirPath(this.cwd);
    this.selectTimer?.cancel();
    this.selectTimer = null;
    if (immediate || checking()) {
      this.writeSelect(file, { force });
      return;
    }
    this.selectTimer = cx.timer.after(SELECT_DEBOUNCE_MS, () => {
      this.selectTimer = null;
      this.writeSelect(file, { force });
    });
  }

  // カーソルのファイルを wtr の中で開き (Enter は nvim、O は専用のビューア)、wtr の枠へ focus を移す。
  // wtr が表示を読み替えてからキーを送る。wtr の枠がなければ表示だけ知らせる
  openInWtr(how, cx) {
    const entry = this.entries[this.cursor];
    if (!entry || entry.dir || !this.root) return;
    this.selectCurrent(cx, { immediate: true });
    if (checking()) return;
    const target = findWtrPane(panes(), focused()?.tab ?? null);
    if (!target) return;
    const wait = Math.max(0, this.lastWriteAt + WTR_SETTLE_MS - Date.now());
    const token = {};
    this.openToken = token;
    cx.spawn(async (cx) => {
      if (wait > 0) await cx.sleep(wait);
      const wtrPid = await this.wtrPid(target.terminal);
      const before = wtrPid ? await childPids(wtrPid) : null;
      await exec("hc", ["keys", target.terminal, WTR_OPEN_KEY[how]]).catch(() => null);
      run("pane.focus", { pane: target.pane });
      if (before) await this.returnAfterOpen(target.pane, wtrPid, before, token, cx);
    });
  }

  // wtr の端末で動く wtr の pid。端末の最初のプロセスが wtr (herdr-wtr を直に起動) か、シェルの子の wtr。
  // hc get の foreground は wtr の起動のあともシェルを指すことがあるので使わない
  async wtrPid(terminal) {
    const r = await exec("hc", ["get", terminal, "--json"]).catch(() => null);
    if (r?.code !== 0) return null;
    let root = null;
    try {
      root = JSON.parse(r.stdout).pid ?? null;
    } catch {
      return null;
    }
    if (root == null) return null;
    const all = await exec("pgrep", ["-x", "wtr"]).catch(() => null);
    if (all?.stdout.split("\n").includes(String(root))) return String(root);
    const kids = await exec("pgrep", ["-x", "-P", String(root), "wtr"]).catch(() => null);
    return kids?.stdout.split("\n").find(Boolean) ?? null;
  }

  // wtr が開いたもの (nvim など) が終わったら tree へ focus を戻す。wtr は開いたものを自分と同じプロセスグループの
  // 子として起動するので、端末の前面のプロセスは wtr のまま変わらない。そこで wtr の子を見て、キーを送る前に
  // なかった子が現れるのを待ち (始まらなければやめる)、それが消えたときに focus がまだ wtr の枠にあれば戻す。
  // 次に開いたら前の見張りはやめる
  async returnAfterOpen(pane, wtrPid, before, token, cx) {
    const startBy = Date.now() + WTR_START_MS;
    let child = null;
    while (child == null) {
      if (this.openToken !== token || Date.now() > startBy) return;
      await cx.sleep(WTR_WATCH_MS);
      const now = await childPids(wtrPid);
      if (now == null) return;
      child = now.find((pid) => !before.includes(pid)) ?? null;
    }
    for (;;) {
      if (this.openToken !== token) return;
      await cx.sleep(WTR_WATCH_MS);
      const now = await childPids(wtrPid);
      if (now == null || !now.includes(child)) break;
    }
    if (this.openToken !== token || focused()?.pane !== pane) return;
    this.openToken = null;
    this.handle.focus();
    cx.notify();
  }

  moveTo(index, cx) {
    if (this.entries.length === 0) return;
    const next = Math.max(0, Math.min(this.entries.length - 1, index));
    this.cursor = next;
    const entry = this.entries[next];
    if (entry) this.cursorByDir.set(this.cwd, entry.name);
    this.scrollReveal = true;
    this.selectCurrent(cx, { immediate: false });
    this.prefetchHovered(cx);
  }

  // ブランチの欄が出ているときだけ開ける。対象はツリーの根のリポジトリ (detached HEAD でも開ける)
  openPicker(cx) {
    if (!this.isRepo || !this.root || checking()) return;
    const current = this.branchInfo?.detached ? null : (this.branchInfo?.head ?? this.branch);
    const picker = { root: this.root, current, all: [], query: "", cursor: 0, message: null, busy: false };
    this.picker = picker;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", REFS_ARGS, { cwd: picker.root, timeout: GIT_TIMEOUT });
        if (this.picker !== picker) return;
        if (r.code === 0) picker.all = parseRefs(r.stdout, picker.current, picker.root);
        else picker.message = failureReason(r.stderr);
      } catch (err) {
        if (this.picker === picker) picker.message = String(err?.message ?? err);
      }
      cx.notify();
    });
  }

  pickerRows() {
    return this.picker ? filterBranches(this.picker.all, this.picker.query) : [];
  }

  // 同じリポジトリにいるエージェント。名前は agents の mod が付けたもの、なければタブの名前
  agentStates() {
    const names = shared("agent-names") ?? {};
    const all = panes();
    return agents()
      .filter((a) => !isRemoteAddress(a.address))
      .map((a) => ({
        name: names[a.address] ?? a.tab_name,
        status: a.status,
        cwd: all.find((p) => p.pane === a.pane)?.cwd ?? null,
      }));
  }

  choose(cx) {
    const picker = this.picker;
    const branch = this.pickerRows()[picker.cursor];
    if (!branch || picker.busy) return;
    const plan = switchPlan({
      branch,
      agents: this.agentStates(),
      root: picker.root,
      spaces: spaces()
        .filter((s) => !isRemoteSpace(s))
        .map((s) => ({ id: s.id, folder: s.folder })),
    });
    if (plan.action === "none") this.picker = null;
    else if (plan.action === "refuse") picker.message = plan.reason;
    else if (plan.action === "space") {
      this.picker = null;
      run("space.select", { id: plan.id });
    } else {
      picker.busy = true;
      picker.message = null;
      cx.spawn(async (cx) => {
        try {
          const r = await exec("git", plan.args, { cwd: picker.root, timeout: SWITCH_TIMEOUT });
          if (r.code === 0) {
            if (this.picker === picker) this.picker = null;
            this.reload(cx);
          } else picker.message = failureReason(r.stderr);
        } catch (err) {
          picker.message = String(err?.message ?? err);
        } finally {
          picker.busy = false;
        }
        cx.notify();
      });
    }
  }

  // ブランチ選択窓が開いている間のキー
  pickerKey(e, cx) {
    const picker = this.picker;
    const m = e.modifiers ?? {};
    if (m.alt || m.platform) return;
    const n = this.pickerRows().length;
    const typed = !m.control ? e.key_char || null : null;
    if (e.key === "escape") this.picker = null;
    else if (e.key === "enter") this.choose(cx);
    else if (e.key === "backspace") {
      if (picker.query) {
        picker.query = [...picker.query].slice(0, -1).join("");
        picker.cursor = 0;
      }
    } else if (e.key === "down" || (m.control && e.key === "n") || (e.key === "j" && !picker.query && typed === "j")) {
      picker.cursor = Math.min(Math.max(0, n - 1), picker.cursor + 1);
    } else if (e.key === "up" || (m.control && e.key === "p") || (e.key === "k" && !picker.query && typed === "k")) {
      picker.cursor = Math.max(0, picker.cursor - 1);
    } else if (m.control) return;
    else if (typed) {
      picker.query += typed;
      picker.cursor = 0;
    }
    cx.stop_propagation();
    cx.notify();
  }

  // インクリメンタル絞り込み入力中のキー
  filterKey(e, cx) {
    const m = e.modifiers ?? {};
    if (m.alt || m.platform) return;
    if (e.key === "escape") {
      this.filterMode = false;
      this.filter = "";
      this.syncEntries(0);
      this.scrollReveal = true;
    } else if (e.key === "enter") {
      this.filterMode = false;
      this.selectCurrent(cx, { immediate: true });
    } else if (e.key === "backspace") {
      if (this.filter) {
        this.filter = [...this.filter].slice(0, -1).join("");
        this.syncEntries(0);
        this.scrollReveal = true;
        this.selectCurrent(cx, { immediate: false });
      } else {
        this.filterMode = false;
      }
    } else if (e.key === "down" || (m.control && e.key === "n")) {
      this.moveTo(this.cursor + 1, cx);
    } else if (e.key === "up" || (m.control && e.key === "p")) {
      this.moveTo(this.cursor - 1, cx);
    } else if (m.control) {
      return;
    } else if (e.key_char) {
      this.filter += e.key_char;
      this.syncEntries(0);
      this.scrollReveal = true;
      this.selectCurrent(cx, { immediate: false });
    } else {
      return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  key(e, cx) {
    if (this.picker) {
      this.pickerKey(e, cx);
      return;
    }
    if (this.filterMode) {
      this.filterKey(e, cx);
      return;
    }
    const m = e.modifiers ?? {};
    if (m.alt || m.platform) return;
    if (m.control) {
      if (e.key === "d") this.moveTo(this.cursor + PAGE_JUMP, cx);
      else if (e.key === "u") this.moveTo(this.cursor - PAGE_JUMP, cx);
      else return;
      cx.stop_propagation();
      cx.notify();
      return;
    }

    const pendingG = this.pendingG;
    this.pendingG = false;
    if (pendingG) {
      if (e.key === "g" && !m.shift) {
        this.moveTo(0, cx);
        cx.stop_propagation();
        cx.notify();
        return;
      }
      if (e.key === "h" && !m.shift) {
        if (this.cwd) this.navigateTo("", cx);
        cx.stop_propagation();
        cx.notify();
        return;
      }
    }

    const entry = this.entries[this.cursor];
    const shiftJ = (e.key === "j" && m.shift) || e.key === "J";
    const shiftK = (e.key === "k" && m.shift) || e.key === "K";
    const shiftG = (e.key === "g" && m.shift) || e.key === "G";
    const shiftO = (e.key === "o" && m.shift) || e.key === "O";

    if (shiftJ) this.moveTo(this.cursor + STEP_JUMP, cx);
    else if (shiftK) this.moveTo(this.cursor - STEP_JUMP, cx);
    else if (e.key === "j" || e.key === "down") this.moveTo(this.cursor + 1, cx);
    else if (e.key === "k" || e.key === "up") this.moveTo(this.cursor - 1, cx);
    else if (e.key === "pagedown") this.moveTo(this.cursor + PAGE_JUMP, cx);
    else if (e.key === "pageup") this.moveTo(this.cursor - PAGE_JUMP, cx);
    else if (e.key === "l" || e.key === "right") {
      if (entry?.dir) this.enterDir(entry.rel, cx);
      else if (entry) this.selectCurrent(cx, { immediate: true, force: true });
    } else if (e.key === "enter") {
      // フォルダは中へ入らず、表示 (README) だけ
      if (entry?.dir) this.selectCurrent(cx, { immediate: true, force: true });
      else this.openInWtr("editor", cx);
    } else if (shiftO) {
      this.openInWtr("viewer", cx);
    } else if (e.key === "h" || e.key === "left") {
      this.leaveDir(cx);
    } else if (shiftG) {
      this.moveTo(this.entries.length - 1, cx);
    } else if (e.key === "g" && !m.shift) {
      this.pendingG = true;
    } else if ((e.key === "/" || e.key === "f") && !m.shift) {
      this.filterMode = true;
    } else if (e.key === ".") {
      this.showHidden = !this.showHidden;
      save("showHidden", this.showHidden);
      this.syncEntries(Math.max(0, this.cursor));
      this.scrollReveal = true;
      this.selectCurrent(cx, { immediate: false });
    } else if (e.key === "b" && !m.shift) {
      this.openPicker(cx);
    } else if (e.key === "y" && !m.shift) {
      const target = entry ? this.absPath(entry) : this.dirPath(this.cwd);
      if (target) cx.write_to_clipboard(target);
    } else if (e.key === "r" && !m.shift) {
      this.reload(cx);
    } else if (e.key === "escape") {
      if (this.filter) {
        this.filter = "";
        this.syncEntries(0);
        this.scrollReveal = true;
      } else {
        run("pane.go", { direction: "right" });
      }
    } else {
      return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  // 左の記号枠 (slotCells)。見た目の幅 (GLYPH_INK、未知のアイコンは中央値) の箱に入れて中央寄せし、
  // workspace の space / tab / agent と描画中心 (padLeft + slot/2) を揃える
  slotGlyph(text, color, size = METRICS.glyphSize) {
    const w = GLYPH_INK[text] ?? METRICS.defaultGlyphInk;
    return div()
      .flex_none()
      .w(cells(METRICS.slotCells))
      .h_full()
      .flex()
      .items_center()
      .justify_center()
      .child(div().flex_none().w(w).text_size(size).text_color(color).child(text));
  }

  // ステータスバー用の記号。実寸 (STATUS_GLYPH_BOX) の箱に左余白を打ち消して入れ、
  // 全記号でマークと数字の間隔・状態同士の間隔・左右端を揃える
  statusGlyph(text, color) {
    const box = STATUS_GLYPH_BOX[text] ?? { w: METRICS.glyphSize, x: 0 };
    return div()
      .flex_none()
      .relative()
      .w(box.w)
      .h_full()
      .child(
        div()
          .absolute()
          .top_0()
          .bottom_0()
          .left(-box.x)
          .flex()
          .items_center()
          .text_size(METRICS.glyphSize)
          .text_color(color)
          .child(text),
      );
  }

  // 行の右端の git 印。固定幅 (glyphSize) の中央に実寸の記号を置き、下のステータスバーの右端と揃える
  glyph(text, color) {
    return div()
      .flex_none()
      .w(METRICS.glyphSize)
      .h_full()
      .flex()
      .items_center()
      .justify_center()
      .child(this.statusGlyph(text, color));
  }

  // 根の行: 帯全体の左基準線 (padLeft) に揃える。クリックでルートに戻る
  renderHeader() {
    return h_flex()
      .id("tree-root")
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(METRICS.padLeft)
      .pr(PAD_RIGHT)
      .items_center()
      .when(Boolean(this.cwd), (el) => el.cursor_pointer())
      .on_click((_e, cx) => {
        this.handle.focus();
        if (this.cwd) this.navigateTo("", cx);
        cx.notify();
      })
      .child(this.slotGlyph(GLYPH.rootClosed, PALETTE.peach, METRICS.rootGlyphSize))
      .child(div().flex_none().w(cells(METRICS.gapCells)))
      .child(div().flex_1().min_w(0).truncate().font_weight(700).text_color(PALETTE.text).child(baseName(this.root)));
  }

  // 階層に潜っているときだけ出すパンくず。各親セグメントのクリックでそこへ戻れる
  renderBreadcrumbs() {
    const all = breadcrumbs(this.cwd);
    if (all.length === 0) return null;
    const clipped = all.length > MAX_BREADCRUMBS;
    const shown = clipped ? all.slice(-MAX_BREADCRUMBS) : all;
    const hiddenParent = clipped ? all[all.length - MAX_BREADCRUMBS - 1] : null;
    const parts = [];
    if (hiddenParent) {
      parts.push(
        div()
          .id("crumb-ellipsis")
          .flex_none()
          .cursor_pointer()
          .text_color(PALETTE.subtext0)
          .hover((s) => s.text_color(PALETTE.text))
          .on_click((_e, cx) => {
            this.handle.focus();
            this.navigateTo(hiddenParent.rel, cx);
            cx.notify();
          })
          .child("…"),
      );
      parts.push(div().flex_none().px(3).text_color(PALETTE.overlay0).child("/"));
    }
    shown.forEach((seg, i) => {
      const isLast = i === shown.length - 1;
      if (i > 0) parts.push(div().flex_none().px(3).text_color(PALETTE.overlay0).child("/"));
      parts.push(
        div()
          .id(`crumb-${seg.rel}`)
          .when(isLast, (el) => el.flex_1().min_w(0).truncate().font_weight(600).text_color(PALETTE.sky))
          .when(!isLast, (el) =>
            el
              .flex_none()
              .cursor_pointer()
              .text_color(PALETTE.subtext0)
              .hover((s) => s.text_color(PALETTE.text))
              .on_click((_e, cx) => {
                this.handle.focus();
                this.navigateTo(seg.rel, cx);
                cx.notify();
              }),
          )
          .child(seg.label),
      );
    });
    return h_flex()
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(METRICS.padLeft + cells(METRICS.slotCells + METRICS.gapCells))
      .pr(PAD_RIGHT)
      .items_center()
      .overflow_hidden()
      .text_size(METRICS.fontSize - 1)
      .children(parts);
  }

  // / または f の絞り込みバー
  renderFilterBar() {
    if (!this.filterMode && !this.filter) return null;
    const total = listEntries({ entries: this.cache.get(this.cwd), cwd: this.cwd, showHidden: this.showHidden }).length;
    return h_flex()
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(METRICS.padLeft)
      .pr(PAD_RIGHT)
      .items_center()
      .bg(PALETTE.surface0)
      .border_b(1)
      .border_color(PALETTE.surface2)
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(this.filterMode ? PALETTE.yellow : PALETTE.subtext0)
          .child(`/ ${this.filter}${this.filterMode ? "▏" : ""}`),
      )
      .child(div().flex_none().pl(6).text_color(PALETTE.overlay2).child(`${this.entries.length}/${total}`));
  }

  // フラットな 1 行: [アイコン][間][名前][右端の git の印]
  // シングルクリックで選択 (wtr 表示)、フォルダのダブルクリックで中へ入る
  renderEntry(entry, i, isFocused) {
    const selected = i === this.cursor;
    const active = selected && isFocused;
    const icon = entryIcon(entry, this.icons, active);
    const state = this.isRepo ? entryState(this.states, this.ignored, entry) : null;
    const style = state ? GIT_STYLE[state] : null;
    const isIgnored = state === "ignored";
    const nameColor = isIgnored ? PALETTE.overlay0 : entry.dir ? PALETTE.blue : PALETTE.text;
    const iconColor = isIgnored ? PALETTE.overlay0 : icon.fg;
    return h_flex()
      .id(`entry-${entry.rel}`)
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(METRICS.padLeft)
      .pr(PAD_RIGHT)
      .items_center()
      // tree の focus は外枠 (藤色) が示すので、選択行は focus の有無で変えない
      .when(selected, (x) => x.bg(PALETTE.surface0))
      .drag_paths([this.absPath(entry)])
      .on_click((e, cx) => {
        this.handle.focus();
        this.cursor = i;
        this.cursorByDir.set(this.cwd, entry.name);
        if (e.click_count >= 2 && entry.dir) {
          this.enterDir(entry.rel, cx);
        } else {
          this.selectCurrent(cx, { immediate: true, force: true });
          this.prefetchHovered(cx);
        }
        cx.notify();
      })
      .child(this.slotGlyph(icon.text, iconColor))
      .child(div().flex_none().w(cells(METRICS.gapCells)))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .when(active, (el) => el.font_weight(600))
          .text_color(nameColor)
          .child(entry.name),
      )
      .children(style ? [this.glyph(style.glyph, style.color)] : []);
  }

  // 一番下に置くブランチ名の行。クリックか b キーでピッカーを開く
  renderBranch(view) {
    return h_flex()
      .id("tree-branch")
      .flex_none()
      .w_full()
      .h(FOOTER_ROW)
      .pl(METRICS.padLeft)
      .pr(PAD_RIGHT)
      .items_center()
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.handle.focus();
        this.openPicker(cx);
        cx.notify();
      })
      .child(this.slotGlyph(view.glyph, view.color))
      // 記号は枠の中央に寄るので、細い記号ほど名前との間が空く。ファイルの記号 (defaultGlyphInk) と同じ見た目の間隔になるよう詰める
      .child(div().flex_none().w(cells(METRICS.gapCells) - (METRICS.defaultGlyphInk - (GLYPH_INK[view.glyph] ?? METRICS.defaultGlyphInk)) / 2))
      // 名前は文字の色。色は記号だけに付ける (Issue #165)
      .child(div().flex_1().min_w(0).truncate().font_weight(700).text_color(PALETTE.text).child(view.label));
  }

  // ブランチ名の上に置く専用行: 左にブランチ状態 (作業の途中・リモートなし・遅れ・進み・退避)、右に git ファイル状態の集計数。
  // 表示する状態が何もないときは隠す
  renderStatusBar(branch) {
    const branchMarks = [];
    if (branch?.operation) {
      branchMarks.push(
        div().flex_none().font_weight(700).text_color(PALETTE.peach).child(branch.operation),
      );
    }
    for (const b of branch?.badges ?? []) {
      branchMarks.push(
        b.text == null
          ? this.statusGlyph(b.glyph, b.color)
          : h_flex()
              .flex_none()
              .h_full()
              .gap(STATUS_MARK_GAP)
              .items_center()
              .child(this.statusGlyph(b.glyph, b.color))
              .child(div().text_color(b.color).child(b.text)),
      );
    }
    const fileMarks = this.isRepo
      ? counts(this.states).map(({ state, n }) =>
          h_flex()
            .flex_none()
            .h_full()
            .gap(STATUS_MARK_GAP)
            .items_center()
            .child(this.statusGlyph(GIT_STYLE[state].glyph, GIT_STYLE[state].color))
            .child(div().text_color(PALETTE.subtext0).child(String(n))),
        )
      : [];
    if (branchMarks.length === 0 && fileMarks.length === 0) return null;
    return h_flex()
      .id("tree-status")
      .flex_none()
      .w_full()
      .h(FOOTER_ROW)
      .pl(METRICS.padLeft)
      .pr(PAD_RIGHT)
      .gap(STATUS_ITEM_GAP)
      .items_center()
      .overflow_hidden()
      .when(branchMarks.length > 0, (el) =>
        el.child(h_flex().flex_none().h_full().gap(STATUS_ITEM_GAP).items_center().children(branchMarks)),
      )
      .child(div().flex_1().min_w(0))
      .when(fileMarks.length > 0, (el) =>
        el.child(h_flex().flex_none().h_full().gap(STATUS_ITEM_GAP).items_center().children(fileMarks)),
      );
  }

  // focus を pane の focus の枠と同じ色で示す。枠は中身の上に重ねて描き、選択行の地を帯の端まで届かせる
  // (中身を枠で囲むと、枠の幅だけ選択行の左右に隙間が残る)。
  // is_focused() で塗ると、focus が外れても再描画されず 1 回遅れるので、.focus() の style にする。
  // .focus() は focus を持つ要素にしか効かないので、重ねた枠が focus とキー入力を受ける
  render(cx) {
    return div()
      .size_full()
      .relative()
      .child(this.renderBody(cx))
      .child(
        div()
          .absolute()
          .inset_0()
          .border_1()
          .border_color("#00000000")
          .focus((el) => el.border_color(PALETTE.lavender))
          .track_focus(this.handle)
          .on_key_down((e, cx) => this.key(e, cx)),
      );
  }

  renderBody(cx) {
    const pane = currentPane();
    this.updateRoot(pane, cx);
    const isFocused = this.handle.is_focused();
    const base = v_flex()
      .id("tree")
      .size_full()
      .font_family(FONT)
      .text_size(METRICS.fontSize)
      .text_color(PALETTE.text)
      .relative();
    if (this.remote) {
      this.entries = [];
      this.cursor = -1;
      this.branch = null;
      this.picker = null;
      return base.child(
        h_flex()
          .flex_none()
          .h(METRICS.row)
          .pl(METRICS.padLeft)
          .items_center()
          .text_color(theme().dim)
          .child(REMOTE_LABEL),
      );
    }
    if (!this.root) {
      this.entries = [];
      this.cursor = -1;
      this.branch = null;
      this.picker = null;
      return base;
    }

    // 根が git のリポジトリで、ブランチまたは detached HEAD の情報があるときだけ出す
    const branch = this.isRepo ? branchView(this.branchInfo, pane?.branch ?? null) : null;
    this.branch = branch && !branch.detached ? branch.label : null;
    if (!branch) this.picker = null;

    this.syncEntries(Math.max(0, this.cursor));
    this.prefetchHovered(cx);

    if (this.scrollReveal && this.cursor >= 0) {
      this.scroll.scroll_to_item(this.cursor);
      this.scrollReveal = false;
    }

    const crumbs = this.renderBreadcrumbs();
    const filterBar = this.renderFilterBar();
    const loaded = this.cache.has(this.cwd);
    const listChildren =
      this.entries.length > 0
        ? this.entries.map((entry, i) => this.renderEntry(entry, i, isFocused))
        : [
            div()
              .flex_none()
              .pl(METRICS.padLeft + cells(METRICS.slotCells + METRICS.gapCells))
              .py(6)
              .text_color(theme().dim)
              .child(!loaded ? "Loading…" : this.filter ? "No matches" : "Empty"),
          ];

    const statusBar = this.renderStatusBar(branch);
    const footerChildren = [...(statusBar ? [statusBar] : []), ...(branch ? [this.renderBranch(branch)] : [])];
    return base
      .child(this.renderHeader())
      .children(crumbs ? [crumbs] : [])
      .children(filterBar ? [filterBar] : [])
      .child(
        v_flex()
          .id("tree-list")
          .flex_shrink_1()
          .min_h(0)
          .overflow_y_scroll()
          .track_scroll(this.scroll)
          .children(listChildren),
      )
      // フッターを下端に寄せる空き。行が溢れたときは一覧が縮んでスクロールし、これは高さ 0 になる
      .child(div().flex_1())
      .when(footerChildren.length > 0, (el) =>
        el.child(
          v_flex()
            .id("tree-footer")
            .flex_none()
            .w_full()
            .py(FOOTER_PAD_Y)
            .border_t(1)
            .border_color(PALETTE.surface2)
            .children(footerChildren),
        ),
      )
      .children(this.picker ? [this.renderPickerWindow(footerChildren.length)] : []);
  }

  // フッター (git 状態とブランチ名) のすぐ上に重ねる。幅は帯の幅から左右の余白を引いたもの (left と right で決める)
  renderPickerWindow(footerRows) {
    const rows = this.pickerRows();
    this.picker.cursor = Math.max(0, Math.min(this.picker.cursor, rows.length - 1));
    const { query, cursor, message } = this.picker;
    return div()
      .absolute()
      .left(METRICS.padLeft)
      .right(METRICS.padLeft)
      // フッターの高さ (行、上下の余白、上の区切り線 1px) の分だけ上げ、フッターの外に出す
      .bottom(FOOTER_ROW * footerRows + FOOTER_PAD_Y * 2 + 1)
      .child(renderPicker({ query, rows, cursor, message, width: null }));
  }
}
