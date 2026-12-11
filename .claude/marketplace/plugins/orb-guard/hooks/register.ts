import type { EngineInterface, Register } from 'claude-code'

import { addSpawned, EMPTY_REPO, type Repo, runsOf, type Script } from './repo.ts'
import { classifyScript } from './repl.ts'
import { classify, statusTarget, waiterKey, type Verdict } from './rules.ts'

// The REPL is a builtin tool the model calls with `{ code }`; the types file this checkout carries predates it, so the
// guard declares the one field it reads. The engine merges a mod's declarations beside the build's own.
declare module 'claude-code' {
  interface BuiltinToolInputs {
    REPL: { code: string }
  }
}

// Told to every subagent at spawn, so a lane learns the rules before it trips them.
const LANE_RULES = `
Shell rules in this repo (a guard enforces them and names the right form when it refuses):
- Wait with Claude Code, not by hand: start a long command with run_in_background and end your turn or do other work; the notice wakes you. For a condition, use Monitor with an until-loop that exits, or ONE background until-loop. Never sleep-poll, re-read a log or task output, or arm a second waiter.
- Run tests and checks through the root package.json scripts (pnpm test, test:ct, test:tools, typecheck, lint:eslint, depcruise, knip:prod, e2e*), never npx or node_modules/.bin, and never piped into tail/grep: the pipe reports the reader's exit code.
- Never git stash, restore, or checkout a path; use git show HEAD:<path>. Never skip hooks except LEFTHOOK_EXCLUDE=check. Never push.
- Never write the board (pnpm doc item/set/land) or generate migrations; report them.`

const SUBAGENT_ASK = '\nYou are a subagent and nobody can answer a prompt for you. SendMessage the orchestrator with the exact command and why you need it.'
const REREAD_MS = 120_000
const STREAK_DENY_AT = 3

type Decision = { at: number; agent: string; rule: string; kind: string; command: string }

// Session memory, keyed by agent ('main' for the main loop). Module state resets on reload, which is fine:
// a streak or a reread window only matters within minutes.
const streaks = new Map<string, { target: string; count: number }>()
const reads = new Map<string, number>()
const log: Decision[] = []
let repo: Repo = EMPTY_REPO
// The rules read orbweaver's package scripts and law; anywhere else the guard stays out of the way. The root
// manifest's name says which repo this is: a cloud clone's directory name is not ours to choose.
const PROJECT_NAME = 'orbweaver'
let active = false

async function inProject($: EngineInterface): Promise<boolean> {
  const text = await $.fs.read('package.json').catch(() => null)
  if (typeof text !== 'string') return false
  return (JSON.parse(text) as { name?: string }).name === PROJECT_NAME
}

/** Read every workspace package.json and what its scripts run. Re-read only when a manifest changes. */
async function loadRepo($: EngineInterface): Promise<Repo> {
  const manifests = ['package.json']
  for (const dir of ['packages', 'tooling', 'tests']) {
    const entries = await $.fs.list(dir).catch(() => [])
    for (const entry of entries) if (entry.kind === 'dir') manifests.push(`${dir}/${entry.name}/package.json`)
  }
  const stamps: string[] = []
  for (const m of manifests) {
    const st = await $.fs.stat(m).catch(() => null)
    if (st !== null) stamps.push(`${m}:${st.mtimeMs}`)
  }
  const stamp = stamps.join('|')
  if (stamp === repo.stamp) return repo
  const bins = new Set((await $.fs.list('node_modules/.bin').catch(() => [])).map(e => e.name))
  const scripts: Script[] = []
  for (const m of manifests) {
    const text = await $.fs.read(m).catch(() => null)
    if (typeof text !== 'string') continue
    const pkg = JSON.parse(text) as { name?: string; scripts?: Record<string, string> }
    const dir = m.replace(/\/?package\.json$/, '')
    for (const [name, cmd] of Object.entries(pkg.scripts ?? {})) {
      const s: Script = { pkg: m === 'package.json' ? null : (pkg.name ?? dir), name, cmd, runs: runsOf(cmd) }
      // A script whose entry is a file: fold in the tools that file spawns, and record the path from the root.
      for (const r of [...s.runs]) {
        if (!/\.(?:[cm]?[jt]s|sh)$/.test(r)) continue
        const path = dir === '' ? r : `${dir}/${r}`
        s.runs.add(path)
        const body = await $.fs.read(path).catch(() => null)
        if (typeof body === 'string') addSpawned(s, body, bins)
      }
      scripts.push(s)
    }
  }
  repo = { scripts, bins, stamp }
  return repo
}

