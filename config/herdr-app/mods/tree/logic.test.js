import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStatus,
  ORDER,
  STRENGTH,
  folderState,
  isIgnoredPath,
  entryState,
  counts,
  GIT_STYLE,
  fileIcon,
  entryIcon,
  listEntries,
  treeRoot,
  parentDir,
  dirName,
  breadcrumbs,
  resolveCursor,
  parseBranchHeader,
  detectGitOperation,
  branchView,
  findWtrPane,
  findBrowserPane,
  footerLayout,
  wtrOpenPhase,
} from "./logic.js";
import { GLYPH, METRICS, PALETTE } from "./ui.js";

test("parseStatus: 空白と日本語のパス", () => {
  const z = [" M docs/設計 書.md", "M  a.nix", "A  new.txt", "?? 画像/x.png", " D gone.lua", "UU c.txt", ""].join("\0");
  assert.deepEqual(parseStatus(z), {
    "docs/設計 書.md": "modified",
    "a.nix": "staged",
    "new.txt": "added",
    "画像/x.png": "untracked",
    "gone.lua": "deleted",
    "c.txt": "conflict",
  });
});

test("parseStatus: 衝突、索引と作業ツリーの両方、空", () => {
  const z = ["AA a", "DD b", "AU c", "UD d", "MM e", "AM f", "D  g", "R  h", ""].join("\0");
  assert.deepEqual(parseStatus(z), {
    a: "conflict",
    b: "conflict",
    c: "conflict",
    d: "conflict",
    e: "modified",
    f: "modified",
    g: "staged",
    h: "staged",
  });
  assert.deepEqual(parseStatus(""), {});
});

test("ORDER と STRENGTH", () => {
  assert.deepEqual(ORDER, ["staged", "added", "modified", "deleted", "untracked", "conflict"]);
  assert.deepEqual(STRENGTH, ["untracked", "modified", "staged", "added", "deleted", "conflict"]);
});

test("GIT_STYLE", () => {
  assert.deepEqual(GIT_STYLE.staged, { glyph: GLYPH.diffModified, color: PALETTE.blue });
  assert.deepEqual(GIT_STYLE.added, { glyph: GLYPH.diffAdded, color: PALETTE.green });
  assert.deepEqual(GIT_STYLE.modified, { glyph: GLYPH.diffModified, color: PALETTE.yellow });
  assert.deepEqual(GIT_STYLE.deleted, { glyph: GLYPH.diffRemoved, color: PALETTE.red });
  assert.deepEqual(GIT_STYLE.untracked, { glyph: "?", color: PALETTE.overlay2 });
  assert.deepEqual(GIT_STYLE.conflict, { glyph: GLYPH.diffModified, color: PALETTE.peach });
  assert.deepEqual(GIT_STYLE.ignored, { glyph: GLYPH.diffIgnored, color: PALETTE.overlay0 });
});

test("folderState と counts", () => {
  const s = { "config/a.md": "modified", "config/marp/b.css": "staged", "config/c": "untracked", "x.nix": "deleted" };
  assert.equal(folderState(s, "config"), "untracked");
  assert.equal(folderState(s, "config/marp"), "staged");
  assert.equal(folderState(s, "modules"), null);
  assert.deepEqual(counts(s), [
    { state: "staged", n: 1 },
    { state: "modified", n: 1 },
    { state: "deleted", n: 1 },
    { state: "untracked", n: 1 },
  ]);
  assert.deepEqual(counts({}), []);
});

test("folderState: 名前の前方一致でフォルダを取り違えない", () => {
  assert.equal(folderState({ "config2/a": "modified" }, "config"), null);
});

test("isIgnoredPath と entryState: git 変更優先、ignored は配下にも伝播する", () => {
  const states = { "config/a.md": "modified", "x.nix": "deleted" };
  const ignored = new Set(["result", "node_modules"]);
  assert.equal(isIgnoredPath(ignored, "result"), true);
  assert.equal(isIgnoredPath(ignored, "node_modules/pkg/index.js"), true);
  assert.equal(isIgnoredPath(ignored, "result2"), false);
  assert.equal(entryState(states, ignored, { rel: "config", dir: true }), "modified");
  assert.equal(entryState(states, ignored, { rel: "config/a.md", dir: false }), "modified");
  assert.equal(entryState(states, ignored, { rel: "result", dir: true }), "ignored");
  assert.equal(entryState(states, ignored, { rel: "node_modules/pkg/index.js", dir: false }), "ignored");
  assert.equal(entryState(states, ignored, { rel: "y.nix", dir: false }), null);
});

