// herdr アプリの mod が共有する、記号、色、寸法、整形の部品。herdr に依存しない。
// 正本は config/herdr-app/shared/ui.js。mod は自分のフォルダの外を import できないので、
// 使う mod のフォルダに cp で写す (shared.test.js が、写しが正本と同じことを確かめる)。

export const GLYPH = {
  space: "\u{f0a73}",
  yazi: "\u{f01e5}",
  shell: "\u{e795}", // nf-dev-terminal
  chevronRight: "\u{f0142}",
};

// WezTerm の process_icons から。yazi だけ md_duck
export const PROCESS_ICONS = {
  git: "\u{e702}",
  lazygit: "\u{e702}",
  gh: "\u{e702}",
  "gh-dash": "\u{e702}",
  lua: "\u{e620}",
  nvim: "\u{e62b}",
  vim: "\u{e62b}",
  python: "\u{e73c}",
  python3: "\u{e73c}",
  ssh: "\u{f233}",
  yazi: GLYPH.yazi,
};

export const STATUS = {
  blocked: { glyph: "\u{f0028}", color: "peach", label: "Waiting" },
  done: { glyph: "\u{f05e0}", color: "green", label: "Done" },
  working: { glyph: "\u{f07c3}", color: "blue", label: "Working" },
  idle: { glyph: "\u{f0376}", color: "overlay1", label: "Idle" },
};
export const STATUS_ORDER = ["blocked", "done", "working", "idle"];

// 記号の見た目の幅 (px)。記号は送り幅 (8.4px) より広く、左端から右へはみ出して描かれるので、
// 送り幅のまま中央に寄せると右にずれる。この幅の箱に入れてから寄せる。フォント (Moralerspace Neon HW) で描いて測った値
// (space は spaceGlyphSize=18px、shell は shellGlyphSize=18.5px、その他は glyphSize=16px の実寸)
export const GLYPH_INK = {
  [GLYPH.space]: 13.4,
  [GLYPH.shell]: 13.4,
  [GLYPH.yazi]: 13.3,
  [PROCESS_ICONS.git]: 12.7,
  [PROCESS_ICONS.lua]: 14,
  [PROCESS_ICONS.nvim]: 14,
  [PROCESS_ICONS.python]: 12.1,
  [PROCESS_ICONS.ssh]: 14.8,
  [STATUS.blocked.glyph]: 13.3,
  [STATUS.done.glyph]: 13.3,
  [STATUS.working.glyph]: 13.3,
  [STATUS.idle.glyph]: 13.3,
};

// Catppuccin Macchiato
export const PALETTE = {
  rosewater: "#f4dbd6",
  flamingo: "#f0c6c6",
  pink: "#f5bde6",
  mauve: "#c6a0f6",
  red: "#ed8796",
  maroon: "#ee99a0",
  peach: "#f5a97f",
  yellow: "#eed49f",
  green: "#a6da95",
  teal: "#8bd5ca",
  sky: "#91d7e3",
  sapphire: "#7dc4e4",
  blue: "#8aadf4",
  lavender: "#b7bdf8",
  text: "#cad3f5",
  subtext0: "#a5adcb",
  overlay2: "#939ab7",
  overlay1: "#8087a2",
  overlay0: "#6e738d",
  surface2: "#5b6078",
  surface1: "#494d64",
  surface0: "#363a4f",
  crust: "#181926",
};

// 文字の濃さ。名前 (space、タブ、pane、エージェント、worktree の branch) は name、付け足しの情報 (effort、時間、数、
// space の branch と ↑↓、machine) は extra、記号は overlay1。focus している pane とそれを含むタブと space、
// 選んでいる行は on、ほかは off。例外は意味で色が決まるもの (状態、使用率、閉じた補助エージェントの数の状態の色) だけ
export const TONE = {
  on: { name: PALETTE.text, extra: PALETTE.subtext0 },
  off: { name: PALETTE.subtext0, extra: PALETTE.overlay1 },
};
export const tone = (on) => (on ? TONE.on : TONE.off);
// 色を保ったまま透かして暗くする (#rrggbb → #rrggbbaa)。off のときの意味で色が決まる文字
export const dim = (color) => `${color}99`;
// 意味で色が決まる文字 (コンテキストの残り) は、off のときだけ dim
export const toneColor = (color, on) => (on || !color ? color : dim(color));

