// space の枠。space → タブ の構造だけを出す。
// 行の組み立ては logic.js、記号と色と寸法は ui.js にある
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { agents, checking, exec, focused, home, nextCommand, panes, run, spaces } from "herdr";
import { GLYPH, GLYPH_INK, METRICS, PALETTE, agentIconSpec, cells, glyphSizeOf, isRemoteAddress, isRemoteSpace, paneLabel, tone } from "./ui.js";
import { RETRY_MS, WAKE_COMMAND, repoRootNow, taskStarter } from "./data.js";
import { buildRows, highlightKey, isFocusRow, moveTarget, nestSpaces, stepSpace, stepTab } from "./logic.js";

const FONT = "Moralerspace Neon HW";
const PAD_RIGHT = 10;

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Claude Code と agy は、herdr 同梱のロゴを形だけ使い、タブの記号の色 1 色で塗る。
// 大きさは、ほかの記号の見た目の幅 (defaultGlyphInk) に揃える (どちらのロゴも viewBox の横幅いっぱいに描かれている)
const LOGOS = new Set(["icons/claude.svg", "icons/antigravity.svg"]);

function logoIcon(program, color) {
  const spec = agentIconSpec(program);
  if (!spec || !LOGOS.has(spec.src)) return null;
  const size = METRICS.defaultGlyphInk;
  return svg(spec.src).flex_none().text_color(color).w(size).h(size);
}

