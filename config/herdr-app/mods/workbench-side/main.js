// 元: herdr-app 0.1.20 sheet-side/main.js
import { View, div } from "gpui-kit";
import { v_flex, ScrollHandle } from "gpui-base";
import { checking, nextCommand, props, run, spaces } from "herdr";
import { AgentList } from "./agents.js";
import { fitHeight } from "./agents-logic.js";
import { GitStatus } from "./git.js";
import { routeCommand } from "./command-logic.js";
import { SidebarMenu } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { TabList } from "./tabs.js";
import { wbTheme } from "./theme.js";
import { METRICS } from "./ui.js";

const AGENTS_ROW_HEIGHT = 24;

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
    } else if (this.part === "git") {
      this.git = new GitStatus(cx);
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
    this.git?.close();
  }

  handleCommand(action, cx) {
    if (this.part === "spaces") this.spaces?.handle(action, cx);
    else if (this.part === "tabs") this.tabs?.handle(action, cx);
    else if (this.part === "agents") this.agents?.handle(action, cx);
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  spaceList(t) {
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, allSpaces);
    // 枠の高さを表に出ている行の下端に合わせる。spaces が増減した分は、weight の tabs が吸収する
    const px = fitHeight(this.spaces.contentHeight, {
      row: 1,
      min: METRICS.row,
      max: 20 * METRICS.row,
    });
    if (!checking() && px !== this.lastSpacesHeight) {
      this.lastSpacesHeight = px;
      run("layout.resize", { id: "spaces", px });
    }
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(METRICS.fontSize)
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0)
        .overflow_y_scroll().track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .children(spaceRows));
  }

  agentList(t) {
    const agentRows = this.agents.rows(t);
    const px = fitHeight(this.agents.contentHeight, {
      row: 1,
      min: AGENTS_ROW_HEIGHT,
      max: 20 * AGENTS_ROW_HEIGHT,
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
    return v_flex().size_full().min_h(0).text_size(METRICS.fontSize)
      .child(v_flex().id("sheet-agents").flex_1().min_h(0)
        .overflow_y_scroll().track_scroll(this.agentScroll)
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
      case "git": return this.git ? this.git.render(t) : div().size_full();
      default: return this.spaces ? this.spaceList(t) : div().size_full();
    }
  }
}