test("fileIcon と entryIcon: 大文字小文字、複合拡張子、選択中フォルダ", () => {
  const table = {
    dirs: [{ name: ".github", text: "G", fg: "#5" }],
    files: [
      { name: "flake.nix", text: "F", fg: "#1" },
      { name: "readme.md", text: "R", fg: "#6" },
    ],
    exts: [
      { name: "nix", text: "N", fg: "#2" },
      { name: "test.js", text: "T", fg: "#7" },
      { name: "js", text: "J", fg: "#8" },
    ],
    conds: [
      { if: "dir", text: "D0", fg: "#4" },
      { if: "!dir", text: "D", fg: "#3" },
    ],
  };
  assert.equal(fileIcon("flake.nix", table).text, "F");
  assert.equal(fileIcon("README.md", table).text, "R");
  assert.equal(fileIcon("home.NIX", table).text, "N");
  assert.equal(fileIcon("logic.test.js", table).text, "T");
  assert.equal(fileIcon("logic.js", table).text, "J");
  assert.equal(fileIcon("README", table).text, "D");
  assert.equal(fileIcon(".gitignore", table).text, "D");
  assert.equal(fileIcon("a.nix", null).text, "\u{f0214}");
  assert.equal(fileIcon("a.nix", null).fg, PALETTE.text);

  assert.deepEqual(entryIcon({ name: ".github", dir: true }, table, false), { text: "G", fg: PALETTE.blue });
  assert.deepEqual(entryIcon({ name: "config", dir: true }, table, false), { text: GLYPH.folder, fg: PALETTE.blue });
  assert.deepEqual(entryIcon({ name: "config", dir: true }, table, true), { text: GLYPH.folderOpen, fg: PALETTE.blue });
});

test("listEntries: フォルダ優先、natural sort、dotfiles のみ隠す (gitignore は残す)、絞り込み", () => {
  const entries = [
    { name: "file10.txt", dir: false },
    { name: "file2.txt", dir: false },
    { name: "result", dir: true },
    { name: ".envrc", dir: false },
    { name: "config", dir: true },
    { name: ".claude", dir: true },
  ];
  const visible = listEntries({ entries, cwd: "", showHidden: false });
  assert.deepEqual(
    visible.map((e) => e.rel),
    ["config", "result", "file2.txt", "file10.txt"],
  );
  const all = listEntries({ entries, cwd: "sub", showHidden: true });
  assert.deepEqual(
    all.map((e) => e.rel),
    ["sub/.claude", "sub/config", "sub/result", "sub/.envrc", "sub/file2.txt", "sub/file10.txt"],
  );
  const filtered = listEntries({ entries, cwd: "", showHidden: true, filter: "file 2" });
  assert.deepEqual(
    filtered.map((e) => e.name),
    ["file2.txt"],
  );
});

test("treeRoot", () => {
  assert.equal(treeRoot({ space: { machine: null, folder: "/r/x/sub" }, repoRoot: "/r/x", home: "/h" }), "/r/x");
  assert.equal(treeRoot({ space: { machine: null, folder: "" }, repoRoot: null, home: "/h" }), "/h");
  assert.equal(treeRoot({ space: { machine: null, folder: "/r/y" }, repoRoot: null, home: "/h" }), "/r/y");
  assert.equal(treeRoot({ space: { machine: "laptop", folder: "/r/x" }, repoRoot: null, home: "/h" }), null);
  assert.equal(treeRoot({ space: null, repoRoot: null, home: "/h" }), null);
});

test("parentDir, dirName, breadcrumbs", () => {
  assert.equal(parentDir(""), "");
  assert.equal(parentDir("config"), "");
  assert.equal(parentDir("config/herdr-app/mods"), "config/herdr-app");
  assert.equal(dirName(""), "");
  assert.equal(dirName("config"), "config");
  assert.equal(dirName("config/herdr-app/mods"), "mods");
  assert.deepEqual(breadcrumbs(""), []);
  assert.deepEqual(breadcrumbs("config/herdr-app/mods"), [
    { label: "config", rel: "config" },
    { label: "herdr-app", rel: "config/herdr-app" },
    { label: "mods", rel: "config/herdr-app/mods" },
  ]);
});