export const METRICS = {
  fontSize: 13, // 名前 (space、tab、agent) の文字
  smallFontSize: 11.5, // 補助の文字 (branch、machine、経過時間、見出し、案内)
  cell: 6.9,
  glyphSize: 16,
  spaceGlyphSize: 18,
  shellGlyphSize: 18.5, // nf-dev-terminal は 16px だと他の記号より一回り小さいので、見た目の大きさ (13.4px 四方) を揃える
  defaultGlyphInk: 13.3,
  indentCells: 2,
  gapCells: 0.7,
  row: 24, // spaces と agents の 1 行の高さ。resize-mode の ROW と同じ値
  padLeft: 10,
  glyphCol: 20,
  ring: 16,
  statusSize: 7, // 状態の丸 (machine の接続、agent の状態) の直径
  // 行の右端のマーク (状態の丸、接続の丸、まとまりの開閉の矢印) の枠の幅。矢印の大きさと同じ。
  // 左の記号は枠 (16) の中で約 1.3 内側に描かれる。右の枠を 16 にすると丸が 4.5 内側になって左に寄って見えるので、狭くする
  markSlot: 12,
  chevron: 12, // 開閉の矢印 (› と ⌄) の大きさ
  ringStroke: 1.5,
  agentIcon: 9,
  claudeIcon: 10,
};

// 行の中の間隔の段階 (px)。小さな部品の中は xs、付け足し (時間、数、branch の ↑↓) どうしは sm、記号と名前の間は md
export const SPACE = { xs: 2, sm: 4, md: 8 };
// 行の左の余白から名前の文字までの幅 (記号の枠 + md)。spaces、tabs、agents、machine の見出しの名前と、
// 2 段目 (branch、エージェントの題) は、すべてここから始める
export const TEXT_INDENT = METRICS.ring + SPACE.md;

export const cells = (n) => n * METRICS.cell;

// 枠の見出しとタブの行の記号の文字の大きさ
export const glyphSizeOf = (icon) => (icon === GLYPH.shell ? METRICS.shellGlyphSize : METRICS.glyphSize);

const CLAUDE_MODEL = /\b(claude|opus|sonnet|haiku)\b/i;

function isAgyProgram(program) {
  const key = program?.key ?? "";
  const name = String(program?.name ?? "").toLowerCase();
  return key === "agy" || key === "antigravity" || name === "agy" || name === "antigravity" || program?.icon === "icons/antigravity.svg";
}

// エージェントのアイコン。usage と同じ SVG を使う (claude は横長なので一回り大きく、agy で Claude 系のモデルは青)
export function agentIconSpec(program, model = null) {
  const key = program?.key ?? "";
  if (key === "claude" || program?.icon === "icons/claude.svg") {
    return { src: "icons/claude.svg", tint: false, color: null, size: METRICS.claudeIcon };
  }
  if (isAgyProgram(program)) {
    if (typeof model === "string" && CLAUDE_MODEL.test(model)) {
      return { src: "icons/claude.svg", tint: true, color: PALETTE.blue, size: METRICS.claudeIcon };
    }
    return { src: "icons/antigravity.svg", tint: false, color: null, size: METRICS.agentIcon };
  }
  if (program?.icon) {
    return { src: program.icon, tint: Boolean(program.tint), color: program.color ?? null, size: METRICS.agentIcon };
  }
  return null;
}

export function mostUrgent(statuses) {
  for (const s of STATUS_ORDER) if (statuses.includes(s)) return s;
  return null;
}

// 自動の要約が走る上限 (agy は AGY_CLI_AUTO_COMPACT_OVERRIDE=500K、Claude Code は autoCompactWindow=533000 で実効 500K)
const COMPACT_LIMIT = 500_000;

function effectiveLimit(context) {
  if (!context || !(context.size > 0)) return null;
  return Math.min(context.size, COMPACT_LIMIT);
}

export function contextPercent(context) {
  const limit = effectiveLimit(context);
  if (limit == null) return null;
  return (context.used / limit) * 100;
}

export function contextColor(pct) {
  if (pct >= 80) return PALETTE.red;
  if (pct >= 50) return PALETTE.peach;
  return PALETTE.green;
}

// 自動の要約 (上限 500K) までに残るトークン数
export function tokensToCompact(context) {
  const limit = effectiveLimit(context);
  if (limit == null) return null;
  return Math.max(0, limit - context.used);
}

