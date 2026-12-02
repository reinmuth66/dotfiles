// 状態の表示の詳しい作業内容。data/activity/<id>.json の actions (新しい順) の先頭から、
// 2 行目の文を作る

const pathOf = (a) => (typeof a.path === "string" ? a.path : "");
const commandOf = (a) => (typeof a.command === "string" ? a.command : "");

const baseName = (path) => path.split("/").filter(Boolean).pop() ?? "";
const COMMAND_MAX = 40;

// 2 行目の文。出すものがなければ null
export function describe(action) {
  if (!action) return null;
  const path = pathOf(action);
  switch (action.kind) {
    case "edit":
    case "write":
      return path ? `${baseName(path)} を編集` : null;
    case "read":
      return path ? `${baseName(path)} を読む` : null;
    case "bash": {
      // 改行を含むコマンドで行の高さが変わらないよう、空白をまとめて 1 行にする
      const command = commandOf(action).replace(/\s+/g, " ").trim();
      return command ? `${[...command].slice(0, COMMAND_MAX).join("")} を実行` : null;
    }
    case "web":
      return "Web を検索";
    case "search":
      return "ファイルを検索";
    default:
      return null;
  }
}
