// space-picker の I/O (履歴の読み書き、ghq、フォルダ一覧、存在確認、ホーム取得)。
import * as fs from "fs/promises";
import { appHome, checking, exec, home } from "herdr";

const EXEC_TIMEOUT = 5000;

function historyDir() {
  return `${appHome()}/data/space-picker`;
}

function historyPath() {
  return `${historyDir()}/history.json`;
}

function compareName(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * コンピューターごとの履歴を読み込む。キーはコンピューター名 (このコンピューターは "")。
 * ファイルが無い、または壊れているときは {} を返す。
 * @returns {Promise<Record<string, { path: string, at: number }[]>>}
 */
export async function loadHistory() {
  try {
    const text = await fs.readFile(historyPath(), "utf8");
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

/**
 * コンピューターごとの履歴を保存する。親フォルダが無ければ作る。
 * @param {Record<string, { path: string, at: number }[]>} all
 * @returns {Promise<void>}
 */
export async function saveHistory(all) {
  if (checking()) return;
  try {
    await fs.mkdir(historyDir(), { recursive: true });
    await fs.writeFile(historyPath(), `${JSON.stringify(all, null, 2)}\n`);
  } catch {
    // 書き込めなくても space の作成自体は止めない
  }
}

/**
 * ghq で管理しているリポジトリのパス一覧を取得する。失敗したら [] を返す。
 * @param {string | null} machine
 * @returns {Promise<string[]>}
 */
export async function listRepos(machine) {
  try {
    const r = await exec("ghq", ["list", "-p"], { on: machine ?? null, timeout: EXEC_TIMEOUT });
    if (r.code !== 0) return [];
    return r.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 指定フォルダ直下のフォルダ名一覧を返す。失敗したら [] を返す。
 * @param {string} dir
 * @param {string | null} machine
 * @returns {Promise<string[]>}
 */
export async function listDirs(dir, machine) {
  if (!dir) return [];
  try {
    if (!machine) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      return entries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(compareName);
    }
    const r = await exec("find", [dir, "-mindepth", "1", "-maxdepth", "1", "-type", "d"], {
      on: machine,
      timeout: EXEC_TIMEOUT,
    });
    if (r.code !== 0) return [];
    return r.stdout
      .split("\n")
      .map((line) => line.trim().replace(/\/+$/, ""))
      .filter(Boolean)
      .map((p) => p.slice(p.lastIndexOf("/") + 1))
      .filter(Boolean)
      .sort(compareName);
  } catch {
    return [];
  }
}

/**
 * 指定パスがディレクトリとして存在するか確認する。
 * gpui-shell の fs/promises には stat が無いため、このコンピューターでは readdir で判定する。
 * @param {string} path
 * @param {string | null} machine
 * @returns {Promise<boolean>}
 */
export async function isDir(path, machine) {
  if (!path) return false;
  try {
    if (!machine) {
      await fs.readdir(path);
      return true;
    }
    const r = await exec("test", ["-d", path], { on: machine, timeout: EXEC_TIMEOUT });
    return r.code === 0;
  } catch {
    return false;
  }
}

/**
 * 指定コンピューターのホームディレクトリを返す。
 * @param {string | null} machine
 * @returns {Promise<string>}
 */
export async function machineHome(machine) {
  if (!machine) return home();
  try {
    const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine, timeout: EXEC_TIMEOUT });
    return r.code === 0 ? r.stdout.trim() : "";
  } catch {
    return "";
  }
}
