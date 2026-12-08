// 元: herdr-app 0.1.20 sheet-side/main.js
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, nextCommand, props, run, spaces } from "herdr";
import { AgentList } from "./agents.js";
import { fitHeight } from "./agents-logic.js";
import { routeCommand } from "./command-logic.js";
import { SidebarMenu, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { TabList } from "./tabs.js";
import { wbTheme } from "./theme.js";

const AGENTS_HEADING_HEIGHT = 36; // heading h(30) + mt(6)
const AGENTS_ROW_HEIGHT = 30;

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
      this.agentScroll = ScrollHandle.new();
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

  close() {
    this.agents?.close();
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

  agentsTitle(t) {
    const list = agents();
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  spaceList(t) {
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .child(this.heading(t, "Spaces").mt(1).mx(8)
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .children(spaceRows));
  }

  agentList(t) {
    const agentRows = this.agents.rows(t);
    const px = fitHeight(AGENTS_HEADING_HEIGHT + this.agents.contentHeight, {
      row: 1,
      min: AGENTS_HEADING_HEIGHT,
      max: AGENTS_HEADING_HEIGHT + 20 * AGENTS_ROW_HEIGHT,
    });
    if (!checking() && px !== this.lastAgentsHeight) {
      this.lastAgentsHeight = px;
      run("layout.resize", { id: "agents", px });
    }
    if (this.agents.activeAt < 0) {
      this.revealedAgentAt = -1;
    } else if (this.agents.activeAt !== this.revealedAgentAt) {
      this.revealedAgentAt = this.agents.activeAt;
      this.agentScroll.scroll_to_item(this.agents.activeAt);
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.agentScroll)
        .on_size_change((_size, cx) => {
          if (this.agents.activeAt < 0) return;
          this.agentScroll.scroll_to_item(this.agents.activeAt);
          cx.notify();
        })
        .children(agentRows));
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
