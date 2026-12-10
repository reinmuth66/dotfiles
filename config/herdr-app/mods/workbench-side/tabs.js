// 元: herdr-app 0.1.20 sheet-tabs/main.js
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, home, openOverlay, panes, run, spaces } from "herdr";
import {
  GLYPH,
  GLYPH_INK,
  METRICS,
  agentIconSpec,
  cells,
  glyphSizeOf,
  isRemoteAddress,
  isRemoteSpace,
  paneLabel,
} from "./ui.js";
import { repoRootNow } from "./data.js";
import { stepTab, tabRows } from "./tabs-logic.js";

// 記号の色は herdr 同梱の sheet-tabs を元にした。記号も、Claude Code と agy のロゴ (herdr 同梱のものを形だけ使う) も、
// 名前と同じ色 1 色で塗る。選んでいないタブの記号は薄くする。
// ロゴの大きさは、ほかの記号の見た目の幅 (defaultGlyphInk) に揃える。
const LOGOS = new Set(["icons/claude.svg", "icons/antigravity.svg"]);
const OFF_OPACITY = 0.6;

function logoIcon(program, color) {
  const spec = agentIconSpec(program);
  if (!spec || !LOGOS.has(spec.src)) return null;
  const size = METRICS.defaultGlyphInk;
  return svg(spec.src).flex_none().text_color(color).w(size).h(size);
}

function glyph(text, color, size = METRICS.glyphSize) {
  const w = GLYPH_INK[text];
  return div()
    .flex_none()
    .when(w != null, (el) => el.w(w))
    .text_size(size)
    .text_color(color)
    .child(text);
}

export class TabList {
  constructor() {
    this.scroll = ScrollHandle.new();
    this.activePane = new Map(); // タブ -> 最後に focus された端末の pane
    this.roots = new Map(); // cwd -> git のルート (repoRootNow が使う)
    this.jobs = [];
    this.tasks = {
      spawn: (job) => {
        if (checking()) return;
        this.jobs.push(job);
        run("workbench-side.tabs-wake");
      },
      drain: (cx) => {
        while (this.jobs.length > 0) cx.spawn(this.jobs.shift());
      },
    };
    this.selected = null;
    this.selectedIndex = -1;
  }

  handle(action, cx) {
    if (action === "wake") {
      this.tasks.drain(cx);
      return;
    }
    const space = spaces().find((s) => s.active) ?? null;
    if (action === "next" || action === "prev") {
      const rows = tabRows(space, panes(), this.activePane);
      const id = stepTab(rows, action === "next" ? 1 : -1);
      if (id != null) run("tab.select", { id });
      return;
    }
    if (action === "move-down" || action === "move-up") {
      const activeTab = space?.tabs?.find((tab) => tab.active);
      if (activeTab) run("tab.move", { id: activeTab.id, by: action === "move-down" ? 1 : -1 });
    }
  }

  paneText(pane, space) {
    if (!pane) return { icon: GLYPH.shell, text: "" };
    const program = pane.program;
    const processName = program ? (program.key === "program" ? program.name : program.key) : "";
    const remote = isRemoteSpace(space) || isRemoteAddress(pane.pane);
    return paneLabel({
      processName,
      shell: Boolean(program?.shell),
      cwd: pane.cwd,
      repoRoot: remote ? null : repoRootNow(this.roots, pane.cwd, this.tasks),
      home: home(),
    });
  }

  tabLabel(row, space, allPanes) {
    const pane = allPanes.find((p) => p.pane === row.paneId && p.terminal);
    const label = this.paneText(pane, space);
    return { ...label, program: pane?.program ?? null, ...(row.label ? { text: row.label } : {}) };
  }

  tabRow(row, space, allPanes, t) {
    const on = row.active;
    const label = this.tabLabel(row, space, allPanes);
    const ink = on ? t.foreground : t.muted;
    return h_flex()
      .id(`tab-${row.tabId}`)
      .h(METRICS.row)
      .px(METRICS.padLeft)
      .flex_none()
      .items_center()
      .cursor_pointer()
      .when(on, (el) => el.bg(t.hover))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        if (e.click_count === 2) run("tab.rename", { id: row.tabId });
      })
      .on_click(() => run("tab.select", { id: row.tabId }))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({
          mod: "menu",
          kind: "popup",
          width: 200,
          props: { tab: "tab", target: { id: row.tabId, space: space.id } },
        });
      })
      .child(
        h_flex()
          .w(cells(METRICS.slotCells))
          .h_full()
          .flex_none()
          .items_center()
          .justify_center()
          .when(!on, (el) => el.opacity(OFF_OPACITY))
          .child(logoIcon(label.program, ink) ?? glyph(label.icon, ink, glyphSizeOf(label.icon))),
      )
      .child(div().flex_none().w(cells(METRICS.gapCells)))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(ink)
          .child(label.text),
      );
  }

  render(t, _cx) {
    const space = spaces().find((s) => s.active) ?? null;
    const allPanes = panes();
    for (const p of allPanes) if (p.focused && p.terminal) this.activePane.set(p.tab, p.pane);
    const rows = tabRows(space, allPanes, this.activePane);
    const active = rows.findIndex((r) => r.active);
    const selected = rows[active]?.tabId ?? null;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    return v_flex()
      .id("sheet-tabs")
      .size_full()
      .min_h(0)
      .text_size(METRICS.fontSize)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .on_size_change((_size, cx) => {
        if (active >= 0) {
          this.scroll.scroll_to_item(active);
          cx.notify();
        }
      })
      .children(rows.map((r) => this.tabRow(r, space, allPanes, t)));
  }
}
