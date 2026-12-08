// 元: herdr-app 0.1.20 sheet-pane/main.js
// 枠の見出し。エージェントは、使用率の輪で囲んだアイコン、model (無ければプログラム名)、effort、右端に要約までの残り。
// それ以外は記号とフォルダ (paneLabel)。中身の組み立ては logic.js、記号と色と寸法は ui.js にある。
import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, home, nextCommand, panes, props, run, settings, shared } from "herdr";
import { GLYPH, GLYPH_INK, METRICS, PALETTE, TONE, agentIconSpec, cells, arcSteps, glyphSizeOf, isRemoteAddress } from "./ui.js";
import { WAKE_COMMAND, repoRootNow, taskStarter, watchJsonDir } from "./data.js";
import { RESIZE_KEY, headerFor, isAgentPane, isResizeTarget } from "./logic.js";

const FONT = "Moralerspace Neon HW";
const DEFAULT_TEXT = 13;
// 記号の中心の位置を space の行と同じにする (輪の箱は space の記号の枠より広いので、その差の半分だけ左に寄せる)。
// 整数 px に丸めて、輪の描画がサブピクセルにずれてガタつかないようにする
const PAD_LEFT = Math.round(METRICS.padLeft - (METRICS.ring - cells(METRICS.slotCells)) / 2);
// 記号の箱の端から文字までの間を、space の行 (記号の枠の端から gapCells) と同じにする。
// 輪は space の記号より広いので、中心からの距離で揃えると輪と文字が詰まって見える
const GAP = cells(METRICS.gapCells);
const SEP = " · ";

function arcPath(from, to, outer, stroke) {
  const arc = arcSteps(from, to, outer, stroke);
  if (!arc) return null;
  const curves = (b, list) => list.reduce((acc, s) => acc.cubic_bezier_to(...s.to, ...s.c1, ...s.c2), b);
  // 全周は線で引き、一部の弧は帯の輪郭を塗る (arcSteps の説明)
  if (arc.closed) return curves(PathBuilder.stroke(stroke).move_to(...arc.start), arc.curves).close().build();
  const outerEdge = curves(PathBuilder.fill().move_to(...arc.outer.start), arc.outer.curves);
  return curves(outerEdge.line_to(...arc.inner.start), arc.inner.curves).close().build();
}

// コンテキストの使用率の輪。12 時から時計回りに使用分、残りを下地で描く (workbench-side/agents と同じ)。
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

// タブ (workbench-side/tabs) と同じロゴを出すため、model によるアイコン差し替えはしない
function agentIcon(program, color = null) {
  const spec = agentIconSpec(program);
  if (!spec) return div().text_size(METRICS.agentIcon).text_color(color ?? PALETTE.overlay2).child(GLYPH.shell);
  if (color) return svg(spec.src).text_color(color).w(spec.size).h(spec.size);
  if (spec.tint) return svg(spec.src).text_color(spec.color ?? PALETTE.text).w(spec.size).h(spec.size);
  return image(spec.src).w(spec.size).h(spec.size);
}

export default class Pane extends View {
  init(_props, cx) {
    this.sessions = {};
    this.roots = new Map(); // cwd → git のルート (repoRootNow が使う)
    this.tasks = taskStarter("pane-header");
    this.watch = watchJsonDir(cx, "sessions", (files) => {
      this.sessions = files;
      cx.notify();
    });
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === WAKE_COMMAND) this.tasks.drain(cx);
      }
    });
  }

  close() {
    this.watch?.cancel();
  }

  rootOf(cwd) {
    return repoRootNow(this.roots, cwd, this.tasks);
  }

  // 輪とアイコンを同じ中心に重ねる
  agentMark(h, c) {
    return div()
      .relative()
      .flex_none()
      .w(METRICS.ring)
      .h(METRICS.ring)
      .flex()
      .items_center()
      .justify_center()
      .child(div().absolute().top(0).left(0).child(ringElement(h.ring, c.ring, c.ringTrack)))
      .child(agentIcon(h.program, c.glyph).flex_none());
  }

  agent(el, h, c) {
    return el
      .child(this.agentMark(h, c))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .items_center()
          .child(div().flex_none().text_color(c.name).child(h.label))
          .when(Boolean(h.effort), (row) => row.child(div().truncate().text_color(c.extra).child(SEP + h.effort))),
      )
      .when(h.tokens != null, (row) => row.child(div().flex_none().text_color(c.tokens).child(h.tokens)));
  }

  // 記号は送り幅より広く右へはみ出すので、見た目の幅 (GLYPH_INK) の箱に入れてから輪の幅の中央に寄せる
  plain(el, h, c) {
    const ink = GLYPH_INK[h.icon];
    return el
      .child(
        div()
          .flex_none()
          .w(METRICS.ring)
          .flex()
          .justify_center()
          .child(
            div()
              .flex_none()
              .when(ink != null, (g) => g.w(ink))
              .text_size(glyphSizeOf(h.icon))
              .text_color(c.glyph ?? PALETTE.blue)
              .child(h.icon),
          ),
      )
      .child(div().flex_1().min_w(0).truncate().text_color(c.name).child(h.text));
  }

  render() {
    const pane = props()?.pane;
    const p = panes().find((x) => x.pane === pane);
    if (!p) return div();
    // 別のコンピューターの枠では、このコンピューターのファイルと git を読まない (名前とフォルダ名だけ)
    const remote = isRemoteAddress(p.terminal);
    const h = headerFor({
      pane: p,
      session: remote || p.terminal == null ? null : (this.sessions[p.terminal] ?? null),
      repoRoot: remote || isAgentPane(p) ? null : this.rootOf(p.cwd),
      home: home(),
    });
    const textSize = Number(settings()?.font_size) || DEFAULT_TEXT;
    const el = h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .pl(PAD_LEFT)
      .pr(METRICS.padLeft)
      .gap(GAP)
      .items_center()
      .border_b(1)
      .border_color(PALETTE.surface2)
      .font_family(FONT)
      .text_size(textSize)
      .text_color(PALETTE.text)
      .on_click(() => run("pane.focus", { pane }));
    // resize-mode が動かしている pane は、地を暖色 (peach) にし、文字を濃い色 (crust) にする。
    // theme().background は透けることがあり、peach の上で読みにくい (Issue #171)。
    // キー入力が resize-mode にある間は herdr がフォーカスの枠を描かないので、その代わり
    if (isResizeTarget(shared(RESIZE_KEY), p.pane)) {
      const ink = PALETTE.crust;
      return this[h.kind === "agent" ? "agent" : "plain"](el.bg(PALETTE.peach), h, {
        name: ink,
        extra: ink,
        tokens: ink,
        glyph: ink,
        ring: ink,
        ringTrack: `${ink}40`,
      });
    }
    // focus の有無で文字を薄くしない (focus は pane の枠の色が示す)
    const c = { ...TONE.on, tokens: h.tokensColor, ring: h.ringColor, ringTrack: PALETTE.surface0 };
    return h.kind === "agent" ? this.agent(el, h, c) : this.plain(el, h, c);
  }
}
