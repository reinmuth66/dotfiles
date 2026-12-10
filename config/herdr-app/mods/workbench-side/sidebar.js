// 元: herdr-app 0.1.20 sheet-side/sidebar.js
import { layout, run } from "herdr";

export const SIDEBAR = { id: "sidebar" };
export const DEFAULT_SIDEBAR_WIDTH = 210;
export const hideSidebar = () => run("layout.hide", SIDEBAR);
export const showSidebar = () => run("layout.show", SIDEBAR);

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function toggleSidebar() {
  const sidebar = findNode(layout(), SIDEBAR.id);
  if (!sidebar) return;
  if (sidebar.hidden) showSidebar();
  else hideSidebar();
}
