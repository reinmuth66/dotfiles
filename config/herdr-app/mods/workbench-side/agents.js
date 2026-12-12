// 元: herdr-app 0.1.20 sheet-side/agents.js
import { div, image, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, focused, home, layoutOptions, run, setAgentOrder, spaces, terminals } from "herdr";
import { GLYPH, METRICS, PALETTE, SPACE, STATUS, TEXT_INDENT, agentIconSpec, arcSteps, cells, contextColor, contextPercent, spaceLabel } from "./ui.js";
import { watchJsonDir } from "./data.js";
import {
  agentTime,
  attentionContainers,
  buildGroups,
  collectSubagents,
  contextFor,
  effectiveCollapsed,
  focusContainers,
  highlightKey,
  isFocusRow,
  isHelpersFolded,
  nextTick,
  oldestWith,
  peerChildLabel,
  pruneHeld,
  realAgents,
  stepAgent,
  stepGroup,
  stemBelowIcon,
  topAgentOrder,
  trackAgentTimes,
  treeSegments,
  visibleAgentOrder,
} from "./agents-logic.js";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = (status) => rank[status] ?? 0;

// 各行の実際の高さ (px)。layout.resize の計算に使う
const GROUP_ROW_HEIGHT = METRICS.row;
const AGENT_ROW_HEIGHT = METRICS.row; // 1 段の行
const AGENT_TWO_LINE_HEIGHT = 2 * METRICS.row; // 2 段の行 (1 段目 + 題)
const SUB_ROW_HEIGHT = METRICS.row; // 補助エージェント行
// 親のエージェントどうしの境目の余白 (Issue #212)。spaces.js の space どうしの余白と同じ値
const GROUP_GAP = SPACE.md;
// 補助の行の木の線の寸法 (Issue #211)。段ごとの字下げは名前の始まり (TEXT_INDENT)、アイコンの枠は親と同じ ring。
// 補助の行のアイコンは親と同じ大きさ (agentIcon) で枠より小さいので、横の線は枠ではなく絵の xs 手前まで引く
const TREE = { padLeft: METRICS.padLeft, indent: TEXT_INDENT, icon: METRICS.ring, glyph: METRICS.agentIcon, row: SUB_ROW_HEIGHT, stroke: 1.5, gap: SPACE.xs };
// 補助の行の、アイコンの枠の右端から名前までの余白。枠の中のアイコンの右の空き ((ring - agentIcon) / 2) と合わせて、
// アイコンの絵から名前までを sm + xs にする
const SUB_NAME_GAP = SPACE.sm + SPACE.xs - (METRICS.ring - METRICS.agentIcon) / 2;
// treeSegments / stemBelowIcon の矩形を描く。height が null なら行の下端まで
const segment = (s, t) => {
  const el = div().absolute().left(s.left).top(s.top).w(s.width).bg(t.input);
  return s.height == null ? el.bottom(0) : el.h(s.height);
};
// どのコンピューターのエージェントかの印 (mac は monitor、別のコンピューターは server。spaces の machine の見出しと同じ絵)。
// 行の右の付け足しの列の、経過時間と状態の丸の間に置く。大きさは状態の見出しの数と同じ文字の大きさ
const MACHINE_ICON = METRICS.smallFontSize;
// 印の枠の幅。状態の見出しの数 (2 桁まで) も同じ幅の枠の中央に置き、印と数の中心を縦に揃える
const MACHINE_SLOT = cells(2);

const JUMP_STATUS = {
  "jump-blocked": "blocked",
  "jump-done": "done",
  "jump-working": "working",
  "jump-idle": "idle",
};

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toMs = (t) => (t == null ? null : t < 1e12 ? t * 1000 : t);

function loadJson(key, fallback) {
  try {
    const text = localStorage.getItem(key);
    return text == null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 覚えられなくても表示はする
  }
}

// 行の右端のマークの枠 (状態の丸、まとまりの開閉の矢印)。spaces の machine の接続の丸も同じ幅の枠に入れる
const markSlot = () => div().flex_none().w(METRICS.markSlot).flex().items_center().justify_center();

