import { test } from "node:test";
import assert from "node:assert/strict";
import { describe } from "./domains.js";

const a = (kind, path = null, command = null) => ({ kind, path, command, tool: "x", at: 0 });
test("describe", () => {
  assert.equal(describe(a("edit", "/r/README.md")), "README.md を編集");
  assert.equal(describe(a("bash", null, "nix flake check")), "nix flake check を実行");
  assert.equal(describe(a("web")), "Web を検索");
  assert.equal(describe(null), null);
});
test("describe: そのほかの種類", () => {
  assert.equal(describe(a("write", "/r/a/b.nix")), "b.nix を編集");
  assert.equal(describe(a("read", "/r/x/日本 語.md")), "日本 語.md を読む");
  assert.equal(describe(a("search")), "ファイルを検索");
  assert.equal(describe(a("other")), null);
  assert.equal(describe(a("bash", null, "x".repeat(50))), `${"x".repeat(40)} を実行`);
  assert.equal(describe(a("edit")), null);
  assert.equal(describe(a("bash")), null);
});
test("describe: 複数行のコマンドは 1 行にしてから切り詰める", () => {
  assert.equal(describe(a("bash", null, "cd /r &&\n  nix   flake\tcheck\n")), "cd /r && nix flake check を実行");
  assert.equal(describe(a("bash", null, `${"y".repeat(30)}\n\n${"z".repeat(30)}`)), `${"y".repeat(30)} ${"z".repeat(9)} を実行`);
});
