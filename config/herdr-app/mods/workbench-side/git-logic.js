// 帯の一番下の git の枠 (git.js) の判断。herdr に依存しない (node --test で確かめる)。

// `git status --porcelain=v2 --branch` の出力を数にする。
// staged は索引の変更、modified は作業ツリーの変更 (1 つのファイルが両方に数えられることがある)
export function parseStatus(text) {
  const s = { staged: 0, modified: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0 };
  for (const line of String(text ?? "").split("\n")) {
    const ab = /^# branch\.ab \+(\d+) -(\d+)/.exec(line);
    if (ab) {
      s.ahead = Number(ab[1]);
      s.behind = Number(ab[2]);
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const xy = line.slice(2, 4);
      if (xy[0] !== ".") s.staged++;
      if (xy[1] !== ".") s.modified++;
    } else if (line.startsWith("u ")) {
      s.conflicts++;
    } else if (line.startsWith("? ")) {
      s.untracked++;
    }
  }
  return s;
}

// 表示する印。0 のものは出さない。何も無ければ空の配列。
// 印はプロンプト (modules/starship.nix の git_status) と同じ。conflict は starship の既定の "=" で、
// ahead/behind は spaces の行 (spaces.js の branchLine) と同じ矢印
export const MARKS = {
  conflicts: "=",
  staged: "\u{f11ec}", // 󱇬
  modified: "\u{f03eb}", // 󰏫
  untracked: "\u{f0209}", // 󰈉
  ahead: "↑",
  behind: "↓",
  clean: "\u{f012c}", // 󰄬 (md-check) 変更が無い
  noRepo: "\u{f14cc}", // 󱓌 (md-source_branch_remove) repo の外
};
const ICONS = new Set(["staged", "modified", "untracked"]);

export function statusCells(s) {
  if (!s) return [];
  return [
    ["conflicts", s.conflicts],
    ["staged", s.staged],
    ["modified", s.modified],
    ["untracked", s.untracked],
    ["ahead", s.ahead],
    ["behind", s.behind],
  ]
    .filter(([, n]) => n > 0)
    // Nerd Font のアイコンは starship と同じく数との間を空ける
    .map(([kind, n]) => ({ kind, text: ICONS.has(kind) ? `${MARKS[kind]} ${n}` : `${MARKS[kind]}${n}` }));
}
