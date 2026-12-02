import type { EngineInterface, Register } from 'claude-code'
import {
  buildPrompt,
  formatReturn,
  fromPeer,
  gitHooksEnv,
  isAllowedDir,
  isLiveTerminal,
  shouldClose,
  modelFrom,
  outsideWrites,
  parseWorktrees,
  peerArgv,
  refsChanged,
  refsSnapshot,
  reportFileFrom,
  roleFrom,
  transcriptPath,
  treeChanged,
  treeSnapshot,
  workDirFrom,
} from './logic.mjs'

// agy:worker サブエージェントを定義し、その要求をモデルに送らずに答える。
// 委任の文を peer ask 経由で herdr の子端末の agy (Antigravity CLI) に回し、その digest を報告として返す。

const AGENT_TYPE = 'agy:worker'
const HANDBACK = 'SubagentHandback'
const READ_LIMIT = 4 * 1024 * 1024
const PEER_TIMEOUT = 1800

const DESCRIPTION =
  'superpowers の実装役 (直しを含む) と、利用者が agy に任せると言った作業にだけ使う。' +
  'Antigravity CLI (Gemini) が編集とテストを行い、git の書き込みはしない。' +
  '確認役 (review) も任せられる。その指示には `役: review` の行を足す (読むだけの規則に切り替わる)。' +
  '指示には `作業ディレクトリ: <絶対パス>` の行、計画書の場所と担当のタスク、完了条件を書く。' +
  '省ける行: `モデル: <agy models の id>` (省くと gemini-4-hydrogen-medium)、`報告ファイル: <path>` (確認役が詳しい報告を書く場所)。'

const PROMPT = 'このエージェントの要求は agy mod が Antigravity CLI に回す。モデルは呼ばれない。'

// agentId が agy:worker のものか。ほかのサブエージェントとメインの要求は素通しにする
async function isAgyWorker($: EngineInterface, agentId: string): Promise<boolean> {
  const agents = await $.agent.list()
  return agents.some((a) => a.id === agentId && a.type === AGENT_TYPE)
}

// サブエージェントの最後の user の文 (委任の指示。SendMessage で再開されたときはその文)
async function delegationOf($: EngineInterface, agentId: string): Promise<string> {
  const rows = await $.session.messages({ agentId })
  if (!Array.isArray(rows)) return ''
  const asks = rows.filter((m) => m.role === 'user' && !(m.toolResults?.length) && m.text !== '')
  return asks.at(-1)?.text ?? ''
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// peer の結果と同じ形で、起動前や異常終了時の報告を作る
const failure = (status: string, detail: string) => ({
  status,
  digest: '',
  terminal: null as string | null,
  conversationId: null as string | null,
  transcriptPath: null as string | null,
  refsChanged: [] as string[],
  outsideWrites: [] as string[],
  treeChanged: [] as string[],
  role: 'implement',
  detail,
})

// 作業ディレクトリの git の refs、HEAD、index。git のリポジトリでなければ空
async function snapshot($: EngineInterface, cwd: string): Promise<string> {
  const refs = await $.process.run(['git', 'for-each-ref', '--format=%(refname) %(objectname)'], { cwd })
  if (refs.exitCode !== 0) return ''
  const head = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd })
  const tree = await $.process.run(['git', 'write-tree'], { cwd })
  const extra = tree.exitCode === 0 ? `\nINDEX ${tree.stdout.trim()}` : ''
  return refsSnapshot(head.exitCode === 0 ? head.stdout : '-', `${refs.stdout}${extra}`)
}

// 作業ツリーで変わっているファイル (tracked の変更と削除、untracked) の path と内容の hash。git のリポジトリでなければ空
async function treeEntries($: EngineInterface, cwd: string): Promise<string> {
  const ls = await $.process.run(['git', 'ls-files', '-m', '-d', '-o', '--exclude-standard', '-z'], { cwd })
  if (ls.exitCode !== 0) return ''
  const paths = [...new Set(ls.stdout.split('\0').filter(Boolean))]
  const present: string[] = []
  const entries: { path: string; hash: string | null }[] = []
  for (const path of paths) {
    try {
      await $.fs.stat(`${cwd}/${path}`)
      present.push(path)
    } catch {
      entries.push({ path, hash: null })
    }
  }
  if (present.length > 0) {
    const h = await $.process.run(['git', 'hash-object', '--', ...present], { cwd })
    if (h.exitCode !== 0) throw new Error(`git hash-object が失敗: ${h.stderr.trim()}`)
    const hashes = h.stdout.split('\n')
    present.forEach((path, i) => entries.push({ path, hash: hashes[i] ?? null }))
  }
  return treeSnapshot(entries)
}