export default class Spaces extends View {
  init(_props, cx) {
    this.repos = {};
    this.reposKey = null;
    this.reposAt = null; // 最後に読み終えた時刻 (ms)
    this.roots = new Map(); // cwd → git のルート (repoRootNow が使う)
    this.activePane = new Map(); // タブ -> 最後に focus された端末の pane (タブの代表に使う)
    this.scroll = ScrollHandle.new();
    this.lastHighlightIndex = -1;
    this.agentsShown = null; // エージェントの枠を出しているか (null は未設定)
    this.tasks = taskStarter("space-list");
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === WAKE_COMMAND) {
          this.tasks.drain(cx);
          continue;
        }
        this.handleCommand(c);
        cx.notify();
      }
    });
  }

  handleCommand(c) {
    const focus = focused();
    const nested = nestSpaces(spaces(), this.repos);

    if (c === "next" || c === "prev") {
      const dir = c === "next" ? 1 : -1;
      const id = stepTab(nested, focus, dir);
      if (id != null) run("tab.select", { id });
      return;
    }
    if (c === "next-group" || c === "prev-group") {
      const dir = c === "next-group" ? 1 : -1;
      const id = stepSpace(nested, focus, dir);
      if (id != null) run("space.select", { id });
      return;
    }
    if (c === "move-down" || c === "move-up" || c === "move-group-down" || c === "move-group-up") {
      const dir = c === "move-down" || c === "move-group-down" ? 1 : -1;
      const level = c === "move-group-down" || c === "move-group-up" ? "space" : "tab";
      const target = moveTarget(nested, focus, dir, level);
      if (target) run(target.command, target.args);
    }
  }

  // space ごとの git の場所 (worktree の入れ子に使う)。folder が変わったときに読み直す。
  // git の外 (または時間切れ) の space があれば、RETRY_MS たったら読み直す (後からの git init を拾う)
  refreshRepos(list) {
    const local = list.filter((s) => !isRemoteSpace(s));
    const key = JSON.stringify(local.map((s) => [s.id, s.folder]));
    const missing = this.reposAt != null && local.some((s) => !this.repos[s.id]);
    if (key === this.reposKey && !(missing && Date.now() - this.reposAt >= RETRY_MS)) return;
    this.reposKey = key;
    this.reposAt = null; // 読んでいるあいだは読み直さない
    this.tasks.spawn(async (cx) => {
      const repos = {};
      for (const space of local) {
        try {
          const r = await exec(
            "git",
            ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
            { cwd: space.folder, timeout: 3000 },
          );
          const [top, common] = r.stdout.trim().split("\n");
          if (r.code === 0 && top && common) repos[space.id] = { top, common };
        } catch {
          // git の外、または時間切れ
        }
      }
      if (this.reposKey !== key) return;
      this.reposAt = Date.now();
      if (sameJson(repos, this.repos)) return;
      this.repos = repos;
      cx.notify();
    });
  }

  rootOf(cwd) {
    return repoRootNow(this.roots, cwd, this.tasks);
  }

  // タブの名前と記号。記号は代表の pane のもの、名前は rename した名前か代表の pane の名前
  tabLabel(row, spaceById, allPanes, cx) {
    const pane = allPanes.find((p) => p.pane === row.paneId && p.terminal);
    const label = this.paneText(pane, row.spaceId, spaceById, cx);
    return { ...label, program: pane?.program ?? null, ...(row.label ? { text: row.label } : {}) };
  }

  // 端末の pane の名前と記号。名前は枠の見出しと同じ決まり
  paneText(pane, spaceId, spaceById, cx) {
    const program = pane?.program;
    const processName = program ? (program.key === "program" ? program.name : program.key) : "";
    if (!pane) return { icon: GLYPH.shell, text: "" };
    const remote = isRemoteSpace(spaceById.get(spaceId)) || isRemoteAddress(pane.pane);
    // 記号も枠の見出しと同じ paneLabel の値を使う
    return paneLabel({
      programKey: program?.key,
      processName,
      shell: Boolean(program?.shell),
      cwd: pane.cwd,
      repoRoot: remote ? null : this.rootOf(pane.cwd),
      home: home(),
    });
  }

  // [段 × 字下げ][記号の枠][間][名前 …]
  row(r, { slot, name, onClick, highlight = false }) {
    const indent = METRICS.padLeft + r.depth * cells(METRICS.indentCells);
    const slotBox = div()
      .relative()
      .flex_none()
      .w(cells(METRICS.slotCells))
      .h_full()
      .flex()
      .items_center()
      .justify_center()
      .children(slot);
    return h_flex()
      .id(`row-${r.key}`)
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(indent)
      .pr(PAD_RIGHT)
      .items_center()
      .child(slotBox)
      .child(div().flex_none().w(cells(METRICS.gapCells)))
      .child(h_flex().flex_1().min_w(0).gap(cells(1)).items_center().children(name))
      .when(highlight, (x) => x.bg(PALETTE.surface0))
      .on_click((_e, cx) => {
        onClick?.(cx);
        cx.notify();
      });
  }

  glyph(text, color, size = METRICS.glyphSize) {
    // 見た目の幅の箱にして中央に寄せ、SVG のアイコンと輪に中心を揃える (GLYPH_INK)
    const w = GLYPH_INK[text];
    return div()
      .flex_none()
      .when(w != null, (el) => el.w(w))
      .text_size(size)
      .text_color(color)
      .child(text);
  }

  renderRow(r, ctx) {
    const highlight = r.key === ctx.highlight;
    const c = tone(isFocusRow(r, ctx.focus));
    if (r.kind === "space") {
      return this.row(r, {
        highlight,
        slot: [this.glyph(GLYPH.space, PALETTE.peach, METRICS.spaceGlyphSize)],
        name: [div().truncate().font_weight(700).text_color(c.name).child(r.label)],
        onClick: () => run("space.select", { id: r.spaceId }),
      });
    }
    // タブの代表の pane (最後に focus された pane) の記号と名前 (枠の見出しと同じ)
    const label = this.tabLabel(r, ctx.spaceById, ctx.panes, ctx.cx);
    return this.row(r, {
      highlight,
      slot: [logoIcon(label.program, PALETTE.blue) ?? this.glyph(label.icon, PALETTE.blue, glyphSizeOf(label.icon))],
      name: [div().truncate().text_color(c.name).child(label.text)],
      onClick: () => run("tab.select", { id: r.tabId }),
    });
  }

  // エージェントがいないときは、エージェントの枠 (agent-list) を隠す。
  // 隠した mod は描かれず自分では戻せないので、いつも出ているこの枠が受け持つ
  syncAgentsBlock() {
    const shown = agents().length > 0;
    if (checking() || shown === this.agentsShown) return;
    this.agentsShown = shown;
    run(shown ? "layout.show" : "layout.hide", { id: "agents" });
  }

  render(cx) {
    this.syncAgentsBlock();
    const spaceList = spaces();
    this.refreshRepos(spaceList);
    const allPanes = panes();
    const termPanes = allPanes.filter((p) => p.terminal);
    for (const p of allPanes) if (p.focused && p.terminal) this.activePane.set(p.tab, p.pane);
    const nested = nestSpaces(spaceList, this.repos);
    const focus = focused();
    const rows = buildRows({ nested, panes: termPanes, activePanes: this.activePane, home: home() });
    const highlight = highlightKey(rows, focus);
    const highlightIndex = highlight == null ? -1 : rows.findIndex((r) => r.key === highlight);
    if (highlightIndex >= 0 && highlightIndex !== this.lastHighlightIndex) {
      this.scroll.scroll_to_item(highlightIndex);
    }
    this.lastHighlightIndex = highlightIndex;
    const ctx = {
      cx,
      focus,
      highlight,
      panes: allPanes,
      spaceById: new Map(spaceList.map((s) => [s.id, s])),
    };
    return v_flex()
      .id("spaces")
      .size_full()
      .font_family(FONT)
      .text_size(METRICS.fontSize)
      .text_color(PALETTE.text)
      .child(
        v_flex()
          .id("spaces-list")
          .flex_shrink_1()
          .min_h(0)
          .overflow_y_scroll()
          .track_scroll(this.scroll)
          .children(rows.map((r) => this.renderRow(r, ctx))),
      );
  }
}
