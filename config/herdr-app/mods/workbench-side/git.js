// 帯の一番下の git の枠。focus のある端末のフォルダの repo について、conflict、staged、modified、
// untracked、ahead/behind の数を 1 行で出す (branch の名前は spaces の行が出すので出さない)。
// 変更が無ければ緑のチェック、repo の外では薄い色の × の付いた branch の記号を出す。
// focus のフォルダが変われば次の見回り (WATCH_MS) で、そうでなくても POLL_MS ごとに読み直す
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, focused, spaces } from "herdr";
import { MARKS, parseStatus, statusCells } from "./git-logic.js";
import { METRICS, SPACE } from "./ui.js";

const WATCH_MS = 500;
const POLL_MS = 3000;

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class GitStatus {
  constructor(cx) {
    this.state = null; // null: repo の外、またはフォルダが無い
    this.stopped = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      let key = null;
      let at = 0;
      while (!this.stopped) {
        const place = this.place();
        const nextKey = JSON.stringify(place);
        if (nextKey !== key || Date.now() - at >= POLL_MS) {
          key = nextKey;
          at = Date.now();
          const next = await this.read(place);
          if (this.stopped) break;
          // 時間切れなど、repo かどうか分からなかったときは前の表示を残す
          if (next !== undefined && !sameJson(next, this.state)) {
            this.state = next;
            cx.notify();
          }
        }
        await cx.sleep(WATCH_MS);
      }
    });
  }

  close() {
    this.stopped = true;
  }

  place() {
    const f = focused();
    if (!f?.cwd) return null;
    return { cwd: f.cwd, on: spaces().find((s) => s.id === f.space)?.machine ?? null };
  }

  async read(place) {
    if (!place) return null;
    try {
      // 索引の書き直し (index.lock) をしない。エージェントの git と取り合わない
      const r = await exec("git", ["--no-optional-locks", "status", "--porcelain=v2", "--branch"], {
        cwd: place.cwd,
        on: place.on,
        timeout: 3000,
      });
      if (r.code === 0) return parseStatus(r.stdout);
      return /not a git repository/i.test(r.stderr) ? null : undefined;
    } catch {
      return undefined;
    }
  }

  render(t) {
    const color = {
      conflicts: t.ansi1,
      staged: t.ansi2,
      modified: t.ansi3,
      untracked: t.muted,
      ahead: t.muted,
      behind: t.muted,
    };
    const cells = statusCells(this.state);
    const row = h_flex()
      .size_full()
      .px(METRICS.padLeft)
      .gap(SPACE.sm)
      .items_center()
      .text_size(METRICS.smallFontSize);
    if (!this.state) return row.text_color(t.dim).child(MARKS.noRepo);
    if (cells.length === 0) return row.text_color(t.ansi2).child(MARKS.clean);
    return row.children(cells.map((c) => div().flex_none().text_color(color[c.kind]).child(c.text)));
  }
}