export function formatTokens(n) {
  return `${(Math.floor(n / 100) / 10).toFixed(1)}K`;
}

// 秒は出さない (0m、12m、1h、2d)
export function formatDuration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

// 12 時を 0、時計回りに 1 周を 1 とする角度の円周上の点
export function ringPoint(cx, cy, r, fraction) {
  const angle = fraction * 2 * Math.PI;
  return [cx + r * Math.sin(angle), cy - r * Math.cos(angle)];
}

// 中心 (c, c)、半径 r の円の from から to まで (逆向きも可) を、1/8 周以下の 3 次ベジェ曲線に分ける
// (gpui の arc_to は半周で半径がずれ、短い弧で始点と終点の向きが傾く)
function bezierArc(c, r, from, to) {
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) * 8));
  const k = (4 / 3) * Math.tan(((to - from) * 2 * Math.PI) / steps / 4);
  const curves = [];
  for (let i = 0; i < steps; i++) {
    const f0 = from + ((to - from) * i) / steps;
    const f1 = from + ((to - from) * (i + 1)) / steps;
    const t0 = f0 * 2 * Math.PI;
    const t1 = f1 * 2 * Math.PI;
    const p0 = ringPoint(c, c, r, f0);
    const p1 = ringPoint(c, c, r, f1);
    curves.push({
      to: p1,
      c1: [p0[0] + k * r * Math.cos(t0), p0[1] + k * r * Math.sin(t0)],
      c2: [p1[0] - k * r * Math.cos(t1), p1[1] - k * r * Math.sin(t1)],
    });
  }
  return { start: ringPoint(c, c, r, from), curves };
}

// 輪の from から to まで (0 から 1)。全周は太さ stroke の線で引く中心線 (closed、r、start、curves)。
// 一部の弧は、外周を時計回り、内周を逆に回る帯の輪郭 (outer、inner) で、塗りつぶす。
// 線で引くと、太さより短い弧 (1% など) は端が中心を向かずに斜めになる
export function arcSteps(from, to, outer, stroke) {
  const a = Math.max(0, from);
  const b = Math.min(1, to);
  if (!(b - a > 0)) return null;
  const c = outer / 2;
  if (b - a >= 1) {
    const r = (outer - stroke) / 2;
    return { closed: true, r, ...bezierArc(c, r, a, b) };
  }
  return { closed: false, outer: bezierArc(c, c, a, b), inner: bezierArc(c, c - stroke, b, a) };
}

const baseName = (path) => path.replace(/\/+$/, "").split("/").pop() || path;

// 枠の見出しの、エージェント以外の 3 行 (プログラム、リポジトリの中のシェル、外のシェル)
export function paneLabel({ processName, shell, cwd, repoRoot, home }) {
  if (!shell) return { icon: Object.hasOwn(PROCESS_ICONS, processName) ? PROCESS_ICONS[processName] : GLYPH.shell, text: processName };
  const icon = GLYPH.shell;
  if (!cwd) return { icon, text: processName };
  const trim = (p) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
  const dir = trim(cwd);
  if (repoRoot) {
    const root = trim(repoRoot);
    if (dir === root) return { icon, text: baseName(root) };
    if (dir.startsWith(`${root}/`)) return { icon, text: `${baseName(root)}${dir.slice(root.length)}` };
  }
  if (dir === trim(home)) return { icon, text: "~" };
  return { icon, text: baseName(dir) };
}

// space の名前。名前を付けていない space の herdr の name は、最初の端末の今の場所で変わる
// (yazi で cd すると変わる) ので、space のフォルダ (作ったときの場所。空ならホーム) で決める
export function spaceLabel(space, home) {
  if (space.named) return space.name;
  const folder = space.folder ? (space.folder.length > 1 ? space.folder.replace(/\/+$/, "") : space.folder) : "";
  if (!folder || (!isRemoteSpace(space) && folder === home.replace(/\/+$/, ""))) return "~";
  return baseName(folder);
}

// 別のコンピューターの space は machine が null でない
export const isRemoteSpace = (space) => Boolean(space) && space.machine != null;

// 別のコンピューターの端末、タブ、枠の ID は "laptop/t1" の形
export const isRemoteAddress = (id) => String(id).includes("/");
