// spaces mod の一覧の組み立て。herdr に依存しない (node --test で確かめる)。
import { isRemoteSpace, spaceLabel } from "./ui.js";

// worktree の space (common が <top>/.git でない) を、元の space の直後に depth 1 で置く。
// 別のコンピューターの space は入れ子にしない (main.js は git を呼ばない)
export function nestSpaces(spaces, repos) {
  const repoOf = (space) => (isRemoteSpace(space) ? null : (repos[space.id] ?? null));
  const isMain = (repo) => repo.common === `${repo.top}/.git`;
  const mainByGit = new Map();
  for (const space of spaces) {
    const repo = repoOf(space);
    if (repo && isMain(repo) && !mainByGit.has(`${repo.top}/.git`)) mainByGit.set(`${repo.top}/.git`, space.id);
  }
  const children = new Map();
  const nested = new Set();
  for (const space of spaces) {
    const repo = repoOf(space);
    if (!repo || isMain(repo)) continue;
    const parent = mainByGit.get(repo.common);
    if (parent === undefined) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(space);
    nested.add(space.id);
  }
  const out = [];
  for (const space of spaces) {
    if (nested.has(space.id)) continue;
    out.push({ space, depth: 0 });
    for (const child of children.get(space.id) ?? []) out.push({ space: child, depth: 1 });
  }
  return out;
}

// space → タブ。space もタブも畳まない。
// タブは 1 行で、そのタブで最後に focus された pane (activePanes: タブ → pane、無ければ並びの最初) を代表にする。
// panes は端末の pane ({ pane, tab }) を並び順で
export function buildRows({ nested, panes = [], activePanes = new Map(), home = "" }) {
  const rows = [];
  for (const { space, depth } of nested) {
    rows.push({ key: `space:${space.id}`, kind: "space", depth, label: spaceLabel(space, home), spaceId: space.id });
    const td = depth + 1;
    for (const tab of space.tabs) {
      const tabPanes = panes.filter((p) => p.tab === tab.id);
      const active = activePanes.get(tab.id);
      const rep = tabPanes.find((p) => active != null && p.pane === active) ?? tabPanes[0];
      rows.push({
        key: `tab:${tab.id}`,
        kind: "tab",
        depth: td,
        label: tab.named ? tab.name : null,
        // 代表の端末の pane (名前と記号に使う)
        paneId: rep?.pane ?? null,
        tabId: tab.id,
        spaceId: space.id,
      });
    }
  }
  return rows;
}

// focus している pane のタブの行と、それを含む space の行 (濃く出す)。
// focus は herdr の focused() ({ space, tab, pane, terminal } か null)
export function isFocusRow(row, focus) {
  if (!focus) return false;
  if (row.kind === "space") return row.spaceId === focus.space;
  if (row.kind === "tab") return row.tabId === focus.tab;
  return false;
}

function stepInList(list, idx, dir) {
  if (list.length === 0) return null;
  if (idx === -1) return dir === 1 ? list[0] : list.at(-1);
  return list[(idx + dir + list.length) % list.length];
}

// focus の space の中で次 / 前の tab の id (端で回る)。無ければ先頭 / 末尾
export function stepTab(nested, focus, dir) {
  const space = focus ? nested.find((n) => n.space.id === focus.space)?.space : null;
  if (space && space.tabs.length > 0) {
    const ids = space.tabs.map((t) => t.id);
    return stepInList(ids, ids.indexOf(focus.tab), dir);
  }
  const allTabs = nested.flatMap((n) => n.space.tabs.map((t) => t.id));
  return stepInList(allTabs, -1, dir);
}

// 次 / 前の space の id (端で回る)。focus が無ければ先頭 / 末尾
export function stepSpace(nested, focus, dir) {
  const ids = nested.map((n) => n.space.id);
  return stepInList(ids, focus ? ids.indexOf(focus.space) : -1, dir);
}

// tab.move / space.move の命令を組み立てる。別のコンピューターの space は越えない
export function moveTarget(nested, focus, dir, level) {
  if (!focus) return null;
  if (level === "tab") {
    if (!focus.tab) return null;
    return { command: "tab.move", args: { id: focus.tab, by: dir } };
  }
  if (level !== "space") return null;
  const ordered = nested
    .map((n, i) => ({ space: n.space, index: n.space.index ?? i + 1 }))
    .sort((a, b) => a.index - b.index);
  const curIdx = ordered.findIndex((o) => o.space.id === focus.space);
  if (curIdx === -1) return null;
  const { space, index: cur } = ordered[curIdx];
  if (isRemoteSpace(space)) return null;
  const target = ordered[(curIdx + dir + ordered.length) % ordered.length]?.space;
  if (!target || isRemoteSpace(target)) return null;
  const sameMachine = ordered.filter((o) => (o.space.machine ?? null) === (space.machine ?? null));
  const last = Math.max(...sameMachine.map((o) => o.index));
  let index = cur + dir;
  if (index < 1) index = last;
  else if (index > last) index = 1;
  return { command: "space.move", args: { id: space.id, index } };
}

// ハイライトする行の鍵。focus のタブの行、無ければ null
export function highlightKey(rows, focus) {
  if (!focus) return null;
  const tab = rows.find((r) => r.kind === "tab" && isFocusRow(r, focus));
  return tab ? tab.key : null;
}
