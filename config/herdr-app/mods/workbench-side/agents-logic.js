// workbench-side のエージェントの枠の一覧の組み立て。herdr に依存しない (node --test で確かめる)。
import { STATUS, STATUS_ORDER, formatDuration, isRemoteAddress, mostUrgent } from "./ui.js";

// 輪と札の両方で使う。別のコンピューターの端末のセッションは引かない
export function contextFor(address, sessions) {
  if (isRemoteAddress(address)) return null;
  return sessions[address] ?? null;
}

// エージェントではないのに OSC 7501 で状態を報告するプログラムの app (mole はメニューと掃除の状態を送る。
// Issue #193)。agents() はこれらも含むので、一覧、移動、枠の表示の判断の前に除く
const NOT_AGENT_APPS = new Set(["mole"]);

export const realAgents = (list) => list.filter((a) => !NOT_AGENT_APPS.has(a.app));

// peer (config/claude/peer) が起動する子の端末の名前 (peer work は `agy-<役>-<id>`、peer ask は `agy-<id>`、`claude-<id>`)。
// 子は状態の報告を始めると agents() に入り、子のエージェントの行になる
const PEER_CHILD_NAME = /^(?:agy|claude)-/;

// 補助の行に出す peer の子の名前。`agy-<役>-<id>` (peer work) は役だけ (`implement` / `review`。agy であることはアイコンで分かる)、
// `agy-<id>` と `claude-<id>` (peer ask) は `agy` / `claude`。ほかの名前はそのまま (Issue #211)
export function peerChildLabel(name) {
  const work = /^agy-(implement|review)-[0-9a-f]+$/.exec(name ?? "");
  if (work) return work[1];
  const ask = /^(agy|claude)-[0-9a-f]+$/.exec(name ?? "");
  return ask ? ask[1] : name;
}

// エージェントごとのサブエージェント。そのエージェントが hc run で起動して動いている端末
// (parent がそのエージェント。エージェント自身は除く)。Claude Code の Task のサブエージェントは
// 入力欄の下に Claude Code が出すので、ここには出さない (Issue #186)。
// peer の子は、状態の報告を始めるまで端末の名前の行で出てしまうので、出さない (Issue #187)
export function collectSubagents(liveAgents, terminals) {
  const agentAddrs = new Set(liveAgents.map((a) => a.address));
  const out = {};
  for (const agent of liveAgents) {
    const list = [];
    for (const t of terminals) {
      if (t.parent !== agent.address || t.state !== "live" || agentAddrs.has(t.address)) continue;
      if (PEER_CHILD_NAME.test(t.name ?? "")) continue;
      list.push({ id: t.address, type: t.name ?? t.argv?.[0] ?? t.address });
    }
    if (list.length > 0) out[agent.address] = list;
  }
  return out;
}

// 状態が変わった時刻を覚える
export function trackAgentTimes(prev, agents, now, fallback) {
  const next = {};
  for (const { address, status } of agents) {
    const old = prev[address];
    if (!old) {
      next[address] = { status, since: fallback[address]?.since ?? now };
    } else if (old.status === status) {
      next[address] = old;
    } else {
      next[address] = { status, since: now };
    }
  }
  return next;
}

export function agentTime(rec, now) {
  if (!rec) return null;
  return formatDuration(Math.max(0, now - rec.since));
}

// 出している時間の文字 (分・時間・日の単位) が次に変わるまでの ms。最小 1000
export function nextTick(recs, now) {
  let best = null;
  for (const rec of Object.values(recs)) {
    const elapsed = Math.max(0, now - rec.since);
    const step = elapsed < 3_600_000 ? 60_000 : elapsed < 86_400_000 ? 3_600_000 : 86_400_000;
    const wait = Math.max(1000, step - (elapsed % step));
    if (best === null || wait < best) best = wait;
  }
  return best;
}

