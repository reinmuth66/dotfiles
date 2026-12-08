// エージェントの状態の枠。作業状態で並べて出す。
// 行の組み立ては logic.js、記号と色と寸法は ui.js にある
import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  agents,
  checking,
  focused,
  home,
  nextCommand,
  panes,
  run,
  setAgentOrder,
  spaces,
  terminals,
  theme,
} from "herdr";
import {
  GLYPH,
  GLYPH_INK,
  METRICS,
  PALETTE,
  STATUS,
  agentIconSpec,
  arcSteps,
  cells,
  contextColor,
  contextPercent,
  spaceLabel,
  tone,
} from "./ui.js";
import { WAKE_COMMAND, taskStarter, watchJsonDir } from "./data.js";
import {
  agentOrder,
  agentTime,
  attentionContainers,
  buildGroups,
  collectSubagents,
  contextFor,
  effectiveCollapsed,
  fitHeight,
  focusContainers,
  highlightKey,
  isFocusRow,
  nextTick,
  oldestWith,
  pruneHeld,
  stepAgent,
  stepGroup,
  trackAgentTimes,
} from "./logic.js";

const FONT = "Moralerspace Neon HW";
const PAD_RIGHT = 10;

// エージェントの行の文字の濃さ。focus している行 (on) では全部の文字がそろって一段明るくなる
const AGENT_TONE = {
  on: { space: PALETTE.text, title: PALETTE.overlay2, branch: PALETTE.subtext0, time: PALETTE.subtext0 },
  off: { space: PALETTE.subtext0, title: PALETTE.overlay0, branch: PALETTE.overlay1, time: PALETTE.overlay1 },
};

const JUMP_STATUS = {
  "jump-blocked": "blocked",
  "jump-done": "done",
  "jump-working": "working",
  "jump-idle": "idle",
};