const chevron = (open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(METRICS.chevron).flex_none();

function statusGlyph(status) {
  const s = STATUS[status];
  const box = markSlot();
  if (!s) return box;
  // machine の接続の点と同じ、状態の色の丸
  return box.child(div().flex_none().size(METRICS.statusSize).rounded(METRICS.statusSize / 2).bg(PALETTE[s.color]));
}

function arcPath(from, to, outer, stroke) {
  const arc = arcSteps(from, to, outer, stroke);
  if (!arc) return null;
  const curves = (b, list) => list.reduce((acc, s) => acc.cubic_bezier_to(...s.to, ...s.c1, ...s.c2), b);
  if (arc.closed) return curves(PathBuilder.stroke(stroke).move_to(...arc.start), arc.curves).close().build();
  const outerEdge = curves(PathBuilder.fill().move_to(...arc.outer.start), arc.outer.curves);
  return curves(outerEdge.line_to(...arc.inner.start), arc.inner.curves).close().build();
}

// コンテキストの使用率の輪。12 時から時計回りに使用分、残りを下地で描く。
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

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  const value = loadJson("helpers.folded", {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const saveHelperChoices = (choices) => saveJson("helpers.folded", choices);

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    const collapsed = loadJson("agents.collapsed", null);
    this.collapsed = new Set(Array.isArray(collapsed) ? collapsed : []);
    this.held = new Set(); // focus や注意が必要な子のために自動で開いた後に自分で閉じた鍵
    const times = loadJson("agents.times", {});
    this.times = times && typeof times === "object" && !Array.isArray(times) ? times : {};
    this.seenAgents = false;
    this.sessions = {};
    this.tick = null;
    this.tickAt = null;
    this.activeAt = -1;
    this.contentHeight = 0;
    this.jobs = [];
    this.tasks = {
      spawn: (job) => {
        if (checking()) return;
        this.jobs.push(job);
        run("workbench-side.agents-wake");
      },
      drain: (cx) => {
        while (this.jobs.length > 0) cx.spawn(this.jobs.shift());
      },
    };
    this.watch = watchJsonDir(cx, "sessions", (files) => {
      this.sessions = files;
      cx.notify();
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
    if (this.persist) saveJson("agents.collapsed", [...this.collapsed]);
  }

  buildHelpers(list, all, subagents) {
    const listed = new Map(list.map((a) => [a.address, a.status]));
    const subAddrs = new Set(Object.values(subagents).flat().map((s) => s.id));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!listed.has(k.address) && !subAddrs.has(k.address) && (!k.status || k.status === "unknown")) continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = [], seen = new Set([parent])) => {
      const members = (families.get(parent) ?? []).filter((k) => !seen.has(k.address));
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        const nextSeen = new Set(seen);
        nextSeen.add(k.address);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"], nextSeen)];
      });
    };
    return new Map(list.map((a) => [a.address, tree(a.address)]));
  }

  foldedParents(list, helpers, choices = helperChoices(), defaultFolded = layoutOptions().helpers === "folded") {
    const out = new Set();
    for (const a of list) {
      const kids = helpers.get(a.address) ?? [];
      if (kids.length > 0 && isHelpersFolded(kids, choices[a.address], defaultFolded)) {
        out.add(a.address);
      }
    }
    return out;
  }

  handle(action, cx) {
    if (action === "wake") {
      this.tasks.drain(cx);
      return;
    }
    const liveAgents = realAgents(agents());
    const all = terminals();
    // cmd-alt-<数字>: 表示の上から数えて n 番目の親のエージェント (Issue #214)。
    // 枠が描かれていない (隠れている) ときも今の agents() から、rows() と同じ開閉で並べる
    const select = /^select-([1-9])$/.exec(action);
    if (select) {
      const focusNow = focused();
      const containers = [
        ...new Set([
          ...focusContainers({ agents: liveAgents, terminals: all, focus: focusNow }),
          ...attentionContainers({ agents: liveAgents, terminals: all }),
        ]),
      ];
      const collapsed = effectiveCollapsed(this.collapsed, containers, pruneHeld(this.held, containers));
      const rows = buildGroups({ agents: liveAgents, terminals: all, subagents: {}, collapsed, times: this.times });
      const terminal = topAgentOrder(rows)[Number(select[1]) - 1];
      if (terminal != null) run("agent.focus", { terminal });
      return;
    }
    const status = JUMP_STATUS[action];
    if (status) {
      const terminal = oldestWith(liveAgents, this.times, status, all);
      if (terminal != null) run("agent.focus", { terminal });
      return;
    }
    const focus = focused();
    const groups = () =>
      buildGroups({
        agents: liveAgents,
        terminals: all,
        subagents: {},
        collapsed: new Set(),
        times: this.times,
      });

    if (action === "next" || action === "prev") {
      const dir = action === "next" ? 1 : -1;
      const subagents = collectSubagents(liveAgents, all);
      const helpers = this.buildHelpers(liveAgents, all, subagents);
      const folded = this.foldedParents(liveAgents, helpers);
      const terminal = stepAgent(groups(), focus, dir, folded);
      if (terminal != null) run("agent.focus", { terminal });
      return;
    }
    if (action === "next-group" || action === "prev-group") {
      const dir = action === "next-group" ? 1 : -1;
      const terminal = stepGroup(groups(), focus, dir);
      if (terminal != null) run("agent.focus", { terminal });
    }
  }

  updateTimes(liveAgents, spaceList, now) {
    if (liveAgents.length > 0) this.seenAgents = true;
    if (!this.seenAgents) return;
    const tabs = new Map(spaceList.flatMap((s) => s.tabs.map((t) => [t.id, t])));
    const fallback = {};
    for (const a of liveAgents) {
      const tab = tabs.get(a.tab);
      const since = a.since ?? (a.status === "working" ? toMs(tab?.working_since) : null);
      fallback[a.address] = { since: since ?? toMs(tab?.changed_at) };
    }
    const next = trackAgentTimes(this.times, liveAgents, now, fallback);
    if (!sameJson(next, this.times)) {
      this.times = next;
      if (this.persist) saveJson("agents.times", next);
    }
  }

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

  agentSlot(address, program, highlight) {
    const session = contextFor(address, this.sessions);
    const pct = contextPercent(session?.context);
    const track = highlight ? PALETTE.surface2 : PALETTE.surface1;
    return div()
      .relative()
      .flex_none()
      .w(METRICS.ring)
      .h(METRICS.ring)
      .flex()
      .items_center()
      .justify_center()
      .child(
        div()
          .absolute()
          .top(0)
          .left(0)
          .child(ringElement(pct == null ? 0 : Math.min(1, pct / 100), pct == null ? null : contextColor(pct), track)),
      )
      .child(agentIcon(program, session?.model ?? null).flex_none());
  }

  row(t, r, agent, members, now, folded, forced, on) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      if (this.persist) saveHelperChoices({ ...helperChoices(), [r.address]: !folded });
      cx.notify();
    };
    const duration = agentTime(this.times[r.address], now);
    const helperStatus = members.reduce((top, kid) => (urgency(kid.status) > urgency(top) ? kid.status : top), null);
    const hasTitle = Boolean(r.title);
    return v_flex()
      .id(`agent-${r.address}`)
      .relative()
      .px(METRICS.padLeft)
      .h(hasTitle ? AGENT_TWO_LINE_HEIGHT : AGENT_ROW_HEIGHT)
      .flex_none()
      .cursor_pointer()
      .when(on, (el) => el.bg(t.hover))
      // 補助の行を出しているときは、アイコンの下から行の下端まで木の線を引く (題の 2 段目も貫く)
      .when(members.length > 0 && !folded, (el) => el.child(segment(stemBelowIcon(METRICS.padLeft, TREE), t)))
      .tooltip([r.label, r.title, r.machine ?? "mac"].filter(Boolean).join(" · "))
      .on_click(() => run("pane.focus", { pane: agent.pane }))
      .child(
        h_flex()
          .h(METRICS.row)
          .flex_none()
          .gap(SPACE.md)
          .items_center()
          .child(
            div()
              .id(`agent-icon-${r.address}`)
              .flex_none()
              .child(this.agentSlot(r.address, r.program, on))
              .when(members.length > 0 && !forced, (icon) => icon.on_click(toggle)),
          )
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .items_center()
              .gap(SPACE.sm)
              .child(div().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(r.label)),
          )
          // 付け足し (補助の折りたたみ、経過時間、状態) どうしは SPACE.sm
          .child(
            h_flex()
              .flex_none()
              .gap(SPACE.sm)
              .items_center()
              .when(members.length > 0, (el) =>
                el.child(
                  h_flex()
                    .id(`helper-fold-${r.address}`)
                    .gap(SPACE.xs)
                    .flex_none()
                    .items_center()
                    .text_size(METRICS.smallFontSize)
                    // 閉じているときの数は、隠れている補助エージェントの一番急ぐ状態の色 (意味で色が決まる例外)
                    .text_color(folded ? t[helperStatus] ?? (on ? t.muted : t.dim) : on ? t.muted : t.dim)
                    .when(!forced, (btn) =>
                      btn
                        .h(18)
                        .px(SPACE.xs)
                        .rounded(4)
                        .cursor_pointer()
                        .hover((s) => s.bg(t.hover).text_color(t.foreground))
                        .on_click(toggle)
                        .tooltip(folded ? "Show helpers" : "Hide helpers"),
                    )
                    // 並びは、まとまりの見出しと同じく数 → 矢印
                    .when(folded, (btn) => btn.child(String(members.length)))
                    .child(chevron(!folded)),
                ),
              )
              // 経過時間は 3 文字 (59m、23h、9d) の幅に右寄せで入れ、桁が変わっても左の補助の数が動かないようにする
              .child(h_flex().w(cells(3)).flex_none().justify_end().text_size(METRICS.smallFontSize).text_color(on ? t.muted : t.dim)
                .when(Boolean(duration), (el) => el.child(duration)))
              // どのコンピューターかの印は付け足しの情報 (ui.js の TONE)。状態の丸と対にして右端に置く
              // (spaces の machine の見出しの記号と接続の丸と同じ並び)
              .child(h_flex().w(MACHINE_SLOT).flex_none().justify_center()
                .child(svg(`mods/workspace-chrome/${r.machine ? "server" : "monitor"}.svg`).size(MACHINE_ICON).flex_none().text_color(on ? t.muted : t.dim)))
              .child(statusGlyph(r.status)),
          ),
      )
      .when(hasTitle, (el) =>
        el.child(
          div().h(METRICS.row).flex_none().flex().items_center().pl(TEXT_INDENT).text_size(METRICS.smallFontSize).text_color(on ? t.muted : t.dim)
            .child(div().min_w(0).truncate().child(r.title)),
        ),
      );
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, hasKids) {
    // 親のエージェントと同じ大きさのアイコン (agentIcon)。アイコンの無いプログラムは何も置かない
    const pic = agentIconSpec(k.program) ? agentIcon(k.program, null).flex_none() : null;
    const on = k.address === shown;
    return h_flex()
      .id(`helper-${parent}-${k.address}`)
      .relative()
      .h(SUB_ROW_HEIGHT)
      // 子のアイコンの左端は親の名前の始まり、段が深くなるごとに TEXT_INDENT ずつ右
      .pl(METRICS.padLeft + lines.length * TEXT_INDENT)
      .pr(METRICS.padLeft)
      .flex_none()
      .items_center()
      .when(on, (el) => el.bg(t.hover))
      .cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(treeSegments(lines, hasKids, TREE).map((s) => segment(s, t)))
      // アイコンが無くても枠は空け、孫への線の位置を揃える
      .child(h_flex().w(METRICS.ring).flex_none().items_center().justify_center().when(Boolean(pic), (el) => el.child(pic)))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .ml(SUB_NAME_GAP)
          .truncate()
          .text_color(on ? t.foreground : t.muted)
          .child(peerChildLabel(k.name) || k.template || k.program?.name || k.address),
      )
      .child(statusGlyph(status).ml(SPACE.md));
  }

  rows(t) {
    const now = Date.now();
    const all = terminals();
    const list = realAgents(agents());
    const spaceList = spaces();
    this.updateTimes(list, spaceList, now);
    this.schedule(list, now);

    const byAddr = new Map(list.map((a) => [a.address, a]));
    const listed = new Map(list.map((a) => [a.address, a.status]));
    const subagents = collectSubagents(list, all);
    const helpers = this.buildHelpers(list, all, subagents);

    const focus = focused();
    const focusOnly = focusContainers({ agents: list, terminals: all, focus });
    const containers = [...new Set([...focusOnly, ...attentionContainers({ agents: list, terminals: all })])];
    this.held = pruneHeld(this.held, containers);
    const collapsed = effectiveCollapsed(this.collapsed, containers, this.held);

    const spaceNames = Object.fromEntries(spaceList.map((s) => [s.id, spaceLabel(s, home())]));
    const modelRows = buildGroups({
      agents: list,
      terminals: all,
      subagents,
      collapsed,
      times: this.times,
      spaceNames,
    });
    const choices = helperChoices();
    const defaultFolded = layoutOptions().helpers === "folded";
    setAgentOrder(visibleAgentOrder(modelRows, this.foldedParents(list, helpers, choices, defaultFolded)));

    const highlight = highlightKey(modelRows, focus, focusOnly);
    const shown = focus?.terminal ?? focus?.agent ?? null;
    const children = [];
    let contentHeight = 0;
    let afterAgent = false; // 直前に描いたのが親のエージェント (とその補助) の行
    this.activeAt = -1;

    for (const r of modelRows) {
      if (r.kind === "group") {
        afterAgent = false;
        if (r.key === highlight) this.activeAt = children.length;
        contentHeight += GROUP_ROW_HEIGHT;
        children.push(
          h_flex()
            .id(`agent-section-${r.status}`)
            .h(GROUP_ROW_HEIGHT)
            .px(METRICS.padLeft)
            .gap(SPACE.sm)
            .flex_none()
            .items_center()
            .text_size(METRICS.smallFontSize)
            .text_color(r.status === "idle" ? t.muted : t[r.status] ?? t.dim)
            .when(r.key === highlight, (el) => el.bg(t.hover))
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.setOpen(r.key, !r.open, containers);
              cx.notify();
            })
            .child(div().font_medium().truncate().child(r.label))
            .child(div().flex_1())
            // 数は agent 行の machine の印と同じ幅の枠の中央に置き、縦に中心を揃える
            .child(h_flex().w(MACHINE_SLOT).flex_none().justify_center().text_color(r.key === highlight ? t.muted : t.dim).child(String(r.count)))
            // 矢印は開いていても出し (数の位置が動かない)、状態の丸と同じ右端の枠に入れる
            .child(markSlot().text_color(t.dim).child(chevron(r.open))),
        );
        continue;
      }
      if (r.kind !== "agent" || r.depth !== 1) continue;
      const agent = byAddr.get(r.address);
      if (!agent) continue;
      // 前の親のエージェント (補助込み) との境目に余白を空ける。見出しの直後には空けない (spaces の GROUP_GAP と同じ)
      if (afterAgent) {
        children.push(div().id(`agent-gap-${r.address}`).h(GROUP_GAP).flex_none());
        contentHeight += GROUP_GAP;
      }
      afterAgent = true;
      const on = r.key === highlight || isFocusRow(r, focus);
      if (on) this.activeAt = children.length;
      const kids = helpers.get(r.address) ?? [];
      const forced = kids.some((k) => k.status === "blocked");
      // Until the person chooses, the layout's option decides; a helper that needs you always shows.
      const folded = isHelpersFolded(kids, choices[r.address], defaultFolded);
      contentHeight += r.title ? AGENT_TWO_LINE_HEIGHT : AGENT_ROW_HEIGHT;
      children.push(this.row(t, r, agent, kids, now, folded, forced, on));
      if (!folded) {
        for (const [j, k] of kids.entries()) {
          if (k.terminal.address === shown) this.activeAt = children.length;
          contentHeight += SUB_ROW_HEIGHT;
          // 次の行が一段深ければ、この行は孫を持つ (buildHelpers は木を上から順に平らにする)
          const hasKids = (kids[j + 1]?.lines.length ?? 0) > k.lines.length;
          children.push(this.subRow(t, r.address, k, shown, listed, hasKids));
        }
      }
    }
    this.contentHeight = contentHeight;
    return children;
  }
}
