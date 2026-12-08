// workbench-side の命令 ("<part>-<action>") を、担当する枠と動作に分ける。
const PARTS = new Set(["spaces", "tabs", "agents"]);

export function routeCommand(command) {
  if (typeof command !== "string") return null;
  const dash = command.indexOf("-");
  if (dash <= 0) return null;
  const part = command.slice(0, dash);
  const action = command.slice(dash + 1);
  if (!PARTS.has(part) || !action) return null;
  return { part, action };
}