function load(key, fallback) {
  try {
    const text = localStorage.getItem(key);
    return text == null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 覚えられなくても表示はする
  }
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// herdr のタブの時刻は ms と書かれていないので、秒で来たときは ms に直す
const toMs = (t) => (t == null ? null : t < 1e12 ? t * 1000 : t);

// 状態の印。見た目の幅 (GLYPH_INK) の箱に入れて中央に寄せ、枠からの右はみ出しを防ぐ
function statusGlyph(status) {
  const s = STATUS[status];
  const box = div().flex_none().w(METRICS.glyphSize).h_full().flex().items_center().justify_center();
  if (!s) return box;
  const w = GLYPH_INK[s.glyph];
  return box.child(
    div()
      .flex_none()
      .when(w != null, (el) => el.w(w))
      .text_size(METRICS.glyphSize)
      .text_color(PALETTE[s.color])
      .child(s.glyph),
  );
}

function arcPath(from, to, outer, stroke) {
  const arc = arcSteps(from, to, outer, stroke);
  if (!arc) return null;
  const curves = (b, list) => list.reduce((acc, s) => acc.cubic_bezier_to(...s.to, ...s.c1, ...s.c2), b);
  // 全周は線で引き、一部の弧は帯の輪郭を塗る (arcSteps の説明)
  if (arc.closed) return curves(PathBuilder.stroke(stroke).move_to(...arc.start), arc.curves).close().build();
  const outerEdge = curves(PathBuilder.fill().move_to(...arc.outer.start), arc.outer.curves);
  return curves(outerEdge.line_to(...arc.inner.start), arc.inner.curves).close().build();
}

// コンテキストの使用率の輪。12 時から時計回りに使用分、残りを下地で描く。
// 全周に下地を敷いて上から重ねると、stroke と fill の輪郭差で縁がにじむため区間を分ける
function ringElement(fraction, color, track) {
  const layers = [];
  const add = (from, to, c) => {
    const path = arcPath(from, to, METRICS.ring, METRICS.ringStroke);
    if (path) layers.push(window.paint_path(path, c).absolute().top(0).left(0).size_full());
  };
  const f = color ? Math.max(0, Math.min(1, fraction)) : 0;
  if (f <= 0) {
    add(0, 1, track);
  } else if (f >= 1) {
    add(0, 1, color);
  } else {
    add(0, f, color);
    add(f, 1, track);
  }
  return div().relative().flex_none().w(METRICS.ring).h(METRICS.ring).children(layers);
}

function agentIcon(program, model) {
  const spec = agentIconSpec(program, model);
  if (!spec) return div().w(METRICS.agentIcon).text_size(METRICS.agentIcon).text_color(PALETTE.overlay2).child(GLYPH.shell);
  if (spec.tint) return svg(spec.src).text_color(spec.color ?? PALETTE.text).w(spec.size).h(spec.size);
  return image(spec.src).w(spec.size).h(spec.size);
}

export default class Agents extends View {
  init(_props, cx) {
    const collapsed = load("collapsed", null);
    this.collapsed = new Set(Array.isArray(collapsed) ? collapsed : []);
    this.held = new Set(); // focus 中に自分で閉じた鍵
    const times = load("times", {});
    this.times = times && typeof times === "object" && !Array.isArray(times) ? times : {};
    this.sessions = {};
    this.tick = null;
    this.tickAt = null; // 予約した描き直しの時刻 (ms)
    this.seenAgents = false; // 一度でも agents() が空でなかったか
    this.scroll = ScrollHandle.new();
    this.lastHighlightIndex = -1;
    this.lastHeight = null;
    this.tasks = taskStarter("agent-list");
    this.watch = watchJsonDir(cx, "sessions", (files) => {
      this.sessions = files;
      cx.notify();
    });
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

  close() {
    this.watch?.cancel();
    this.tick?.cancel();
    this.tick = null;
  }

  // 自動で開いた行を閉じる場合もあるため、開閉は反転ではなく明示的に設定する
  setOpen(key, open, containers = []) {
    if (open) {
      this.collapsed.delete(key);
      this.held.delete(key);
    } else {
      this.collapsed.add(key);
      if (containers.includes(key)) this.held.add(key);
    }
    save("collapsed", [...this.collapsed]);
  }

  handleCommand(c) {
    const liveAgents = agents();
    const status = JUMP_STATUS[c];
    if (status) {
      const terminal = oldestWith(liveAgents, this.times, status, terminals());
      if (terminal != null) run("agent.focus", { terminal });
      return;
    }
    const focus = focused();
    const groups = () =>
      buildGroups({
        agents: liveAgents,
        terminals: terminals(),
        subagents: {},
        collapsed: new Set(),
        times: this.times,
      });

    if (c === "next" || c === "prev") {
      const dir = c === "next" ? 1 : -1;
      const terminal = stepAgent(groups(), focus, dir);
      if (terminal != null) run("agent.focus", { terminal });
      return;
    }
    if (c === "next-group" || c === "prev-group") {
      const dir = c === "next-group" ? 1 : -1;
      const terminal = stepGroup(groups(), focus, dir);
      if (terminal != null) run("agent.focus", { terminal });
    }
  }

  updateTimes(liveAgents, spaceList, now) {
    if (!this.seenAgents) return; // 起動の直後
    const tabs = new Map(spaceList.flatMap((s) => s.tabs.map((t) => [t.id, t])));
    const fallback = {};
    for (const a of liveAgents) {
      const tab = tabs.get(a.tab);
      const since = a.status === "working" ? toMs(tab?.working_since) : null;
      fallback[a.address] = { since: since ?? toMs(tab?.changed_at) };
    }
    const next = trackAgentTimes(this.times, liveAgents, now, fallback);
    if (!sameJson(next, this.times)) {
      this.times = next;
      save("times", next);
    }
  }

  // 時間の文字が次に変わるときに 1 回だけ描き直す。今いるエージェントの記録だけを見る。
  // 予約があっても、それより早く変わる文字ができたら (新しく作業を始めたなど) 予約し直す
  schedule(liveAgents, now) {
    if (checking()) return;
    const live = {};
    for (const a of liveAgents) if (this.times[a.address]) live[a.address] = this.times[a.address];
    const wait = nextTick(live, now);
    if (wait == null) {
      this.tick?.cancel();
      this.tick = null;
      this.tickAt = null;
      return;
    }
    const at = now + wait;
    if (this.tick && this.tickAt <= at) return;
    this.tick?.cancel();
    this.tickAt = at;
    const tick = { cancelled: false, cancel: () => (tick.cancelled = true) };
    this.tick = tick;
    this.tasks.spawn(async (cx) => {
      await cx.sleep(wait);
      if (tick.cancelled) return;
      this.tick = null;
      this.tickAt = null;
      cx.notify();
    });
  }

  // [段 × 字下げ][記号の枠][間][名前 …][右端]
  // baseline: まとまりの見出し。印を木構造の記号の枠ではなく、帯の全体の記号の列 (glyphCol) に置く
  // second: 2 行目の文 (エージェントの行だけ)。名前の文字の頭に揃える
  // gap: 記号の枠と名前の間 (px)
  row(r, { slot, name, right = [], onClick, onSlotClick = null, highlight = false, baseline = false, second = null, secondColor = theme().dim, gap = cells(METRICS.gapCells) }) {
    const indent = METRICS.padLeft + r.depth * cells(METRICS.indentCells);
    const slotBox = div()
      .relative()
      .flex_none()
      .w(baseline ? METRICS.glyphCol : cells(METRICS.slotCells))
      .h_full()
      .flex()
      .items_center()
      .when(!baseline, (el) => el.justify_center())
      .when(onSlotClick, (el) =>
        el.id(`slot-${r.key}`).on_click((_e, cx) => {
          cx.stop_propagation();
          onSlotClick(cx);
          cx.notify();
        }),
      )
      .children(slot);
    const line = h_flex()
      .flex_none()
      .w_full()
      .h(METRICS.row)
      .pl(indent)
      .pr(PAD_RIGHT)
      .items_center()
      .child(slotBox)
      .when(!baseline, (el) => el.child(div().flex_none().w(gap)))
      .child(h_flex().flex_1().min_w(0).gap(cells(1)).items_center().children(name))
      .children(right);
    const nameLeft = indent + (baseline ? METRICS.glyphCol : cells(METRICS.slotCells) + gap);
    const el = second
      ? v_flex()
          .flex_none()
          .w_full()
          .child(line)
          .child(
            div()
              .flex_none()
              .w_full()
              .h(METRICS.row)
              .flex()
              .items_center()
              .pl(nameLeft)
              .pr(PAD_RIGHT)
              .child(div().truncate().text_color(secondColor).child(second)),
          )
      : line;
    return el
      .id(`row-${r.key}`)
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

  rightSide(r, now, color) {
    const time = r.kind === "agent" ? agentTime(this.times[r.address], now) : null;
    return [
      ...(time ? [div().flex_none().pr(cells(1)).text_color(color).child(time)] : []),
      statusGlyph(r.status),
    ];
  }

  // 輪とアイコンを記号の枠の中心に合わせて重ねる。輪は枠からはみ出してよい
  agentSlot(r, highlight) {
    const slot = [];
    const session = contextFor(r.address, this.sessions);
    const pct = contextPercent(session?.context);
    const offset = Math.round((cells(METRICS.slotCells) - METRICS.ring) / 2);
    const track = highlight ? PALETTE.surface2 : PALETTE.surface0;
    slot.push(
      div()
        .absolute()
        .left(offset)
        .top((METRICS.row - METRICS.ring) / 2)
        .child(ringElement(pct == null ? 0 : Math.min(1, pct / 100), pct == null ? null : contextColor(pct), track)),
    );
    slot.push(agentIcon(r.program, session?.model ?? null).flex_none());
    return slot;
  }

  renderRow(r, ctx) {
    const { now } = ctx;
    const base = { highlight: r.key === ctx.highlight };
    const c = tone(isFocusRow(r, ctx.focus));
    if (r.kind === "agent") {
      const t = AGENT_TONE[isFocusRow(r, ctx.focus) ? "on" : "off"];
      // 狭いときは題から縮め (幅 0 から伸びる)、題が消えても入らなければ space の名前を … で切る (Issue #191)
      const name = [div().min_w(0).truncate().text_color(t.space).child(r.label)];
      if (r.title) name.push(div().flex_1().min_w(0).truncate().text_color(t.title).child(r.title));
      return {
        el: this.row(r, {
          ...base,
          second: r.branch,
          secondColor: t.branch,
          slot: this.agentSlot(r, base.highlight),
          name,
          right: this.rightSide(r, now, t.time),
          onSlotClick: r.hasChildren ? () => this.setOpen(r.key, !r.open, ctx.containers) : null,
          onClick: () => run("agent.focus", { terminal: r.address }),
        }),
        lines: r.branch ? 2 : 1,
      };
    }
    if (r.kind === "sub") {
      return {
        el: this.row(r, {
          ...base,
          slot: [],
          name: [div().truncate().text_color(c.extra).child(r.label)],
          right: [statusGlyph(r.status)],
          onClick: () => run("agent.focus", { terminal: r.address }),
        }),
        lines: 1,
      };
    }
    // まとまりの見出し: 一番左の列に印、名前、右端に数 (畳んだときは数の前に矢印)
    return {
      el: this.row(r, {
        ...base,
        baseline: true,
        slot: [statusGlyph(r.status)],
        name: [div().truncate().font_weight(700).text_color(PALETTE.text).child(r.label)],
        right: [
          ...(r.open ? [] : [this.glyph(GLYPH.chevronRight, PALETTE.overlay2)]),
          div().flex_none().w(METRICS.glyphSize).flex().justify_end().text_color(PALETTE.subtext0).child(String(r.count)),
        ],
        onClick: () => this.setOpen(r.key, !r.open, ctx.containers),
      }),
      lines: 1,
    };
  }

  render(cx) {
    const now = Date.now();
    const liveAgents = agents();
    if (liveAgents.length > 0) this.seenAgents = true;
    const spaceList = spaces();
    this.updateTimes(liveAgents, spaceList, now);
    const termList = terminals();
    const subagents = collectSubagents(liveAgents, termList);
    const spaceNames = Object.fromEntries(spaceList.map((s) => [s.id, spaceLabel(s, home())]));
    const focus = focused();
    const focusOnly = focusContainers({ agents: liveAgents, terminals: termList, focus });
    const containers = [...new Set([...focusOnly, ...attentionContainers({ agents: liveAgents, terminals: termList })])];
    this.held = pruneHeld(this.held, containers);
    const collapsed = effectiveCollapsed(this.collapsed, containers, this.held);
    const branches = {};
    for (const p of panes()) {
      if (p.terminal != null && p.branch) branches[p.terminal] = p.branch;
    }
    const rows = buildGroups({
      agents: liveAgents,
      terminals: termList,
      subagents,
      collapsed,
      times: this.times,
      branches,
      spaceNames,
    });
    setAgentOrder(agentOrder(rows));
    this.schedule(liveAgents, now);
    const highlight = highlightKey(rows, focus, focusOnly);
    const highlightIndex = highlight == null ? -1 : rows.findIndex((r) => r.key === highlight);
    if (highlightIndex >= 0 && highlightIndex !== this.lastHighlightIndex) {
      this.scroll.scroll_to_item(highlightIndex);
    }
    this.lastHighlightIndex = highlightIndex;
    const ctx = {
      now,
      focus,
      containers,
      highlight,
    };
    let lines = 0;
    const children = rows.map((r) => {
      const rendered = this.renderRow(r, ctx);
      lines += rendered.lines;
      return rendered.el;
    });
    const px = fitHeight(lines, { row: METRICS.row, min: METRICS.row, max: 20 * METRICS.row });
    if (!checking() && px !== this.lastHeight) {
      this.lastHeight = px;
      run("layout.resize", { id: "agents", px });
    }
    return v_flex()
      .id("agents")
      .size_full()
      .font_family(FONT)
      .text_size(METRICS.fontSize)
      .text_color(PALETTE.text)
      .child(
        v_flex()
          .id("agents-list")
          .flex_shrink_1()
          .min_h(0)
          .overflow_y_scroll()
          .track_scroll(this.scroll)
          .children(children),
      );
  }
}