// agy の transcript。4 MiB を超えるなら末尾の 4 MiB を読む (切れた先頭の行は outsideWrites が読み飛ばす)
async function readTranscript($: EngineInterface, file: string): Promise<string> {
  const { size } = await $.fs.stat(file)
  const offset = Math.max(0, size - READ_LIMIT)
  return $.fs.read(file, { offset, length: Math.min(size, READ_LIMIT) })
}

// 止められたか。$.process.spawn は abort で aborted を投げる
const isAborted = (signal: AbortSignal, err: unknown): boolean =>
  signal.aborted || (err instanceof Error && (err.name === 'AbortError' || /\baborted\b/.test(err.message)))

// 依頼ファイルの連番
let taskSeq = 0

// agentId ごとに、まだ動いている子端末 (timeout など) の名前。SendMessage の続きの依頼で再利用するため agent.report では消さない。
// 依頼が終わった子は閉じるので入らない (続きの依頼は新しい子で始まる)
const terminalOf = new Map<string, string>()

// 委任を peer ask 経由で agy に回し、報告を返す。止められたら子を割り込んで null を返す
async function runAgy($: EngineInterface, agentId: string, delegation: string, signal: AbortSignal): Promise<string | null> {
  let home = ''
  let targetName: string | undefined
  const interrupt = async () => {
    if (targetName) {
      await $.process.run(['hc', 'interrupt', targetName]).catch(() => {})
    }
  }
  try {
    const cwd = await $.session.cwd()
    const cwdReal = await $.process.run(['/bin/realpath', cwd])
    const sessionCwd = cwdReal.exitCode === 0 ? cwdReal.stdout.trim() : cwd
    home = (await $.process.run(['/usr/bin/printenv', 'HOME'])).stdout.trim()

    const hcTerminalId = (await $.process.run(['/usr/bin/printenv', 'HC_TERMINAL_ID'])).stdout.trim()
    if (!hcTerminalId) {
      return formatReturn(failure('no-herdr', 'HC_TERMINAL_ID が無い'), home)
    }

    const real = await $.process.run(['/bin/realpath', workDirFrom(delegation, sessionCwd)])
    if (real.exitCode !== 0) {
      return formatReturn(failure('spawn-failed', `作業ディレクトリを解決できない: ${real.stderr.trim()}`), home)
    }
    const workDir = real.stdout.trim()

    const wt = await $.process.run(['git', 'worktree', 'list', '--porcelain'], { cwd: sessionCwd })
    const worktrees = wt.exitCode === 0 ? parseWorktrees(wt.stdout) : []
    if (!isAllowedDir(workDir, sessionCwd, worktrees)) {
      return formatReturn(failure('outside', `作業ディレクトリがセッションと worktree の外: ${workDir}`), home)
    }

    const chosen = modelFrom(delegation)
    if ('error' in chosen) return formatReturn(failure('bad-model', chosen.error ?? ''), home)

    const picked = roleFrom(delegation)
    if ('error' in picked) return formatReturn(failure('bad-role', picked.error ?? ''), home)
    const role = picked.role ?? 'implement'
    const reportFile = reportFileFrom(delegation, workDir)

    const hooksDir = `${$.plugin.root}/git-hooks`
    const before = await snapshot($, workDir)
    const treeBefore = role === 'review' ? await treeEntries($, workDir) : ''

    const tmpRaw = (await $.process.run(['/usr/bin/printenv', 'TMPDIR'])).stdout.trim() || '/tmp'
    const tmpDir = tmpRaw.replace(/\/+$/, '')
    const seq = ++taskSeq
    const safeId = agentId.replace(/[^a-zA-Z0-9._-]/g, '_')
    const taskFile = `${tmpDir}/peer-tasks/${safeId}-${seq}.md`
    await $.fs.write(taskFile, buildPrompt(delegation, role))

    const existingTerminal = terminalOf.get(agentId)
    const newName = existingTerminal ? undefined : `agy-${safeId.slice(-6)}-${seq}`
    targetName = existingTerminal ?? newName

    const env: Record<string, string> = {
      ...gitHooksEnv(hooksDir),
      ...(role === 'review' ? { PEER_ROLE: 'review', ...(reportFile ? { PEER_REPORT: reportFile } : {}) } : {}),
    }

    const child = $.process.spawn({
      argv: peerArgv({
        taskFile,
        model: existingTerminal ? undefined : chosen.model,
        cwd: workDir,
        timeout: PEER_TIMEOUT,
        name: newName,
        target: existingTerminal ?? 'agy',
      }),
      cwd: workDir,
      env,
    })
    let step
    try {
      step = await child.next()
    } catch (err) {
      if (isAborted(signal, err)) {
        await interrupt()
        return null
      }
      return formatReturn(failure('spawn-failed', errorText(err)), home)
    }
    let stdout = ''
    let stderr = ''
    while (!step.done) {
      if (step.value.stream === 'stdout') stdout += step.value.text
      else stderr += step.value.text
      step = await child.next()
    }
    if (signal.aborted) {
      await interrupt()
      return null
    }
    const { signal: killedBy } = step.value

    let r
    let hasLiveTerminal = false
    let closeTerminal = false
    if (killedBy) {
      r = { ...failure('killed', `シグナル ${killedBy} で終了`), terminal: targetName ?? null, role }
    } else if (stdout.trim() === '') {
      r = { ...failure('empty', stderr.slice(-2000)), terminal: targetName ?? null, role }
    } else {
      let parsed: unknown = null
      try {
        parsed = JSON.parse(stdout)
      } catch {
        parsed = null
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        hasLiveTerminal = isLiveTerminal(parsed)
        closeTerminal = shouldClose(parsed)
        // logic.mjs の推論では空の配列が never[] になるので、ここで型を付け直す
        r = {
          ...fromPeer(parsed, home),
          refsChanged: [] as string[],
          outsideWrites: [] as string[],
          treeChanged: [] as string[],
          role,
        }
      } else {
        r = { ...failure('invalid-output', stderr.slice(-2000)), terminal: targetName ?? null, role }
      }
    }
    // 結果を受け取ったら子端末を閉じる (tab に溜まらないように)。timeout などで動いている子は残し、続きの依頼もそこへ送る
    if (closeTerminal && r.terminal) {
      await $.process.run(['hc', 'kill', r.terminal]).catch(() => {})
      terminalOf.delete(agentId)
    } else if (hasLiveTerminal && r.terminal) {
      terminalOf.set(agentId, r.terminal)
    } else {
      terminalOf.delete(agentId)
    }

    // 比べられなくても agy の結果は捨てない
    try {
      r.refsChanged = refsChanged(before, await snapshot($, workDir))
    } catch (err) {
      r.refsChanged = [`比べられなかった: ${errorText(err)}`]
    }
    if (role === 'review') {
      try {
        r.treeChanged = treeChanged(treeBefore, await treeEntries($, workDir), reportFile, workDir)
      } catch (err) {
        r.treeChanged = [`比べられなかった: ${errorText(err)}`]
      }
    }
    const tPath = r.transcriptPath ?? (r.conversationId ? transcriptPath(home, r.conversationId) : null)
    if (tPath) {
      try {
        r.outsideWrites = outsideWrites(await readTranscript($, tPath), workDir)
      } catch (err) {
        r.outsideWrites = [`transcript を読めなかった: ${errorText(err)}`]
      }
    }
    return formatReturn(r, home)
  } catch (err) {
    if (isAborted(signal, err)) {
      await interrupt()
      return null
    }
    return formatReturn(failure('spawn-failed', errorText(err)), home)
  }
}

