// タブの枠 (tabs.js) のうち、workbench で足した判断。herdr に依存しない (node --test で確かめる)。

export function tabRows(space, panes = [], activePanes = new Map()) {
  const tabs = space?.tabs ?? [];
  return tabs.map((tab) => {
    const tabPanes = panes.filter((p) => p.terminal && p.tab === tab.id);
    const active = activePanes?.get(tab.id);
    const rep = tabPanes.find((p) => active != null && p.pane === active) ?? tabPanes[0];
    return {
      tabId: tab.id,
      label: tab.named === false ? null : (tab.name ?? null),
      paneId: rep?.pane ?? null,
      active: Boolean(tab.active),
      status: tab.status ?? null,
    };
  });
}

export function stepTab(rows, dir) {
  if (!rows || rows.length === 0) return null;
  const idx = rows.findIndex((r) => r.active);
  if (idx === -1) return dir === 1 ? rows[0].tabId : rows.at(-1).tabId;
  return rows[(idx + dir + rows.length) % rows.length].tabId;
}
