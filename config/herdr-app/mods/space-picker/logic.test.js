import { test } from "node:test";
import assert from "node:assert/strict";
import {
  trimSlash,
  tildify,
  expandTilde,
  parseInput,
  fuzzyScore,
  rankCandidates,
  browseRows,
  machineRows,
  nextSelection,
  addHistory,
  pruneHistory,
  findSpace,
  newSpaceFolder,
} from "./logic.js";

test("trimSlash, tildify, expandTilde", () => {
  assert.equal(trimSlash("/"), "/");
  assert.equal(trimSlash("/Users/x/dotfiles/"), "/Users/x/dotfiles");
  assert.equal(trimSlash("/Users/x/dotfiles///"), "/Users/x/dotfiles");
  assert.equal(tildify("/Users/x/dotfiles", "/Users/x"), "~/dotfiles");
  assert.equal(tildify("/Users/x", "/Users/x"), "~");
  assert.equal(tildify("/Users/y/dotfiles", "/Users/x"), "/Users/y/dotfiles");
  assert.equal(expandTilde("~/dotfiles", "/Users/x"), "/Users/x/dotfiles");
  assert.equal(expandTilde("~", "/Users/x"), "/Users/x");
  assert.equal(expandTilde("/tmp/a", "/Users/x"), "/tmp/a");
});

test("parseInput", () => {
  assert.deepEqual(parseInput("blen hira", ["srv"]), {
    machine: null,
    rest: "blen hira",
    mode: "search",
    dir: null,
    partial: "blen hira",
  });
  assert.deepEqual(parseInput("~/Documents/bl", []), {
    machine: null,
    rest: "~/Documents/bl",
    mode: "browse",
    dir: "~/Documents/",
    partial: "bl",
  });
  assert.deepEqual(parseInput("~/Documents/", []), {
    machine: null,
    rest: "~/Documents/",
    mode: "browse",
    dir: "~/Documents/",
    partial: "",
  });
  assert.deepEqual(parseInput("srv:~/w", ["srv"]), {
    machine: "srv",
    rest: "~/w",
    mode: "browse",
    dir: "~/",
    partial: "w",
  });
  assert.equal(parseInput("nope:x", ["srv"]).machine, null);
  assert.equal(parseInput("/a:b/c", ["/a"]).machine, null);
});

test("fuzzyScore は fzf と同じく言葉ごとに順に含まれるかを見る", () => {
  assert.notEqual(fuzzyScore("blen hira", "/Users/x/Documents/blender/hiragana"), null);
  assert.equal(fuzzyScore("hira blenx", "/Users/x/Documents/blender/hiragana"), null);
  assert.notEqual(fuzzyScore("BLD", "/x/blender"), null);
  assert.equal(fuzzyScore("", "/x"), 0);
  // 続けて合うほうが、離れて合うより高い
  assert.ok(fuzzyScore("dot", "/x/dotfiles") > fuzzyScore("dot", "/x/d-o-t"));
});

test("rankCandidates", () => {
  const history = [
    { path: "/h/a", at: 1 },
    { path: "/h/b", at: 2 },
  ];
  // 打っていないとき: 履歴の新しい順
  assert.deepEqual(rankCandidates({ history, query: "" }), ["/h/b", "/h/a"]);
  // 打ったとき: 合わないものは外す
  assert.deepEqual(rankCandidates({ history, query: "b" }), ["/h/b"]);
  // 点が同じなら最近使ったもの
  assert.deepEqual(
    rankCandidates({
      history: [
        { path: "/h/aa", at: 1 },
        { path: "/h/ab", at: 5 },
      ],
      query: "a",
    }).slice(0, 2),
    ["/h/ab", "/h/aa"],
  );
});

test("browseRows は隠しフォルダを . を打ったときだけ出す", () => {
  const names = ["blender", ".config", "books"];
  assert.deepEqual(browseRows(names, "~/", ""), ["~/blender/", "~/books/"]);
  assert.deepEqual(browseRows(names, "~/", "bl"), ["~/blender/"]);
  assert.deepEqual(browseRows(names, "~/", ".con"), ["~/.config/"]);
});

test("machineRows", () => {
  assert.deepEqual(machineRows(["srv", "lab"], "sr"), ["srv:"]);
  assert.deepEqual(machineRows(["srv"], "srv:~/"), []);
});

test("nextSelection: 未選択から down で 0、up で最後", () => {
  assert.equal(nextSelection(null, "down", 3), 0);
  assert.equal(nextSelection(null, "up", 3), 2);
  assert.equal(nextSelection(2, "down", 3), 0);
  assert.equal(nextSelection(0, "up", 3), 2);
  assert.equal(nextSelection(null, "down", 0), null);
});

test("addHistory と pruneHistory", () => {
  let list = addHistory([], "/h/a/", 1);
  list = addHistory(list, "/h/b", 2);
  list = addHistory(list, "/h/a", 3);
  assert.deepEqual(list, [
    { path: "/h/a", at: 3 },
    { path: "/h/b", at: 2 },
  ]);
  const many = Array.from({ length: 105 }, (_, i) => ({ path: `/p${i}`, at: i }));
  assert.equal(addHistory(many, "/new", 999).length, 100);
  assert.equal(addHistory(many, "/new", 999)[0].path, "/new");
  assert.deepEqual(
    pruneHistory(list, (p) => p === "/h/b"),
    [{ path: "/h/b", at: 2 }],
  );
});

test("findSpace は末尾の / と ~ をそろえ、コンピューターも比べる", () => {
  const spaces = [
    { id: "h", folder: "", machine: null },
    { id: "s1", folder: "/Users/x/dotfiles", machine: null },
    { id: "s2", folder: "/Users/x/dotfiles", machine: "srv" },
  ];
  assert.equal(findSpace(spaces, "~/", null, "/Users/x"), "h");
  assert.equal(findSpace(spaces, "/Users/x", null, "/Users/x"), "h");
  assert.equal(findSpace(spaces, "~/", "srv", "/Users/x"), null);
  assert.equal(findSpace(spaces, "~/dotfiles/", null, "/Users/x"), "s1");
  assert.equal(findSpace(spaces, "/Users/x/dotfiles", "srv", "/Users/x"), "s2");
  assert.equal(findSpace(spaces, "/Users/x/other", null, "/Users/x"), null);
});

test("newSpaceFolder: ホームは空で渡し、それ以外はそのまま (Issue #204)", () => {
  assert.equal(newSpaceFolder("/home/u", "/home/u"), "");
  assert.equal(newSpaceFolder("/home/u", "/home/u/"), "");
  assert.equal(newSpaceFolder("/home/u/dotfiles", "/home/u"), "/home/u/dotfiles");
  assert.equal(newSpaceFolder("/home/u", ""), "/home/u");
});
