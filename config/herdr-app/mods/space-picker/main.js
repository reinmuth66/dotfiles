// 元: herdr-app 0.1.20 picker/main.js
// cmd-n で開く、フォルダを指定して space を作る上端ポップアップのダイアログ。
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { checking, closeOverlay, hc, home, openOverlay, props, run, settings, spaces, theme } from "herdr";
import {
  addHistory,
  browseRows,
  expandTilde,
  findSpace,
  fuzzyScore,
  machineRows,
  newSpaceFolder,
  nextSelection,
  parseInput,
  pruneHistory,
  rankCandidates,
  tildify,
  trimSlash,
} from "./logic.js";
import { isDir, listDirs, loadHistory, machineHome, saveHistory } from "./io.js";

const FONT = "Moralerspace Neon HW";
const ICON_FOLDER = "\u{f07b}";
const ICON_MACHINE = "\u{f233}";
const ADD_MACHINE = "Add a machine...";
const ROW_H = 32;
const MAX_LIST_H = 320;
const KEY_CONTEXT = "SpacePicker";
const ACTION_COMPLETE = "space-picker-complete";

// Tab は on_key_down より先に入力欄や窓の action (次の要素へ focus を移す) に取られ、窓が固まる。
// この窓の文脈で Tab を自前の action に結び、そちらを先に効かせる。keymap はアプリ全体のものなので 1 回だけ足す
let tabBound = false;