// mod が持つ状態。modeOf と reports は agent が終わったら消す (terminalOf は動いている子への続きの依頼のために残す)
// agy:worker の起動時の親の権限モード。hand-back ツールは auto mode のときだけある
const modeOf = new Map<string, string | undefined>()
// 1 回目の step で作った報告。2 回目の step が来ても agy を走らせ直さない
const reports = new Map<string, string>()

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.agent.register({
      name: 'worker',
      description: DESCRIPTION,
      prompt: PROMPT,
      tools: [],
      omitClaudeMd: true,
    })
    return started
  })

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    if (e.subagentType === AGENT_TYPE && 'agentId' in spawned && spawned.agentId) {
      modeOf.set(spawned.agentId, e.permissionMode)
    }
    return spawned
  })

  on('agent.report', async ($, e, next) => {
    const reported = await next(e)
    modeOf.delete(e.agentId)
    reports.delete(e.agentId)
    return reported
  })

  on('turn.step', async function* ($, e, next) {
    if (!e.agentId || !(await isAgyWorker($, e.agentId))) return yield* next(e)

    let message = reports.get(e.agentId)
    const first = message === undefined
    if (message === undefined) {
      const report = await runAgy($, e.agentId, await delegationOf($, e.agentId), next.signal)
      if (report === null) {
        return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null }
      }
      message = report
      reports.set(e.agentId, message)
    }

    // auto mode では報告は SubagentHandback の呼び出しでしか届かない。ほかのモードでは最後の text が報告になる
    if (first && modeOf.get(e.agentId) === 'auto') {
      const input = { message }
      yield { kind: 'tool', index: 0, id: `toolu_agy_${e.turnId}_${e.index}`, name: HANDBACK }
      yield { kind: 'input', index: 0, json: JSON.stringify(input) }
      yield { kind: 'stop', stopReason: 'tool_use', usage: null }
      return { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ name: HANDBACK, input }], stopReason: 'tool_use', usage: null }
    }
    yield { kind: 'text', index: 0, text: message }
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    return { turnId: e.turnId, index: e.index, answer: message, toolUses: [], stopReason: 'end_turn', usage: null }
  })
}