const cleanTitle = (s) =>
  (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

export function agentTitle(agent) {
  const live = cleanTitle(agent.title);
  // cleanTitle() は先頭の ~ や / も落とすため、パスの判定は記号だけ落とした元の題で行う
  const path = /^[~/]|^[A-Za-z]:\\/.test((agent.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling =
    live &&
    live !== agent.address &&
    live !== agent.program?.name &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== agent.program?.key;
  return telling ? live : null;
}

const machineOf = (address) => (isRemoteAddress(address) ? String(address).split("/")[0] : null);

// spaceNames: space の ID → 出す名前 (ui.js の spaceLabel)
const agentLabel = (agent, spaceNames) => spaceNames[agent.space] || agent.space_name || agent.program?.name || agent.tab_name;

const agentRow = (agent, depth, spaceNames, extra = {}) => ({
  key: `agent:${agent.address}`,
  kind: "agent",
  depth,
  label: agentLabel(agent, spaceNames),
  title: agentTitle(agent),
  machine: machineOf(agent.address),
  program: agent.program ?? null,
  status: agent.status,
  address: agent.address,
  tabId: agent.tab,
  ...extra,
});

const subRow = (agent, sub, depth, status) => ({
  key: `sub:${agent.address}:${sub.id}`,
  kind: "sub",
  depth,
  label: sub.type,
  status,
  address: agent.address,
});

// 端末の parent が生きているエージェントのときだけ親の address を返す。別のコンピューターの端末は null
export function parentOf(address, agents, terminals = []) {
  if (isRemoteAddress(address)) return null;
  const term = terminals.find((t) => t.address === address && t.state === "live");
  const parent = term?.parent ?? null;
  if (!parent || isRemoteAddress(parent)) return null;
  return agents.some((a) => a.address === parent) ? parent : null;
}

// 親を外から内の順で返す。循環する parent は親なしとして扱う
function ancestorsOf(address, agents, terminals) {
  const byAddr = new Map(agents.map((a) => [a.address, a]));
  const seen = new Set([address]);
  const chain = [];
  let cur = address;
  for (;;) {
    const parent = parentOf(cur, agents, terminals);
    if (parent == null) break;
    if (seen.has(parent)) return [];
    seen.add(parent);
    chain.push(byAddr.get(parent));
    cur = parent;
  }
  chain.reverse();
  return chain;
}

const compareBySince = (times) => (a, b) => {
  const sa = times[a.address]?.since;
  const sb = times[b.address]?.since;
  if (sa == null && sb == null) return 0;
  if (sa == null) return 1;
  if (sb == null) return -1;
  return sa - sb;
};

// 親を持たないエージェントの address → まとまりの状態。自分と子孫 (子のエージェント) のうち、
// STATUS_ORDER で一番前の状態 (親が idle でも子が working なら working)
export function groupStatuses(agents, terminals = []) {
  const byRoot = new Map();
  for (const agent of agents) {
    const root = ancestorsOf(agent.address, agents, terminals)[0]?.address ?? agent.address;
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(agent.status);
  }
  const out = new Map();
  for (const [root, statuses] of byRoot) out.set(root, mostUrgent(statuses));
  return out;
}

// 作業状態で並べる。STATUS_ORDER の順にまとまり、エージェントのいないまとまりは出さない。
// 親を持つエージェントは親の行の下に字下げで並べ、見出しと数には入れない。
// 親のまとまりは groupStatuses で決める (親の行の印は親自身の状態)。
// まとまりの中は since の古い順 (無いものは後ろ、同じなら今の順)
export function buildGroups({ agents, terminals = [], subagents, collapsed, times = {}, spaceNames = {} }) {
  const roots = [];
  const childrenByParent = new Map();
  for (const agent of agents) {
    const chain = ancestorsOf(agent.address, agents, terminals);
    if (chain.length === 0) {
      roots.push(agent);
    } else {
      const parentAddr = chain.at(-1).address;
      if (!childrenByParent.has(parentAddr)) childrenByParent.set(parentAddr, []);
      childrenByParent.get(parentAddr).push(agent);
    }
  }
  const rows = [];
  const emit = (agent, depth) => {
    const kids = childrenByParent.get(agent.address) ?? [];
    const subs = subagents[agent.address] ?? [];
    const open = !collapsed.has(`agent:${agent.address}`);
    rows.push(
      agentRow(agent, depth, spaceNames, {
        spaceId: agent.space,
        hasChildren: kids.length > 0 || subs.length > 0,
        open,
      }),
    );
    if (!open) return;
    for (const kid of kids) emit(kid, depth + 1);
    for (const sub of subs) rows.push(subRow(agent, sub, depth + 1, agent.status));
  };
  const groupOf = groupStatuses(agents, terminals);
  for (const status of STATUS_ORDER) {
    const list = roots.filter((a) => groupOf.get(a.address) === status).sort(compareBySince(times));
    if (list.length === 0) continue;
    const open = !collapsed.has(`group:${status}`);
    rows.push({ key: `group:${status}`, kind: "group", depth: 0, label: STATUS[status].label, status, count: list.length, open });
    if (!open) continue;
    for (const agent of list) emit(agent, 1);
  }
  return rows;
}

// そのまとまり (groupStatuses) の親を持たないエージェントのうち、since が一番古いものの address。
// 子のエージェントは飛ばす。記録の無いものは後ろ、いなければ null
export function oldestWith(agents, times, status, terminals = []) {
  const groupOf = groupStatuses(agents, terminals);
  const list = agents.filter((a) => groupOf.get(a.address) === status).sort(compareBySince(times ?? {}));
  return list[0]?.address ?? null;
}

// focus している端末のエージェントの行 (濃く出す)。サブエージェントは親のエージェントに従う。
// focus は herdr の focused() ({ space, tab, pane, terminal } か null)
export function isFocusRow(row, focus) {
  if (!focus) return false;
  if (row.kind === "agent" || row.kind === "sub") return focus.terminal != null && row.address === focus.terminal;
  return false;
}

// 補助の行の木の線の矩形 ({ left, top, width, height }、行の左上からの px)。Issue #211。
// lines は buildHelpers の段ごとの記号 ("│"、"├"、"└"、"")。段 i の縦の線は、その段の親のアイコンの中心の真下を通る。
// 親のエージェント (段 0) のアイコンは幅 icon の輪の中央、補助の行 (段 1 から) のアイコンは幅 glyph の絵で、
// 左端を親の名前の書き出し (padLeft + i * indent) に揃える。"├" と "│" は行の高さいっぱい、"└" は上半分で、
// "├" と "└" は横の線を子のアイコンの gap 手前まで引く。角は直角。
// hasKids のときは、この行のアイコンの gap 下から行の下端まで、孫への縦の線を引く
export function treeSegments(lines, hasKids, { padLeft, indent, icon, glyph, row, stroke, gap }) {
  const half = stroke / 2;
  const out = [];
  lines.forEach((line, i) => {
    if (!line) return;
    const x = padLeft + i * indent + (i === 0 ? icon : glyph) / 2 - half;
    out.push({ left: x, top: 0, width: stroke, height: line === "└" ? row / 2 + half : row });
    if (line !== "│") out.push({ left: x, top: row / 2 - half, width: padLeft + (i + 1) * indent - gap - x, height: stroke });
  });
  if (hasKids) out.push(stemBelowIcon(padLeft + lines.length * indent, { icon: glyph, row, stroke, gap }));
  return out;
}

// アイコン (left から幅 icon、1 段目の中央) の gap 下から行の下端までの縦の線。gap は横の線と子のアイコンの間と同じ余白。
// 行の下端は呼ぶ側が bottom(0) で決める
export function stemBelowIcon(left, { icon, row, stroke, gap }) {
  return { left: left + icon / 2 - stroke / 2, top: row / 2 + icon / 2 + gap, width: stroke, height: null };
}

// 表に出る親のエージェント (depth 1) の address を上から。閉じた見出しの下のものは buildGroups が出さない
export const topAgentOrder = (rows) => rows.filter((r) => r.kind === "agent" && r.depth === 1).map((r) => r.address);

export const agentOrder = (rows) => rows.filter((r) => r.kind === "agent").map((r) => r.address);

// 親エージェントの補助エージェントを畳むか。blocked の子が 1 つでもあれば強制的に開く
export function isHelpersFolded(kids, choice, defaultFolded) {
  if (kids.some((k) => k.status === "blocked")) return false;
  return Boolean(choice ?? defaultFolded);
}

// 畳んだ親エージェントの子を除いた agent の address 一覧。
// foldedParents: 補助エージェントを畳んでいる親 (depth 1) の address の Set
export function visibleAgentOrder(rows, foldedParents = new Set()) {
  const out = [];
  let skip = false;
  for (const r of rows) {
    if (r.kind === "group") {
      skip = false;
    } else if (r.kind === "agent") {
      if (r.depth === 1) {
        skip = foldedParents.has(r.address);
        out.push(r.address);
      } else if (!skip) {
        out.push(r.address);
      }
    }
  }
  return out;
}

function stepInList(list, idx, dir) {
  if (list.length === 0) return null;
  if (idx === -1) return dir === 1 ? list[0] : list.at(-1);
  return list[(idx + dir + list.length) % list.length];
}

// まとまりの行から実際に描いている agent だけを数えて次 / 前の address を返す
export function stepAgent(groups, focus, dir, foldedParents = new Set()) {
  const addrs = visibleAgentOrder(groups, foldedParents);
  return stepInList(addrs, focus?.terminal != null ? addrs.indexOf(focus.terminal) : -1, dir);
}

// 次 / 前のまとまりの先頭エージェント (depth 1) の address
export function stepGroup(groups, focus, dir) {
  const buckets = [];
  for (const row of groups) {
    if (row.kind === "group") {
      buckets.push({ first: null, members: [] });
    } else if (row.kind === "agent" && buckets.length > 0) {
      const cur = buckets.at(-1);
      cur.members.push(row.address);
      if (row.depth === 1 && cur.first == null) cur.first = row.address;
    }
  }
  const nonEmpty = buckets.filter((b) => b.first != null);
  const idx = focus?.terminal != null ? nonEmpty.findIndex((b) => b.members.includes(focus.terminal)) : -1;
  return stepInList(nonEmpty, idx, dir)?.first ?? null;
}

// focus 中のエージェントを含む、閉じうるまとまりと親の鍵 (外から内の順)
export function focusContainers({ agents = [], terminals = [], focus }) {
  if (!focus || focus.terminal == null) return [];
  const agent = agents.find((a) => a.address === focus.terminal);
  if (!agent) return [];
  const chain = ancestorsOf(agent.address, agents, terminals);
  const top = chain[0] ?? agent;
  const status = groupStatuses(agents, terminals).get(top.address);
  if (!status) return [];
  return [`group:${status}`, ...chain.map((a) => `agent:${a.address}`)];
}

// 入力待ちか完了の子のエージェントを含む、閉じうるまとまりと親の鍵 (外から内の順、重複なし)
export function attentionContainers({ agents = [], terminals = [] }) {
  const keys = new Set();
  const groupOf = groupStatuses(agents, terminals);
  for (const agent of agents) {
    if (agent.status !== "blocked" && agent.status !== "done") continue;
    const chain = ancestorsOf(agent.address, agents, terminals);
    if (chain.length === 0) continue;
    const status = groupOf.get(chain[0].address);
    if (status) keys.add(`group:${status}`);
    for (const parent of chain) keys.add(`agent:${parent.address}`);
  }
  return [...keys];
}

// collapsed を写し、held に無い containers の鍵を開いた状態にする
export function effectiveCollapsed(collapsed, containers, held = new Set()) {
  const next = new Set(collapsed);
  for (const key of containers) if (!held.has(key)) next.delete(key);
  return next;
}

// containers に無い鍵を held から捨てる
export function pruneHeld(held, containers) {
  const active = new Set(containers);
  const next = new Set();
  for (const key of held) {
    if (active.has(key)) next.add(key);
  }
  return next;
}

// ハイライトする行の鍵。表に出ている focus のエージェントの行、無ければ containers を内から外へ
export function highlightKey(rows, focus, containers = []) {
  if (!focus) return null;
  const leaf = rows.find((r) => r.kind === "agent" && isFocusRow(r, focus));
  if (leaf) return leaf.key;
  for (let i = containers.length - 1; i >= 0; i--) {
    if (rows.some((r) => r.key === containers[i])) return containers[i];
  }
  return null;
}

// 表に出ている行数から枠の高さ (px) を決める。0 行でも下限 (min) を保つ
export function fitHeight(lines, { row, min, max }) {
  return Math.min(max, Math.max(min, lines * row));
}
