/**
 * 末尾のスラッシュを取り除く（ルート `/` はそのまま残す）。
 * @param {string} path
 * @returns {string}
 */
export function trimSlash(path) {
  if (path === "/") return "/";
  return path.replace(/\/+$/, "") || "/";
}

/**
 * ホームディレクトリ配下のパスを `~` 表記に短縮する。
 * @param {string} path
 * @param {string} home
 * @returns {string}
 */
export function tildify(path, home) {
  if (!home) return path;
  const h = trimSlash(home);
  if (h === "/") return path;
  if (path === h) return "~";
  if (path.startsWith(`${h}/`)) return `~${path.slice(h.length)}`;
  return path;
}

/**
 * 先頭の `~` をホームディレクトリのパスに展開する。
 * @param {string} text
 * @param {string} home
 * @returns {string}
 */
export function expandTilde(text, home) {
  if (!home) return text;
  const h = trimSlash(home);
  if (text === "~") return h;
  if (text.startsWith("~/")) return h === "/" ? text.slice(1) : `${h}${text.slice(1)}`;
  return text;
}

/**
 * 入力文字列からコンピューター指定とモード（検索 / パス閲覧）を解釈する。
 * @param {string} text
 * @param {string[]} machines
 * @returns {{ machine: string | null, rest: string, mode: "search" | "browse", dir: string | null, partial: string }}
 */
export function parseInput(text, machines = []) {
  let machine = null;
  let rest = text;
  const colon = text.indexOf(":");
  if (colon > 0) {
    const prefix = text.slice(0, colon);
    if (!prefix.includes("/") && machines.includes(prefix)) {
      machine = prefix;
      rest = text.slice(colon + 1);
    }
  }

  if (rest.startsWith("/") || rest.startsWith("~")) {
    const lastSlash = rest.lastIndexOf("/");
    if (lastSlash >= 0) {
      return {
        machine,
        rest,
        mode: "browse",
        dir: rest.slice(0, lastSlash + 1),
        partial: rest.slice(lastSlash + 1),
      };
    }
    return {
      machine,
      rest,
      mode: "browse",
      dir: "~/",
      partial: rest.slice(1),
    };
  }

  return {
    machine,
    rest,
    mode: "search",
    dir: null,
    partial: rest,
  };
}

/**
 * fzf と同様に、空白区切りの各語が順に大文字小文字を区別せず含まれるかを判定しスコアを返す。
 * 一つでも合わなければ null を返す。
 * @param {string} query
 * @param {string} text
 * @returns {number | null}
 */
export function fuzzyScore(query, text) {
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return 0;

  const lower = text.toLowerCase();
  let total = 0;

  for (const term of terms) {
    const q = term.toLowerCase();
    let ti = 0;
    let prev = -2;
    let termScore = 0;

    for (let qi = 0; qi < q.length; qi++) {
      const idx = lower.indexOf(q[qi], ti);
      if (idx === -1) return null;

      termScore += 1;
      // 連続一致の重み(+4)を区切り文字直後(+3)より大きくし、分断一致より連続一致を優先する
      if (idx === prev + 1) termScore += 4;
      if (idx > 0 && "/-_.".includes(lower[idx - 1])) termScore += 3;

      prev = idx;
      ti = idx + 1;
    }

    total += termScore;
  }

  return total - text.length / 100;
}

/**
 * 履歴を重複排除し、クエリに合う候補を順位付けして返す。
 * @param {{ history?: { path: string, at: number }[], query?: string }} params
 * @returns {string[]}
 */
