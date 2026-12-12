// space の枠 (spaces.js) のうち、workbench で足した判断。herdr に依存しない (node --test で確かめる)。

function gitInfo(g) {
  if (!g) return null;
  return {
    branch: g.branch || "detached",
    ahead: g.ahead ?? 0,
    behind: g.behind ?? 0,
  };
}

function rowsForMachine(list) {
  const out = [];
  let parentId = null;
  for (const item of list) {
    const git = gitInfo(item.g);
    if (item.tree && parentId != null) {
      out.push({
        kind: "worktree",
        spaceId: item.id,
        parentId,
        name: item.name,
        branch: git?.branch ?? "detached",
        ahead: git?.ahead ?? 0,
        behind: git?.behind ?? 0,
        active: Boolean(item.active),
      });
    } else {
      parentId = item.id;
      out.push({
        kind: "space",
        spaceId: item.id,
        name: item.name,
        machine: item.machine ?? null,
        active: Boolean(item.active),
        git,
      });
    }
  }
  return out;
}

// OrderedSpace[] とコンピューター一覧から、描画する行の配列を組み立てる。
// 別のコンピューターがあるときだけ見出しを出す。
export function buildSpaceRows(ordered, machines = []) {
  const remote = [
    ...new Set([
      ...ordered.map((x) => x.machine).filter(Boolean),
      ...machines.map((m) => m.name).filter(Boolean),
    ]),
  ].sort();
  if (remote.length === 0) return rowsForMachine(ordered);

  const connectedByName = new Map(machines.map((m) => [m.name, Boolean(m.connected)]));
  const out = [];
  for (const m of [null, ...remote]) {
    out.push({
      kind: "machine",
      machine: m,
      connected: m === null ? true : Boolean(connectedByName.get(m)),
    });
    const mine = ordered.filter((x) => (x.machine ?? null) === m);
    out.push(...rowsForMachine(mine));
  }
  return out;
}

// 次 / 前の space の id (space と worktree の行に止まり、端で回る)。
export function stepSpace(rows, dir) {
  const selectable = rows.filter((r) => r.kind === "space" || r.kind === "worktree");
  if (selectable.length === 0) return null;
  const idx = selectable.findIndex((r) => r.active);
  if (idx === -1) return dir === 1 ? selectable[0].spaceId : selectable.at(-1).spaceId;
  return selectable[(idx + dir + selectable.length) % selectable.length].spaceId;
}

// space.move の引数 ({ id, index })。index は herdrOrder の 1 始まり。
// 元の space は worktree ごと隣のまとまりを越える。worktree と別のコンピューターの space では何もしない。コンピューターを越えない。
export function moveSpace(rows, herdrOrder, dir) {
  const cur = rows.find((r) => (r.kind === "space" || r.kind === "worktree") && r.active);
  if (!cur || cur.kind !== "space") return null;

  const machine = cur.machine ?? null;
  if (machine !== null) return null;
  const groups = [];
  for (const r of rows) {
    if (r.kind === "space" && (r.machine ?? null) === machine) {
      groups.push({ id: r.spaceId, members: [r.spaceId] });
    } else if (r.kind === "worktree" && groups.length > 0 && groups.at(-1).id === r.parentId) {
      groups.at(-1).members.push(r.spaceId);
    }
  }
  const gIdx = groups.findIndex((g) => g.id === cur.spaceId);
  if (gIdx === -1) return null;

  const orderIndex = new Map(herdrOrder.map((s, i) => [s.id, i + 1]));
  const targetGIdx = (gIdx + dir + groups.length) % groups.length;
  if (targetGIdx === gIdx) {
    const idx = orderIndex.get(cur.spaceId);
    return idx == null ? null : { id: cur.spaceId, index: idx };
  }

  const indices = groups[targetGIdx].members.map((id) => orderIndex.get(id)).filter((i) => i != null);
  if (indices.length === 0) return null;
  const index = targetGIdx > gIdx ? Math.max(...indices) : Math.min(...indices);
  return { id: cur.spaceId, index };
}

// space の git の情報。今の場所 (key) をまだ読んでいなければ、その space で前に出したもの (previous) を出し続ける
// (cd や yazi の移動で場所が変わるたびに branch の行が消えないように。Issue #215)。
// 読んだ結果が null (git の外) なら null
export function gitFor(known, key, previous) {
  return key in known ? known[key] : (previous ?? null);
}

export function agentsShown(agentCount) {
  return agentCount > 0;
}