export default class SpacePicker extends View {
  init(_props, cx) {
    this.text = "";
    this.input = InputState.new({ placeholder: "Folder path, ~/, or machine:…" });
    this.input.on("change", (_e, cx) => {
      this.text = this.input.value();
      this.at = null;
      this.error = null;
      this.syncForInput(cx);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();

    this.at = null;
    this.scroll = 0;
    this.listHeight = MAX_LIST_H;
    this.handle = cx.focus_handle();
    this.error = null;
    this.submitting = false;

    this.machines = [];
    this.history = {};
    this.canSaveHistory = true;
    this.historyReady = Promise.resolve();
    this.activeMachine = null;
    this.machineLoading = false;
    this.machineSeq = 0;
    this.curHome = home();
    this.browseDir = null;
    this.browseNames = [];
    this.browseSeq = 0;

    if (checking()) return;

    if (!tabBound) {
      cx.bind_keys([{ keystroke: "tab", action: ACTION_COMPLETE, context: KEY_CONTEXT }]);
      tabBound = true;
    }
    cx.timer.after(600, () => this.input.focus());
    this.syncForInput(cx);
    this.loadInitial(cx);
  }

  // close() は herdr が copy を閉じるときに呼ぶ名前なので使わない
  dismiss() {
    closeOverlay(props().overlay);
  }

  loadInitial(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          this.machines = (JSON.parse(r.stdout).machines ?? [])
            .filter((m) => m.state === "connected" && !m.temporary)
            .map((m) => m.name);
        }
      } catch {
        // 別のコンピューター一覧が取れなくてもローカルは使える
      }
      this.syncForInput(cx);
      cx.notify();
    });

    this.historyReady = loadHistory().then(
      (loaded) => {
        this.history = loaded;
      },
      () => {
        this.history = {};
        this.canSaveHistory = false;
      },
    );

    cx.spawn(async (cx) => {
      await this.historyReady;
      cx.notify();
      await this.syncMachineHistory(null, home());
      cx.notify();
    });
  }

  // 今開いている space のフォルダを履歴に足し、このコンピューターでは存在確認で整理して保存する
  async syncMachineHistory(machine, targetHome) {
    await this.historyReady;
    const key = machine ?? "";
    const before = Array.isArray(this.history[key]) ? this.history[key] : [];
    const seen = new Set(before.map((item) => trimSlash(item.path)));
    const added = [];

    for (const s of spaces()) {
      if ((s.machine ?? null) !== machine) continue;
      const raw = s.folder || targetHome;
      if (!raw) continue;
      const path = trimSlash(expandTilde(raw, targetHome));
      if (!seen.has(path)) {
        added.push(path);
        seen.add(path);
      }
    }

    const missing = new Set();
    if (machine === null) {
      const toCheck = [...before.map((item) => item.path), ...added];
      if (toCheck.length > 0) {
        const checks = await Promise.all(toCheck.map(async (p) => [p, await isDir(p, null)]));
        for (const [p, ok] of checks) {
          if (!ok) missing.add(p);
        }
      }
    }

    let list = Array.isArray(this.history[key]) ? [...this.history[key]] : [];
    const latestSeen = new Set(list.map((item) => trimSlash(item.path)));
    const now = Date.now();
    let changed = false;

    for (const path of added) {
      if (!latestSeen.has(path)) {
        list = addHistory(list, path, now);
        latestSeen.add(path);
        changed = true;
      }
    }

    if (missing.size > 0) {
      const pruned = pruneHistory(list, (p) => !missing.has(p));
      if (pruned.length !== list.length) {
        list = pruned;
        changed = true;
      }
    }

    if (changed) {
      this.history = { ...this.history, [key]: list };
      if (this.canSaveHistory) {
        await saveHistory(this.history);
      }
    }
  }

  syncForInput(cx) {
    const parsed = parseInput(this.text, this.machines);

    if (parsed.machine !== this.activeMachine) {
      const nextMachine = parsed.machine;
      this.activeMachine = nextMachine;
      this.machineLoading = true;
      this.browseDir = null;
      this.browseNames = [];
      const seq = ++this.machineSeq;

      cx.spawn(async (cx) => {
        const targetHome = await machineHome(nextMachine);
        if (this.machineSeq !== seq) return;
        this.curHome = targetHome;
        this.machineLoading = false;
        this.ensureBrowseDirs(cx);
        cx.notify();
        await this.syncMachineHistory(nextMachine, targetHome);
        cx.notify();
      });
      return;
    }

    if (!this.machineLoading) {
      this.ensureBrowseDirs(cx);
    }
  }

  ensureBrowseDirs(cx) {
    const parsed = parseInput(this.text, this.machines);
    if (parsed.mode !== "browse" || !parsed.dir) return;

    const expanded = expandTilde(parsed.dir, this.curHome);
    const dirKey = `${this.activeMachine ?? ""}\0${expanded}`;
    if (dirKey === this.browseDir) return;

    this.browseDir = dirKey;
    this.browseNames = [];
    const seq = ++this.browseSeq;
    const machine = this.activeMachine;

    cx.spawn(async (cx) => {
      const names = await listDirs(expanded, machine);
      if (this.browseSeq !== seq) return;
      this.browseNames = names;
      cx.notify();
    });
  }

  rows() {
    if (this.machineLoading) return [];
    const parsed = parseInput(this.text, this.machines);
    const prefix = parsed.machine ? `${parsed.machine}:` : "";

    if (parsed.mode === "browse") {
      return browseRows(this.browseNames, parsed.dir ?? "~/", parsed.partial).map((p) => ({
        kind: "path",
        label: p,
        value: `${prefix}${p}`,
      }));
    }

    const mRows = machineRows(this.machines, this.text).map((m) => ({
      kind: "machine",
      label: m,
      value: m,
    }));
    const key = parsed.machine ?? "";
    const history = Array.isArray(this.history[key]) ? this.history[key] : [];
    const ranked = rankCandidates({ history, query: parsed.rest });
    const pRows = ranked.map((p) => {
      const label = tildify(p, this.curHome);
      return {
        kind: "path",
        label,
        value: `${prefix}${label}`,
      };
    });
    // 別のコンピューターをつなぐ窓は herdr 同梱の machine-add mod を開く (ssh の Host、hc machine add、
    // パスワードやホスト鍵が要るときの案内まで、そちらが受け持つ)
    const aRows =
      !parsed.machine && fuzzyScore(this.text, ADD_MACHINE) !== null
        ? [{ kind: "add-machine", label: ADD_MACHINE, value: "" }]
        : [];
    return [...mRows, ...pRows, ...aRows];
  }

  pickRow(row, cx) {
    if (!row) return;
    if (row.kind === "add-machine") {
      this.dismiss();
      openOverlay({ mod: "machine-add", kind: "dialog", width: 560 });
      return;
    }
    this.at = null;
    this.error = null;
    this.text = row.value;
    this.input.set_value(row.value);
    try {
      this.input.set_selected_range({ start: row.value.length, end: row.value.length });
    } catch {
      // カーソル移動に対応しない場合はそのまま続行する
    }
    this.input.focus();
    this.syncForInput(cx);
    cx.notify();
  }

  // Tab: 選んだ候補で入力欄を埋める
  complete(cx) {
    if (this.at === null) return;
    this.pickRow(this.rows()[this.at], cx);
  }

  // Enter: 選んだ候補があればそのフォルダを、無ければ入力欄のフォルダを space で開く。
  // コンピューターの候補 (`名前:`) はフォルダではないので、入力欄を埋めるだけにする
  submit(cx) {
    const row = this.at !== null ? this.rows()[this.at] : null;
    if (row?.kind === "machine" || row?.kind === "add-machine") {
      this.pickRow(row, cx);
      return;
    }
    this.open(row ? row.value : this.text, cx);
  }

  open(text, cx) {
    if (this.submitting || this.machineLoading) return;
    const parsed = parseInput(text, this.machines);
    const raw = parsed.rest.trim();
    const machine = parsed.machine;
    const targetHome = this.curHome;
    const expanded = expandTilde(raw, targetHome);
    if (!raw || !expanded.startsWith("/")) {
      this.error = "Enter a folder path or pick one from the list";
      cx.notify();
      return;
    }

    const path = trimSlash(expanded);
    this.submitting = true;
    this.error = null;

    cx.spawn(async (cx) => {
      let ok = false;
      try {
        ok = await isDir(path, machine);
      } catch {
        ok = false;
      }
      if (!ok) {
        this.error = `No such folder: ${path}`;
        this.submitting = false;
        cx.notify();
        return;
      }

      try {
        await this.historyReady;
        if (this.canSaveHistory) {
          const key = machine ?? "";
          const prev = Array.isArray(this.history[key]) ? this.history[key] : [];
          this.history = { ...this.history, [key]: addHistory(prev, path, Date.now()) };
          await saveHistory(this.history);
        }

        // 窓を閉じてから space を開く。開いた直後にほかの mod (workbench-side など) が走らせる exec が、
        // 窓を閉じる瞬間に重なると herdr に捨てられ、成功も失敗も時間切れも返さない (herdr-app 0.1.18)
        const existingId = findSpace(spaces(), path, machine, targetHome);
        this.dismiss();
        if (existingId) {
          run("space.select", { id: existingId });
        } else {
          run("space.new", { folder: newSpaceFolder(path, targetHome), machine: machine ?? "" });
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        this.error = reason ? `Could not open the space: ${reason}` : "Could not open the space";
        this.submitting = false;
        cx.notify();
      }
    });
  }

  render() {
    const t = theme();
    const rows = this.rows();
    if (this.at !== null && (rows.length === 0 || this.at >= rows.length)) {
      this.at = rows.length > 0 ? rows.length - 1 : null;
    }

    const total = rows.length * ROW_H;
    const height = Math.min(MAX_LIST_H, this.listHeight ?? MAX_LIST_H);
    const fixed = total > height;
    const maxScroll = Math.max(0, total - height);
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));

    if (this.at !== null) {
      const top = this.at * ROW_H;
      if (top < this.scroll) this.scroll = top;
      if (top + ROW_H > this.scroll + height) this.scroll = top + ROW_H - height;
    }

    const place = (el, i) =>
      fixed
        ? el
            .absolute()
            .left(0)
            .right(0)
            .top(i * ROW_H - this.scroll)
            .bottom(height - (i * ROW_H + ROW_H - this.scroll))
        : el;
    const visible = (i) => !fixed || (i * ROW_H + ROW_H > this.scroll && i * ROW_H < this.scroll + height);

    const renderRow = (r, i) => {
      const on = i === this.at;
      const icon = r.kind === "folder" || r.kind === "path" ? ICON_FOLDER : ICON_MACHINE;
      return h_flex()
        .id(`sp-row-${i}`)
        .mx(4)
        .px(10)
        .h(ROW_H)
        .rounded(7)
        .gap(10)
        .items_center()
        .cursor_pointer()
        .when(on, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.pickRow(r, cx))
        .child(div().w(18).flex_none().text_size(14).text_color(t.dim).child(icon))
        .child(div().flex_1().truncate().text_color(t.foreground).child(r.label));
    };

    return v_flex()
      .id("space-picker")
      .key_context(KEY_CONTEXT)
      .track_focus(this.handle)
      .on_action(ACTION_COMPLETE, (_e, cx) => this.complete(cx))
      .w_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .font_family(FONT)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") {
          this.dismiss();
          cx.stop_propagation();
          return;
        }
        if (k === "down" || (k === "n" && e.modifiers.control && !e.modifiers.alt && !e.modifiers.platform)) {
          this.at = nextSelection(this.at, "down", rows.length);
        } else if (k === "up" || (k === "p" && e.modifiers.control && !e.modifiers.alt && !e.modifiers.platform)) {
          this.at = nextSelection(this.at, "up", rows.length);
        } else {
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("New space"))
          .child(
            div()
              .id("sp-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => this.dismiss())
              .child("Esc"),
          ),
      )
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(10)
          .gap(8)
          .items_center()
          .rounded(9)
          .border_1()
          .border_color(t.accent)
          .bg(t.background)
          .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .when(this.error, (el) =>
        el.child(div().px(4).text_size(12).text_color(t.ansi1 ?? t.blocked).child(this.error)),
      )
      .child(
        v_flex()
          .id("sp-list")
          .on_size_change((size, cx) => {
            this.listHeight = size.height / (Number(settings().zoom) || 1);
            cx.notify();
          })
          .h(Math.min(MAX_LIST_H, total))
          .min_h(0)
          .mb(6)
          .when(fixed, (el) =>
            el.overflow_hidden().on_scroll_wheel((e, cx) => {
              this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll));
              if (this.at !== null) {
                while (this.at < rows.length - 1 && this.at * ROW_H < this.scroll) this.at++;
                while (this.at > 0 && this.at * ROW_H + ROW_H > this.scroll + height) this.at--;
              }
              cx.notify();
            }),
          )
          .children(rows.map((r, i) => (visible(i) ? place(renderRow(r, i), i) : null)).filter(Boolean)),
      );
  }
}