test("resolveCursor: 記憶名優先、なければクランプ、空なら -1", () => {
  const entries = [{ name: "a" }, { name: "b" }, { name: "c" }];
  assert.equal(resolveCursor(entries, "b", 0), 1);
  assert.equal(resolveCursor(entries, "missing", 2), 2);
  assert.equal(resolveCursor(entries, "missing", 9), 2);
  assert.equal(resolveCursor([], "a", 0), -1);
});

test("parseBranchHeader: 通常、diverged、stash、detached、初回コミット前", () => {
  const diverged = [
    "# branch.oid 546c8b80a3f936714b2d902ff8e0563f13c8ca8e",
    "# branch.head feature/test",
    "# branch.upstream origin/feature/test",
    "# branch.ab +2 -3",
    "# stash 1",
    "",
  ].join("\0");
  assert.deepEqual(parseBranchHeader(diverged), {
    head: "feature/test",
    oid: "546c8b8",
    detached: false,
    upstream: "origin/feature/test",
    ahead: 2,
    behind: 3,
    stash: 1,
  });

  const detached = ["# branch.oid a1b2c3d4e5f67890", "# branch.head (detached)", ""].join("\0");
  assert.deepEqual(parseBranchHeader(detached), {
    head: null,
    oid: "a1b2c3d",
    detached: true,
    upstream: null,
    ahead: 0,
    behind: 0,
    stash: 0,
  });

  const initial = ["# branch.oid (initial)", "# branch.head main", ""].join("\0");
  assert.deepEqual(parseBranchHeader(initial), {
    head: "main",
    oid: null,
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    stash: 0,
  });
});

test("detectGitOperation: rebase / am / merge / cherry-pick / revert / bisect", () => {
  assert.equal(detectGitOperation(null), null);
  assert.equal(detectGitOperation({}), null);
  assert.equal(detectGitOperation({ rebaseMerge: { msgnum: "2", end: "5" } }), "REBASE 2/5");
  assert.equal(detectGitOperation({ rebaseMerge: { msgnum: null, end: null } }), "REBASE");
  assert.equal(
    detectGitOperation({ rebaseApply: { next: "1", last: "3", rebasing: true, applying: false } }),
    "REBASE 1/3",
  );
  assert.equal(
    detectGitOperation({ rebaseApply: { next: "2", last: "4", rebasing: false, applying: true } }),
    "AM 2/4",
  );
  assert.equal(detectGitOperation({ mergeHead: true }), "MERGE");
  assert.equal(detectGitOperation({ cherryPickHead: true }), "CHERRY-PICK");
  assert.equal(detectGitOperation({ revertHead: true }), "REVERT");
  assert.equal(detectGitOperation({ bisectLog: true }), "BISECT");
});

test("branchView: リモートと同じ、diverged + stash + 作業途中、リモートなし、detached HEAD、フォールバック", () => {
  assert.equal(branchView(null, null), null);
  assert.deepEqual(branchView(null, "main"), {
    glyph: GLYPH.branch,
    color: PALETTE.teal,
    label: "main",
    detached: false,
    operation: null,
    badges: [],
  });

  // リモートと同じ: 状態バッジなし
  assert.deepEqual(
    branchView({
      head: "main",
      oid: "1234567",
      detached: false,
      upstream: "origin/main",
      ahead: 0,
      behind: 0,
      stash: 0,
      operation: null,
    }),
    {
      glyph: GLYPH.branch,
      color: PALETTE.teal,
      label: "main",
      detached: false,
      operation: null,
      badges: [],
    },
  );

  // 遅れ・進み・退避・作業の途中: 順は behind -> ahead -> stash
  assert.deepEqual(
    branchView({
      head: "feat",
      oid: "1234567",
      detached: false,
      upstream: "origin/feat",
      ahead: 2,
      behind: 3,
      stash: 1,
      operation: "REBASE 2/5",
    }),
    {
      glyph: GLYPH.branch,
      color: PALETTE.teal,
      label: "feat",
      detached: false,
      operation: "REBASE 2/5",
      badges: [
        { kind: "behind", glyph: GLYPH.arrowDown, color: PALETTE.blue, text: "3" },
        { kind: "ahead", glyph: GLYPH.arrowUp, color: PALETTE.green, text: "2" },
        { kind: "stash", glyph: GLYPH.stack, color: PALETTE.mauve, text: "1" },
      ],
    },
  );

  // リモートなし + 退避
  assert.deepEqual(
    branchView({
      head: "local-only",
      oid: "1234567",
      detached: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      stash: 2,
      operation: null,
    }),
    {
      glyph: GLYPH.branch,
      color: PALETTE.teal,
      label: "local-only",
      detached: false,
      operation: null,
      badges: [
        { kind: "noUpstream", glyph: GLYPH.cloudOff, color: PALETTE.overlay0, text: null },
        { kind: "stash", glyph: GLYPH.stack, color: PALETTE.mauve, text: "2" },
      ],
    },
  );

  // detached HEAD: リモートなしは出さず、oct_git_commit + 短縮ハッシュ (peach)
  assert.deepEqual(
    branchView({
      head: null,
      oid: "a1b2c3d",
      detached: true,
      upstream: null,
      ahead: 0,
      behind: 0,
      stash: 1,
      operation: "BISECT",
    }),
    {
      glyph: GLYPH.commit,
      color: PALETTE.teal,
      label: "a1b2c3d",
      detached: true,
      operation: "BISECT",
      badges: [{ kind: "stash", glyph: GLYPH.stack, color: PALETTE.mauve, text: "1" }],
    },
  );
});

