// 元: herdr-app 0.1.20 sheet-side/main.js
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, nextCommand, openOverlay, props, run, spaces } from "herdr";
import { AgentList, groupedBySpace } from "./agents.js";
import { routeCommand } from "./command-logic.js";
import { SidebarMenu, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { TabList } from "./tabs.js";
import { wbTheme } from "./theme.js";

export default class WorkbenchSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    const persist = !checking();
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist);
      this.scroll = ScrollHandle.new();
    } else if (this.part === "tabs") {
      this.tabs = new TabList();
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
    }
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const routed = routeCommand(c);
        if (!routed || routed.part !== this.part) continue;
        this.handleCommand(routed.action, cx);
        cx.notify();
      }
    });
  }

  handleCommand(action, cx) {
    if (this.part === "spaces") this.spaces?.handle(action, cx);
    else if (this.part === "tabs") this.tabs?.handle(action, cx);
    else if (this.part === "agents") this.agents?.handle(action, cx);
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // "Needs you" group says how many need you, so the heading does.
  agentsTitle(t) {
    const list = agents();
    const needs = groupedBySpace() ? list.filter(a => a.status === "blocked").length : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t) {
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, false, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .child(this.heading(t, "Spaces").mt(1).mx(8)
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  agentList(t) {
    const grouped = groupedBySpace();
    const sort = this.button(t, "sheet-agent-sort", grouped ? "layers" : "clock",
      `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`,
      () => openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }));
    return v_flex().size_full().min_h(0).text_size(13)
      .child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(sort))
      .when(agents().length === 0, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(8)
        .overflow_y_scrollbar().mode("hover").children(this.agents.rows(t, false)));
  }

  render(cx) {
    const t = wbTheme();
    if (this.menu) return this.menu.render(t);
    switch (this.part) {
      case "tabs": return this.tabs ? this.tabs.render(t, cx) : div().size_full();
      case "agents": return this.agents ? this.agentList(t) : div().size_full();
      default: return this.spaces ? this.spaceList(t) : div().size_full();
    }
  }
}