export function rankCandidates({ history = [], query = "" }) {
  const atMap = new Map();
  for (const item of history) {
    const prev = atMap.get(item.path);
    if (prev === undefined || item.at > prev) {
      atMap.set(item.path, item.at);
    }
  }

  const scored = [];
  for (const [path, at] of atMap.entries()) {
    const score = fuzzyScore(query, path);
    if (score === null) continue;
    scored.push({ path, at, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.at !== a.at) return b.at - a.at;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  return scored.map((item) => item.path);
}

/**
 * ディレクトリ内のフォルダ名一覧から、閲覧モードの候補行を生成する。
 * 隠しフォルダ（`.` 始まり）は partial が `.` で始まる場合のみ含める。
 * @param {string[]} names
 * @param {string} dir
 * @param {string} partial
 * @returns {string[]}
 */
export function browseRows(names, dir, partial) {
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  const showHidden = partial.startsWith(".");
  const matched = [];

  for (const name of names) {
    if (!showHidden && name.startsWith(".")) continue;
    const score = fuzzyScore(partial, name);
    if (score === null) continue;
    matched.push({ name, score });
  }

  if (partial.trim() !== "") {
    matched.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  }

  return matched.map((item) => `${prefix}${item.name}/`);
}

/**
 * コンピューター名一覧から、入力に合う `名前:` 形式の候補を返す。
 * @param {string[]} machines
 * @param {string} text
 * @returns {string[]}
 */
export function machineRows(machines, text) {
  if (text.includes(":") || text.includes("/")) return [];
  const matched = [];
  for (const m of machines) {
    const score = fuzzyScore(text, m);
    if (score !== null) matched.push({ name: m, score });
  }
  if (text.trim() !== "") {
    matched.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  }
  return matched.map((item) => `${item.name}:`);
}

/**
 * 上下キーによる次の選択インデックスを計算する（循環する）。
 * @param {number | null} at
 * @param {"up" | "down"} key
 * @param {number} count
 * @returns {number | null}
 */
export function nextSelection(at, key, count) {
  if (count <= 0) return null;
  if (at === null) {
    return key === "down" ? 0 : count - 1;
  }
  return key === "down" ? (at + 1) % count : (at - 1 + count) % count;
}

/**
 * 履歴の先頭にパスを追加（既存なら更新）し、上限件数に丸める。
 * @param {{ path: string, at: number }[]} list
 * @param {string} path
 * @param {number} now
 * @param {number} limit
 * @returns {{ path: string, at: number }[]}
 */
export function addHistory(list, path, now, limit = 100) {
  const normalized = trimSlash(path);
  const filtered = list.filter((item) => trimSlash(item.path) !== normalized);
  return [{ path: normalized, at: now }, ...filtered].slice(0, limit);
}

/**
 * 存在しないパスを履歴から取り除く。
 * @param {{ path: string, at: number }[]} list
 * @param {(path: string) => boolean} exists
 * @returns {{ path: string, at: number }[]}
 */
export function pruneHistory(list, exists) {
  return list.filter((item) => exists(item.path));
}

/**
 * 既存の space 一覧から同じフォルダ・コンピューターを持つ space の id を探す。
 * @param {{ id: string, folder: string, machine?: string | null }[]} spaces
 * @param {string} path
 * @param {string | null} machine
 * @param {string} home
 * @returns {string | null}
 */
export function findSpace(spaces, path, machine, home) {
  const targetPath = trimSlash(expandTilde(path, home));
  const targetMachine = machine ?? null;

  for (const s of spaces) {
    const raw = s.folder || home;
    if (!raw) continue;
    const spacePath = trimSlash(expandTilde(raw, home));
    if (spacePath === targetPath && (s.machine ?? null) === targetMachine) {
      return s.id;
    }
  }
  return null;
}

/**
 * space.new に渡す folder。ホームは空で渡す (herdr は空をそのコンピューターのホームとして扱い、
 * spaceLabel が "~" と出す。別のコンピューターのホームを絶対パスで渡すとユーザー名で出る。Issue #204)
 * @param {string} path trimSlash 済みの絶対パス
 * @param {string} home そのコンピューターのホーム。分からないときは ""
 * @returns {string}
 */
export function newSpaceFolder(path, home) {
  return home && path === trimSlash(home) ? "" : path;
}