test("findWtrPane: 今のタブの wtr を先に、なければ別のタブ。mod と別のコンピューターは除く", () => {
  const pane = (pane, tab, name, terminal = "t1") => ({ pane, tab, terminal, program: { name } });
  const other = pane("p1", "tab2", "wtr");
  const here = pane("p2", "tab1", "wtr");
  const shell = pane("p3", "tab1", "zsh");
  const remote = pane("m/p4", "tab1", "wtr");
  const mod = { pane: "p5", tab: "tab1", terminal: null, mod: "wtr" };
  assert.equal(findWtrPane([other, shell, here], "tab1"), here);
  assert.equal(findWtrPane([other, shell, remote, mod], "tab1"), other);
  assert.equal(findWtrPane([shell, remote, mod], "tab1"), null);
});

test("findBrowserPane: terminal-browser の枠を、今のタブのものから探す", () => {
  const pane = (pane, tab, name) => ({ pane, tab, terminal: "t1", program: { name } });
  const other = pane("p1", "tab2", "terminal-browser");
  const here = pane("p2", "tab1", "terminal-browser");
  assert.equal(findBrowserPane([other, here, pane("p3", "tab1", "wtr")], "tab1"), here);
  assert.equal(findBrowserPane([other], "tab1"), other);
  assert.equal(findBrowserPane([pane("p3", "tab1", "wtr")], "tab1"), null);
});

test("wtrOpenPhase: 出した依頼の started、ended、browsed だけを返す", () => {
  const st = (id, phase) => ({ open: { id, phase } });
  assert.equal(wtrOpenPhase(st(5, "started"), 5), "started");
  assert.equal(wtrOpenPhase(st(5, "ended"), 5), "ended");
  assert.equal(wtrOpenPhase(st(5, "browsed"), 5), "browsed");
  assert.equal(wtrOpenPhase(st(5, "external"), 5), null);
  assert.equal(wtrOpenPhase(st(5, "failed"), 5), null);
  assert.equal(wtrOpenPhase(st(4, "started"), 5), null);
  assert.equal(wtrOpenPhase(st(null, "started"), null), null);
  assert.equal(wtrOpenPhase(undefined, 5), null);
});

test("footerLayout: 0 / 1 / 2 行の合計高さが METRICS.row の倍数に揃う", () => {
  assert.deepEqual(footerLayout(0), { height: 0, rowHeight: 0, padTop: 0, padBottom: 0, borderTop: 0 });
  assert.deepEqual(footerLayout(1), { height: 24, rowHeight: 23, padTop: 0, padBottom: 0, borderTop: 1 });
  assert.deepEqual(footerLayout(2), { height: 48, rowHeight: 20, padTop: 3, padBottom: 4, borderTop: 1 });
  for (const rows of [0, 1, 2]) {
    const f = footerLayout(rows);
    assert.equal(f.height % METRICS.row, 0);
    assert.equal(f.borderTop + f.padTop + f.padBottom + f.rowHeight * rows, f.height);
  }
});