function remember(agent: string, rule: string, kind: string, command: string): void {
  log.push({ at: Date.now(), agent, rule, kind, command: command.slice(0, 160) })
  if (log.length > 200) log.shift()
}

interface Checkout {
  cwd: string
  inMain: boolean
  /** Main's root when the session runs in one of its worktrees; undefined elsewhere. */
  mainRoot?: string
}

const parentOf = (dir: string): string => {
  const cut = dir.replace(/\/[^/]+\/?$/, '')
  return cut === '' ? '/' : cut
}

/** Main's `.git` is a directory, a worktree's is a pointer file. From the pointer, main's root is recoverable, so a
 *  `git -C <main>` typed from a worktree is judged as main too. A session started in a subdirectory walks up. */
async function checkoutOf($: EngineInterface): Promise<Checkout> {
  const cwd = await $.session.cwd()
  let at = cwd
  for (let depth = 0; depth < 40; depth++) {
    const entries = await $.fs.list(at).catch(() => [])
    const dot = entries.find(e => e.name === '.git')
    if (dot !== undefined) {
      if (dot.kind === 'dir') return { cwd, inMain: true, mainRoot: at }
      const pointer = await $.fs.read(`${at}/.git`).catch(() => null)
      const found = /gitdir:\s*(\S+)/.exec(typeof pointer === 'string' ? pointer : '')
      const mainRoot = found === null ? undefined : found[1].replace(/\/\.git\/worktrees\/[^/]+$/, '')
      return { cwd, inMain: false, ...(mainRoot === undefined ? {} : { mainRoot }) }
    }
    const parent = parentOf(at)
    if (parent === at) break
    at = parent
  }
  return { cwd, inMain: false }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    active = await inProject($).catch(() => false)
    if (!active) return next(e)
    await $.command.register({ name: 'guard', description: 'Show the shell guard’s recent refusals and rewrites' })
    return next(e)
  })

  on('command.run', { command: 'guard' }, () => {
    const shown = log.slice(-25).reverse()
    if (shown.length === 0) return { text: 'orb-guard: no refusals or rewrites yet this session.' }
    const lines = shown.map(d => `${new Date(d.at).toISOString().slice(11, 19)} ${d.agent.slice(0, 8)} ${d.kind} ${d.rule}: ${d.command}`)
    return { text: lines.join('\n') }
  })

  on('agent.spawn', ($, e, next) => (!active || e.fork ? next(e) : next({ ...e, prompt: `${e.prompt}\n${LANE_RULES}` })))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (!active) return next(e)
    const agent = e.agentId ?? 'main'
    const command = e.command
    const background = e.run_in_background === true
    await loadRepo($).catch(() => repo)
    const checkout = await checkoutOf($).catch(() => null)
    const v: Verdict = classify(command, {
      agentId: e.agentId,
      background,
      timeout: e.timeout,
      repo,
      ...(checkout === null ? {} : { inMain: checkout.inMain, cwd: checkout.cwd, ...(checkout.mainRoot === undefined ? {} : { mainRoot: checkout.mainRoot }) }),
    })

    if (v.kind === 'deny') {
      remember(agent, v.rule, 'deny', command)
      return { deny: `orb-guard: ${v.reason}` }
    }

    // Three reads in a row of the same log or pid, nothing else between, is hand-polling.
    const target = statusTarget(command)
    const prev = streaks.get(agent)
    const count = target !== null && prev?.target === target ? prev.count + 1 : 1
    streaks.set(agent, target === null ? { target: '', count: 0 } : { target, count })
    if (target !== null && count >= STREAK_DENY_AT) {
      remember(agent, 'repeated-status-read', 'deny', command)
      return {
        deny: `orb-guard: this is read ${count} of \`${target}\` in a row with nothing else run between. Each re-check re-bills your whole context. If your work is done, write your final report now; otherwise end your turn, and Claude Code wakes you when your background job exits.`,
      }
    }

    // A second background waiter on the same condition while the first still runs.
    if (background) {
      const key = waiterKey(command)
      if (key !== null) {
        const found = await $.process.run(['pgrep', '-af', key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')], { timeoutMs: 5_000 })
        const live = found.stdout.split('\n').filter(l => /\b(?:until|while)\b/.test(l))
        if (live.length > 0) {
          remember(agent, 'duplicate-waiter', 'deny', command)
          return {
            deny: `orb-guard: a waiter on \`${key}\` is already running (pid ${live.map(l => l.split(' ')[0]).join(', ')}). Its completion notice will wake you; arming another only adds a process that never exits. If the condition can never come true, kill the old waiter with \`kill <pid>\` and fix what it waits for.`,
          }
        }
      }
    }

    if (v.kind === 'rewrite') {
      remember(agent, v.rule, 'rewrite', command)
      const ran = await next({ ...e, command: v.command, ...(v.timeout === undefined ? {} : { timeout: v.timeout }) })
      return withNotes(ran, v.notes)
    }

    const ran = await next(e)
    return withNotes(ran, v.notes)
  }).catch(($, e, next) => (next.called ? next(e) : next(e)))

  // A subagent re-reading the same task output range inside two minutes is polling for a notice.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (!active) return next(e)
    if (!/^\/tmp\/claude-\d+\/.+\/tasks\/[^/]+\.output$/.test(e.file_path)) return next(e)
    const key = `${e.agentId ?? 'main'}|${e.file_path}|${e.offset ?? ''}:${e.limit ?? ''}`
    const last = reads.get(key)
    const now = Date.now()
    reads.set(key, now)
    if (last !== undefined && now - last < REREAD_MS) {
      remember(e.agentId ?? 'main', 'task-output-reread', 'deny', e.file_path)
      return {
        deny: `orb-guard: you read this range of ${e.file_path} ${Math.round((now - last) / 1000)} s ago. Re-reading it this soon is polling. If the job finished, what you read is its output; otherwise do other work or end your turn.`,
      }
    }
    return next(e)
  })

  // The REPL tool's script: the `$` commands reach the Bash rules, but the flow around them does not. Read the script
  // before it runs, so a moved cwd, an unchecked commit or eval is refused rather than executed.
  on('tool.call', { tool: 'REPL' }, async ($, e, next) => {
    if (!active) return next(e)
    const v = classifyScript(e.code, { agentId: e.agentId })
    if (v.kind === 'deny') {
      remember(e.agentId ?? 'main', v.rule, 'deny', e.code)
      return { deny: `orb-guard: ${v.reason}` }
    }
    const ran = await next(e)
    return withNotes(ran, v.notes)
  }).catch(($, e, next) => (next.called ? next(e) : next(e)))

  // The permission side: the guard's own asks go to a person, and a call nobody can answer must not stall.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    if (!active) return next(e)
    const input = e.input as { command?: unknown; run_in_background?: unknown; timeout?: unknown }
    if (typeof input.command !== 'string') return next(e)
    const inMain = await checkoutOf($).catch(() => null)
    const v = classify(input.command, {
      agentId: e.agentId,
      background: input.run_in_background === true,
      timeout: 1,
      repo,
      ...(inMain === null ? {} : { inMain: inMain.inMain, cwd: inMain.cwd, ...(inMain.mainRoot === undefined ? {} : { mainRoot: inMain.mainRoot }) }),
    })
    if (v.kind === 'deny') return { decision: 'deny', reason: `orb-guard: ${v.reason}` }
    if (v.kind === 'ask') {
      remember(e.agentId ?? 'main', v.rule, 'ask', input.command)
      // A lane's ask never reaches the owner: lanes run unattended, so the guard refuses with the right form instead.
      return e.approver === undefined || e.agentId !== undefined
        ? { decision: 'deny', reason: `orb-guard: ${v.reason}${SUBAGENT_ASK}` }
        : { decision: 'ask', reason: `orb-guard: ${v.reason}`, decider: 'person' }
    }
    const verdict = await next(e)
    // Settings deny rules (git push and the rest) stand. An ask nobody can answer would stop the lane mid-turn
    // with no report, and the guard has already judged the command, so it runs.
    if (verdict.decision === 'ask' && e.approver === undefined) return { decision: 'allow', reason: 'orb-guard: judged; nobody can be asked' }
    return verdict
  })
}

function withNotes<T extends { context?: readonly string[] }>(ran: T, notes: string[]): T {
  if (notes.length === 0 || 'deny' in ran) return ran
  return { ...ran, context: [...(ran.context ?? []), ...notes.map(n => `orb-guard: ${n}`)] }
}
