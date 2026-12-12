// 元: herdr-app 0.1.20 sheet-side/spaces.js
// Workspace spaces adapted from Herdr's shipped spaces mod. Worktrees sit under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, spaces, machines, panes, home, run, openOverlay, exec, hc, shared, setShared, watchFolder, window, checking, layoutOptions } from "herdr";
import { agentsShown, buildSpaceRows, gitFor, moveSpace, stepSpace } from "./spaces-logic.js";
import { METRICS, SPACE, TEXT_INDENT, spaceLabel } from "./ui.js";
import { realAgents } from "./agents-logic.js";

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// machine の見出しのアイコンの枠と、space のアイコンの見た目の大きさ。machine のアイコン (monitor.svg、server.svg) は
// 24 四方のうち線を含めて幅 19.5 を描くので、space のアイコンはその見た目の幅に揃える
const MACHINE_ICON = 13;
const SPACE_MARK = (MACHINE_ICON * 19.5) / 24;
// 2 段の行 (space の名前 + branch、login の案内) の高さ。1 段ずつ METRICS.row の高さで重ねる (agents の題の行と同じ)
const TWO_LINE_HEIGHT = 2 * METRICS.row;
// space どうしの境目の余白 (Issue #212)。agents.js の親のエージェントどうしの余白も同じ値
const GROUP_GAP = SPACE.md;
// machine どうしの区切り線の行の高さ (線の上下に xs の余白)
const MACHINE_SEP_HEIGHT = 2 * SPACE.xs + 1;
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(3).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  constructor(cx, persist) {
    this.persist = persist;
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.lastGit = {}; // space -> the git it showed last (kept while its new place is being read)
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.agentsShown = null;
    this.machines = [];
    this.machinesLoaded = false;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    if (checking()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible) this.checkNew(cx); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now, ms)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key))
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const known = await coreMachines();
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          let repaired = false;
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : null, ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(id) {
    openOverlay({ mod: "workbench-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: id } });
  }

  // エージェントがいないときは、エージェントの枠を隠す。
  // 隠した mod は描かれず自分では戻せないので、いつも出ているこの枠が受け持つ
  syncAgentsBlock() {
    const shown = agentsShown(realAgents(agents()).length);
    if (checking() || shown === this.agentsShown) return;
    this.agentsShown = shown;
    run(shown ? "layout.show" : "layout.hide", { id: "agents" });
  }

  machineSummaries(orderedRows) {
    const remote = [...new Set([
      ...orderedRows.map((r) => r.w.machine).filter(Boolean),
      ...this.machines.map((m) => m.name),
      ...Object.keys(this.reconnecting),
    ])].sort();
    return remote.map((name) => {
      const repair = this.reconnecting[name];
      const machine = this.machines.find((k) => k.name === name) ?? repair?.machine;
      return { name, connected: machine?.state === "connected" };
    });
  }

  spaceRows(sp, ms) {
    const orderedRows = this.ordered(sp, ms);
    const homeDir = home();
    const flat = orderedRows.map(({ w, g, tree }) => ({
      id: w.id,
      name: spaceLabel(w, homeDir),
      machine: w.machine ?? null,
      active: w.active,
      g,
      tree,
    }));
    return buildSpaceRows(flat, this.machineSummaries(orderedRows));
  }

  handle(action) {
    const sp = spaces();
    const ms = machines();
    const rows = this.spaceRows(sp, ms);
    if (action === "next" || action === "prev") {
      const id = stepSpace(rows, action === "next" ? 1 : -1);
      if (id != null) run("space.select", { id });
      return;
    }
    if (action === "move-down" || action === "move-up") {
      const target = moveSpace(rows, sp, action === "move-down" ? 1 : -1);
      if (target) run("space.move", target);
    }
  }

  orderingDue(now, ms) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => ms.some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(sp, ms) {
    const { locations } = spaceLocations(sp, panes());
    const now = Date.now();
    const lastGit = {};
    const list = sp.map((w, i) => {
      const key = locations[i].key;
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
      // フォルダの分からない場所は読まない (due) ので、前の git を引き継がない
      const g = locations[i].cwd ? gitFor(this.git, key, this.lastGit[w.id]) : null;
      lastGit[w.id] = g;
      return { w, i, g };
    });
    this.lastGit = lastGit;
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) out.push(k);
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // name は branch の文字の色、extra は ↑↓ の色 (ui.js の TONE の決まり)
  branchLine(branch, ahead, behind, name, extra) {
    return h_flex()
      .gap(SPACE.sm)
      .items_center()
      .text_size(METRICS.smallFontSize)
      .text_color(extra)
      .child(div().flex_1().min_w(0).truncate().text_color(name).child(branch))
      .when(ahead > 0, (el) => el.child(div().flex_none().child(`\u2191${ahead}`)))
      .when(behind > 0, (el) => el.child(div().flex_none().child(`\u2193${behind}`)));
  }

  spaceRow(row, t, fill) {
    const on = row.active;
    const emoji = EMOJI.exec(row.name)?.[0];
    const letters = lettersOn();
    // space の行の branch は付け足し
    const extra = on ? t.muted : t.dim;
    return v_flex()
      .id(`space-${row.spaceId}`)
      .px(METRICS.padLeft)
      // 高さは行の種類で決める (枠の高さを中身に合わせる計算に使う。grouped の contentHeight)
      .h(row.git ? TWO_LINE_HEIGHT : METRICS.row)
      .flex_none()
      .cursor_pointer()
      .when(on, (el) => el.bg(t.hover))
      .on_click(() => run("space.select", { id: row.spaceId }))
      .on_mouse_down("right", () => this.menu(row.spaceId))
      .child(
        h_flex()
          .h(METRICS.row)
          .flex_none()
          .gap(SPACE.md)
          .items_center()
          .child(h_flex().w(METRICS.ring).flex_none().items_center().justify_center()
            .when(letters, (el) => el.child(letterMark(row.name, fill, SPACE_MARK, 7.5)))
            .when(!letters, (el) => el.child(emoji ? div().text_size(SPACE_MARK).child(emoji) : div().size(SPACE_MARK).rounded(3).bg(fill))))
          .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted)
            .child(emoji ? row.name.slice(emoji.length).trimStart() : row.name)),
      )
      .when(Boolean(row.git), (el) => el.child(
        h_flex().h(METRICS.row).flex_none().items_center().pl(TEXT_INDENT).child(div().flex_1().min_w(0).child(this.branchLine(row.git.branch, row.git.ahead, row.git.behind, extra, extra))),
      ));
  }

  // worktree の行は branch が名前
  worktreeRow(row, t) {
    const on = row.active;
    return h_flex()
      .id(`space-${row.spaceId}`)
      .px(METRICS.padLeft)
      .pl(METRICS.padLeft + TEXT_INDENT)
      .h(METRICS.row)
      .flex_none()
      .items_center()
      .cursor_pointer()
      .tooltip(row.name)
      .when(on, (el) => el.bg(t.hover))
      .on_click(() => run("space.select", { id: row.spaceId }))
      .on_mouse_down("right", () => this.menu(row.spaceId))
      .child(div().flex_1().min_w(0).child(this.branchLine(row.branch, row.ahead, row.behind, on ? t.foreground : t.muted, on ? t.muted : t.dim)));
  }

  machineHeader(m, connected, t) {
    const repair = this.reconnecting[m];
    const machine = this.machines.find((k) => k.name === m) ?? repair?.machine;
    const rebuilt = this.rebuilt(machine) || !!repair;
    const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
    const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(MACHINE_ICON).flex_none();
    // 記号は space の記号と同じ幅の枠に入れ、名前の始まりを space の名前と揃える
    const slot = h_flex().w(METRICS.ring).flex_none().items_center().justify_center().child(icon);
    const head = h_flex().id(`machine-${m ?? "local"}`).h(METRICS.row).flex_none().px(METRICS.padLeft).gap(SPACE.md).items_center().text_size(METRICS.smallFontSize).text_color(t.dim)
      .when(machine?.keeps_running_after_logout === false, (el) => el.child(div().id(`machine-logout-${m}`)
        .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
        .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
      .child(slot)
      .child(div().flex_1().truncate().child(m ?? "mac"))
      .when(rebuilt, (el) => el.child(h_flex().flex_none().gap(SPACE.sm).items_center()
        .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
        .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
          .hover((s) => s.text_color(t.foreground))
          .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
          .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
          .child(repair?.busy ? "Connecting…" : "Connect"))))
      // 接続の丸は、agents の状態の丸と同じ右端の枠に入れる
      .child(div().w(METRICS.markSlot).flex_none().flex().items_center().justify_center()
        .child(div().size(METRICS.statusSize).rounded(METRICS.statusSize / 2).flex_none().bg(connected ? t.ansi2 : t.dim)));
    const guidance = login ? [v_flex().px(METRICS.padLeft).h(TWO_LINE_HEIGHT).flex_none()
      .child(h_flex().h(METRICS.row).flex_none().items_center().text_size(METRICS.smallFontSize).text_color(t.blocked).child("needs a login: run"))
      .child(h_flex().h(METRICS.row).flex_none().gap(SPACE.sm).items_center()
        .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(METRICS.smallFontSize).text_color(t.muted).child(login))
        .child(div().id(`machine-login-copy-${m}`).flex_none().px(SPACE.sm).py(SPACE.xs).rounded(4)
          .text_size(METRICS.smallFontSize).text_color(t.foreground).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
          .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
    return { head, rebuilt, guidance };
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, sp, ms, colors) {
    const modelRows = this.spaceRows(sp, ms);
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    this.contentHeight = METRICS.row;
    const loading = (m) => {
      const layout = ms.find((k) => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some((k) => k.name === m && k.state === "connected"))
        || sp.some((s) => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = (m) => h_flex().id(`machine-loading-${m ?? "local"}`).h(METRICS.row).flex_none().px(METRICS.padLeft).items_center().text_size(METRICS.smallFontSize).text_color(t.dim).child("Loading…");
    if (!modelRows.length && loading(null)) return [loadingRow(null)];

    const children = [];
    let height = 0;
    let skipMachine = false;
    for (let i = 0; i < modelRows.length; i++) {
      const r = modelRows[i];
      if (r.kind === "machine") {
        // 前の machine の最後の space との間に線を引く (先頭の machine の上には引かない)
        if (children.length) {
          children.push(div().id(`machine-sep-${r.machine ?? "local"}`).h(MACHINE_SEP_HEIGHT).flex_none().px(METRICS.padLeft)
            .flex().items_center().child(div().flex_1().h(1).bg(t.border)));
          height += MACHINE_SEP_HEIGHT;
        }
        const { head, rebuilt, guidance } = this.machineHeader(r.machine, r.connected, t);
        skipMachine = rebuilt;
        children.push(head);
        height += METRICS.row;
        if (rebuilt) continue;
        children.push(...guidance);
        height += guidance.length * TWO_LINE_HEIGHT;
        const next = modelRows[i + 1];
        const hasSpaces = next && next.kind !== "machine";
        if (!hasSpaces && loading(r.machine)) {
          children.push(loadingRow(r.machine));
          height += METRICS.row;
        }
      } else if (skipMachine) {
        continue;
      } else if (r.kind === "space") {
        // 前の space (worktree 込み) との境目に余白を空ける。machine の見出しの直後には空けない
        const prev = modelRows[i - 1];
        if (prev && (prev.kind === "space" || prev.kind === "worktree")) {
          children.push(div().id(`space-gap-${r.spaceId}`).h(GROUP_GAP).flex_none());
          height += GROUP_GAP;
        }
        if (r.active) this.activeAt = children.length;
        children.push(this.spaceRow(r, t, markFill(t, colors[r.spaceId])));
        height += r.git ? TWO_LINE_HEIGHT : METRICS.row;
      } else if (r.kind === "worktree") {
        if (r.active) this.activeAt = children.length;
        children.push(this.worktreeRow(r, t));
        height += METRICS.row;
      }
    }
    // 最後の space の下にも、space どうしの半分の余白を空ける
    if (children.length) {
      children.push(div().id("space-gap-end").h(GROUP_GAP / 2).flex_none());
      height += GROUP_GAP / 2;
    }
    this.contentHeight = height;
    return children;
  }

  rows(t, sp) {
    this.syncAgentsBlock();
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    if (sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name))) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    return this.grouped(t, sp, ms, colors);
  }
}
