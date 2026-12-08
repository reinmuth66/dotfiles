import { test } from "node:test";
import assert from "node:assert/strict";
import { routeCommand } from "./command-logic.js";

test("routeCommand: 先頭の枠の名前で振り分ける", () => {
  assert.deepEqual(routeCommand("spaces-next"), { part: "spaces", action: "next" });
  assert.deepEqual(routeCommand("tabs-move-down"), { part: "tabs", action: "move-down" });
  assert.deepEqual(routeCommand("agents-jump-blocked"), { part: "agents", action: "jump-blocked" });
  assert.equal(routeCommand("focus"), null);
  assert.equal(routeCommand("spaces"), null);
  assert.equal(routeCommand("spaces-"), null);
  assert.equal(routeCommand("other-next"), null);
  assert.equal(routeCommand(""), null);
  assert.equal(routeCommand(null), null);
});
