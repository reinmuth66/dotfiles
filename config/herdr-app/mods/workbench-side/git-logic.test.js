import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatus, statusCells } from "./git-logic.js";

const OUT = [
  "# branch.oid 8fd425e",
  "# branch.head refactor/workbench-side",
  "# branch.upstream origin/refactor/workbench-side",
  "# branch.ab +1 -2",
  "1 M. N... 100644 100644 100644 a b staged.js",
  "1 .M N... 100644 100644 100644 a b modified.js",
  "1 MM N... 100644 100644 100644 a b both.js",
  "2 R. N... 100644 100644 100644 a b R100 new.js\told.js",
  "u UU N... 100644 100644 100644 100644 a b c conflict.js",
  "? new-file.js",
  "? other.js",
  "! ignored.log",
].join("\n");

test("porcelain v2 の出力を数にする", () => {
  assert.deepEqual(parseStatus(OUT), {
    staged: 3,
    modified: 2,
    untracked: 2,
    conflicts: 1,
    ahead: 1,
    behind: 2,
  });
});

test("upstream の無いブランチは ahead/behind が 0", () => {
  const s = parseStatus("# branch.oid abc\n# branch.head main\n? a.txt\n");
  assert.equal(s.ahead, 0);
  assert.equal(s.behind, 0);
  assert.equal(s.untracked, 1);
});

test("印は conflict、staged、modified、untracked、ahead、behind の順で、0 は出さない", () => {
  assert.deepEqual(
    statusCells(parseStatus(OUT)).map((c) => c.text),
    ["=1", "\u{f11ec} 3", "\u{f03eb} 2", "\u{f0209} 2", "↑1", "↓2"],
  );
  assert.deepEqual(
    statusCells({ staged: 0, modified: 4, untracked: 0, conflicts: 0, ahead: 0, behind: 1 }).map((c) => c.text),
    ["\u{f03eb} 4", "↓1"],
  );
});
test("変更が無ければ印は無い", () => {
  assert.deepEqual(statusCells(parseStatus("# branch.ab +0 -0\n")), []);
  assert.deepEqual(statusCells(null), []);
});
