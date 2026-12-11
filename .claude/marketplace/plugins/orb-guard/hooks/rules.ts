// The guard's rules: pure functions from a Bash command to a verdict. It shapes how a command runs, never
// what an agent may do. Every refusal says what was wrong, then gives the exact form to use instead.
import { doorsFor, EMPTY_REPO, type Repo, spell } from './repo.ts'
import { assigned, blank, clauses, expand, head, loops, nested, resolvePath, samePath, type Clause, type Stage } from './shell.ts'

export type Verdict =
  | { kind: 'deny' | 'ask'; rule: string; reason: string; notes: string[] }
  | { kind: 'rewrite'; rule: string; command: string; timeout?: number; notes: string[] }
  | { kind: 'pass'; rule: string | null; notes: string[] }

export type Ctx = {
  agentId?: string
  background: boolean
  timeout?: number
  repo?: Repo
  inMain?: boolean
  subshell?: boolean
  /** The session's checkout, and main's root when the checkout is a worktree: a `git -C` is resolved against cwd. */
  cwd?: string
  mainRoot?: string
}

const RANK = { deny: 3, ask: 2, rewrite: 1, pass: 0 } as const

const WAIT_NEXT =
  'If your work is done, write your final report now. Otherwise end your turn: the harness wakes you when your background job exits.'

const WAIT_FORMS =
  'Run the long job as one command and let it finish: background it where the harness has a background mode and wait for its completion notice. To wait for a condition (a port, a file your script writes), use one background waiter that exits. Never arm a second waiter for the same thing.'

// Unix filters an agent pipes output into; a pipe reports the last one's exit code, not the command's.
const READERS = new Set(['tail', 'head', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'cat', 'tee', 'sort', 'uniq', 'cut', 'awk', 'sed', 'tr', 'jq', 'less', 'more'])

const RM_SAFE = /\/tmp\/|scratchpad|node_modules|reports\/|\.claude\/worktrees\/|\bdist\b|\bcoverage\b|\.cache\b|\.bak\b|playwright\/\.cache/
const DOC_WRITES = new Set(['item', 'set', 'land', 'remove', 'index', 'status'])
const DRIZZLE_WRITES = new Set(['generate', 'migrate', 'push', 'drop', 'up', 'studio'])
const TASK_FILE = /\/tmp\/claude-\d+\/\S*\/tasks\//
// `pnpm unwired` verbs a lane may run in its worktree: these read git, literal text or the review ledger and build no
// program. `review` and `diff` read the ledger and stored runs; `judge` writes verdicts into the ledger.
const UNWIRED_LIGHT_VERBS = new Set(['hits', 'removed-keys', 'deliberate-stale', 'review', 'judge', 'diff'])
// Graph verbs a lane may run once `--files=<prefix>` scopes the walk to what it touched.
const UNWIRED_FILE_SCOPED_VERBS = new Set(['graph', 'graph-css', 'graph-dom', 'codes', 'graph-census', 'graph-verify', 'graph-why', 'graph-users', 'graph-impact', 'graph-reach'])

const deny = (rule: string, reason: string): Verdict => ({ kind: 'deny', rule, reason, notes: [] })
const ask = (rule: string, reason: string): Verdict => ({ kind: 'ask', rule, reason, notes: [] })

/** The stricter of two verdicts; notes are kept from both. */
function worst(a: Verdict, b: Verdict | null): Verdict {
  if (b === null) return a
  const notes = [...new Set([...a.notes, ...b.notes])]
  return RANK[b.kind] > RANK[a.kind] ? { ...b, notes } : { ...a, notes }
}

export function classify(command: string, ctx: Ctx, depth = 0): Verdict {
  const b = blank(command)
  const cls = clauses(b)
  let v = line(command, b, cls, ctx)
  if (depth < 4) {
    for (const inner of nested(command)) {
      const n = classify(inner, { ...ctx, timeout: 1, subshell: true }, depth + 1)
      if (n.kind === 'deny' || n.kind === 'ask') v = worst(v, { ...n, reason: `Inside the quoted command \`${inner.slice(0, 120)}\`: ${n.reason}` })
    }
  }
  return v
}

function stagesOf(cls: Clause[]): Stage[] {
  return cls.flatMap(c => c.stages)
}

function line(raw: string, b: string, cls: Clause[], ctx: Ctx): Verdict {
  const sub = ctx.agentId !== undefined
  const notes: string[] = []
  const heads = stagesOf(cls).map(s => ({ s, ...head(raw, b, s) }))

  // The floor: root changes and network code piped into an interpreter.
  for (const c of cls) {
    for (let i = 0; i < c.stages.length; i++) {
      const h = head(raw, b, c.stages[i])
      if (h.name === 'sudo' || h.name === 'doas') {
        return ask('sudo', 'Root changes this box outside the repo, and nothing here needs it: the toolchain, tests, stack and engines all run unprivileged. Say what needs installing and let the owner run it.')
      }
      const next = c.stages[i + 1]
      if ((h.name === 'curl' || h.name === 'wget') && next !== undefined) {
        const n = head(raw, b, next)
        if (/^(?:sh|bash|zsh|dash|ksh)$/.test(n.name) || (n.name === 'node' && n.args.every(a => a.text.startsWith('-') && !/^-(?:e|p|-eval|-print)$/.test(a.text)))) {
          return deny('net-pipe-shell', 'Piping a download straight into an interpreter runs whatever that URL serves right now, unread. Download it to a file, read it, then run it.')
        }
      }
    }
  }

  // Destructive git: these silently throw away uncommitted work, and lanes share trees.
  for (const h of heads) {
    if (h.name !== 'git') continue
    const words = h.args.map(a => a.text)
    let at = 0
    while (words[at]?.startsWith('-')) at += ['-C', '-c', '--git-dir', '--work-tree'].includes(words[at]) ? 2 : 1
    const verb = words[at]
    const rest = words.slice(at + 1)
    // `git -C <main>`, `--git-dir <main>/.git` and `--work-tree <main>` reach main's checkout from anywhere, so the
    // location rule reads those targets as well as the session's own cwd.
    const redirects: string[] = []
    for (let i = 0; i < at; i++) {
      if (words[i] === '-C' || words[i] === '--git-dir' || words[i] === '--work-tree') redirects.push(words[i + 1] ?? '')
      else if (/^--(?:git-dir|work-tree)=/.test(words[i])) redirects.push(words[i].slice(words[i].indexOf('=') + 1))
    }
    const redirectsToMain = redirects.some(target => {
      if (target === '' || ctx.mainRoot === undefined) return false
      const abs = resolvePath(ctx.cwd ?? '/', target)
      return samePath(abs, ctx.mainRoot) || samePath(abs, `${ctx.mainRoot}/.git`) || abs.startsWith(`${ctx.mainRoot}/.git/`)
    })
    const touchesMain = ctx.inMain === true || redirectsToMain
    const restoreSafe = verb === 'restore' && rest.some(w => w === '--staged' || w === '-S') && !rest.some(w => w === '--worktree' || w === '-W')
    const stashSafe = verb === 'stash' && (rest[0] === 'list' || rest[0] === 'show')
    const checkoutPath =
      verb === 'checkout' && rest.some(w => w === '--' || w === '.' || w === '--ours' || w === '--theirs' || /\.[a-z]{1,5}$/i.test(w))
    const indexForce = verb === 'checkout-index' && rest.some(w => /^-[a-z]*[fa]/.test(w) || w === '--force' || w === '--all')
    if ((verb === 'stash' && !stashSafe) || (verb === 'restore' && !restoreSafe) || checkoutPath || indexForce) {
      return deny(
        'git-destructive',
        `\`git ${verb}\` here silently destroys uncommitted work, and other lanes may have work in this tree. Read an old version with \`git show HEAD:<path>\` (write it back with \`git show HEAD:<path> > <path>\`); in a merge take a side with \`git show MERGE_HEAD:<path> > <path>\`; protect a risky edit with \`cp f f.bak\` first. \`git stash list\`/\`show\` and \`git restore --staged\` still run.`,
      )
    }
    const cleanForce =
      verb === 'clean' &&
      rest.some(w => w === '--force' || /^-[a-zA-Z]*f/.test(w)) &&
      !rest.some(w => w === '--dry-run' || /^-[a-zA-Z]*n/.test(w))
    if (cleanForce) {
      return deny(
        'git-clean',
        '`git clean -f` deletes untracked files for good, and other lanes may have new files in this tree. Preview with `git clean -n`, then remove the paths you mean with `rm`.',
      )
    }
    // A lane's own worktree keeps `reset --hard` as its recovery step; main's checkout is covered by `lane-git-main`.
    if (!sub && verb === 'reset' && rest.includes('--hard')) {
      return ask(
        'git-reset-hard',
        '`git reset --hard` discards every uncommitted change in this checkout, and lanes may share it. Confirm only if the owner asked for exactly this reset. To drop one file, write it back with `git show HEAD:<path> > <path>`.',
      )
    }
    const skipsHooks =
      ((verb === 'commit' || verb === 'merge') && rest.some(w => w === '--no-verify' || (verb === 'commit' && /^-[a-zA-Z]*n[a-zA-Z]*$/.test(w) && !/^-[a-zA-Z]*[mFCcSu]/.test(w)))) ||
      words.slice(0, at).some((w, i, all) => w === '-c' && /^core\.hooksPath=/.test(all[i + 1] ?? '')) ||
      (verb === 'config' && rest.includes('core.hooksPath') && !rest.some(w => w.startsWith('--get') || w === '--unset'))
    if (skipsHooks || /\bLEFTHOOK=(?:0|false)\b/i.test(raw.slice(h.s.start, h.s.end))) {
      return deny(
        'git-hook-bypass',
        'This switches git hooks off wholesale, including the commit-message contract. The one sanctioned skip is `LEFTHOOK_EXCLUDE=check git commit …`, which drops only the Biome check; name the reds you skipped in the message.',
      )
    }
    if (verb === 'push') {
      if (rest.some(w => w === '-f' || w.startsWith('--force'))) {
        return sub
          ? deny('git-push-force', 'A lane never pushes, and a force push rewrites shared history. Commit on your branch and report.')
          : ask('git-push-force', 'Force push rewrites shared history on origin. Confirm only if the owner asked for exactly this push.')
      }
      if (sub) return deny('lane-push', 'A lane never pushes. Commit on your branch and report; the orchestrator merges and the owner pushes.')
    }
    // Only the orchestrator lands on main. A lane that is somehow sitting in main's checkout must not merge, commit
    // or reset there: the commit would land on main without the train.
    if (sub && touchesMain && (verb === 'merge' || verb === 'commit' || verb === 'reset')) {
      return deny(
        'lane-git-main',
        `\`git ${verb}\` here runs in main's checkout, and a lane never merges, commits or resets main: only the orchestrator lands there. Run it from your own worktree root (the lane skill's run-from-the-worktree-root rule). If you have no worktree, put the merge and its evidence in your report and the orchestrator lands it.`,
      )
    }
    if (verb === 'add' && rest.some(w => w === '-A' || w === '--all' || w === '.')) {
      notes.push('`git add -A`/`.` stages everything, including sibling-lane debris. Stage by pathspec: `git add <paths>`.')
    }
  }

  // Biome fix-all over the whole tree applies every autofix, including ones that change behavior.
  for (const h of heads) {
    const script = h.name === 'pnpm' ? scriptOf(h.args.map(a => a.text)) : null
    if (script === 'lint:fix' || script === 'format') {
      return deny('biome-write', `\`pnpm ${script}\` rewrites the whole tree with every autofix, including ones that change behavior. Name the paths: \`pnpm exec biome check --write <paths>\`, and read the diff before committing.`)
    }
    const biomeArgs = h.name === 'biome' ? h.args : h.name === 'pnpm' && h.args.some(a => a.text === 'biome') ? h.args.slice(h.args.findIndex(a => a.text === 'biome') + 1) : null
    if (biomeArgs !== null && biomeArgs.some(a => /^--(?:write|fix|apply|unsafe)$/.test(a.text))) {
      const paths = biomeArgs.slice(1).filter(a => !a.text.startsWith('-') && a.text !== '.' && a.text !== './' && !/[<>&]/.test(a.raw))
      if (paths.length === 0) {
        return deny('biome-write', 'A biome `--write` with no paths rewrites the whole tree with every autofix. Name the paths, or one rule with `--only=<rule>`.')
      }
    }
  }

  // The shell keeps its cwd between calls, so a `cd` here moves every later command, commits included. A subshell
  // (`$(cd …)`, `bash -c 'cd …'`) is its own shell and keeps the session where it was, so it stays allowed.
  if (!sub && ctx.subshell !== true) {
    for (const c of cls) {
      if (c.bg) continue
      for (const s of c.stages) {
        const h = head(raw, b, s)
        if (h.name === 'cd' || h.name === 'pushd' || h.name === 'popd') {
          return deny(
            'cd-shell',
            'The shell keeps its working directory between calls, so a `cd` here moves every later command, commits included (and the harness then asks again for a command with several directory changes). Name the directory instead: `git -C <abs path> <verb>`, `env -C <abs path> <command>`, the shell tool’s own working-directory argument where it has one, or a tool’s `--dir`/`--cwd` flag. A lane runs from its worktree root; the main session stays in main.',
          )
        }
      }
    }
  }

  // Every tool a package script runs goes through that script: it carries the repo's config, the heap
  // floor and the right flags. The doors come from package.json, so a new script is covered on its own.
  const repo = ctx.repo ?? EMPTY_REPO
  for (const h of heads) {
    const door = toolDoor(repo, h)
    if (door !== null) return deny('tool-door', door)
  }

  // A package script piped into filters reports the filter's exit code, so a red run reads green. Keep the
  // filters and the real exit code: the script writes to a log and the filters read the log.
  for (const c of cls) {
    if (c.stages.length < 2) continue
    const h0 = head(raw, b, c.stages[0])
    const script = h0.name === 'pnpm' ? scriptOf(h0.args.map(a => a.text)) : null
    if (script === null || repo.scripts.every(s => s.name !== script)) continue
    if (!c.stages.slice(1).every(s => READERS.has(head(raw, b, s).name))) continue
    if (cls.filter(x => x.stages.length > 1).length !== 1 || c.bg || /PIPESTATUS/.test(raw)) {
      return deny('script-piped', `Piping \`pnpm ${script}\` into a filter reports the filter's exit code, so a failing run reads green. Redirect it instead: \`pnpm ${script} … > <scratch>/run.log 2>&1\`, then read the file in your next call; or run it with run_in_background and read its output file.`)
    }
    const stage0 = raw.slice(c.stages[0].start, c.stages[0].end).replace(/\s*2>&1\s*$/, '').trim()
    const filters = raw.slice(c.stages[1].start, c.end).trim()
    const group = `{ __log="\${TMPDIR:-/tmp}/orb-guard-$$-$RANDOM.log"; ${stage0} > "$__log" 2>&1; __ec=$?; cat "$__log" | ${filters}\nrm -f "$__log"; ( exit $__ec ); }`
    const rewritten = raw.slice(0, c.start) + (c.start > 0 && !/\s$/.test(raw.slice(0, c.start)) ? ' ' : '') + group + raw.slice(c.end)
    return {
      kind: 'rewrite',
      rule: 'script-piped',
      command: rewritten,
      notes: [...notes, `rewrote \`pnpm ${script} | ${filters}\` so the filters read a log and the command keeps \`pnpm ${script}\`'s real exit code. Run scripts without a pipe next time.`],
    }
  }
  for (const c of cls) {
    const h0 = head(raw, b, c.stages[0])
    const script = h0.name === 'pnpm' ? scriptOf(h0.args.map(a => a.text)) : null
    if (script === null || repo.scripts.every(s => s.name !== script)) continue
    const after = b.slice(c.end, c.end + 40)
    if (/^\s*\|\|\s*(?:true|:|echo)\b/.test(after) || (/^\s*;\s*true\s*$/.test(b.slice(c.end)))) {
      return deny('script-swallowed', `\`|| true\` after \`pnpm ${script}\` turns a failing run green. Let it fail: its exit code is the verdict.`)
    }
  }

  // Lanes do not write the board or generate migrations: both are serialized on main.
  if (sub) {
    // Owner ruling: a lane runs targeted checks only; whole-tree runs are the orchestrator's to schedule.
    for (const h of heads) {
      if (h.name !== 'pnpm') continue
      const words = h.args.map(a => a.text)
      const script = scriptOf(words)
      const rest = script === null ? [] : words.slice(words.indexOf(script) + 1).filter(w => !w.startsWith('-'))
      const wholeLint = script === 'lint:eslint' && (rest.length === 0 || rest.every(w => /^(?:packages|tooling|tests|scripts)\/?$/.test(w)))
      const wholeRun = (script === 'test' || script === 'test:tools' || script === 'test:ct' || script === 'test:ct:webkit' || script === 'typecheck') && rest.length === 0
      // Owner ruling: a lane may run one surface-walk case; a whole walk stays the orchestrator's.
      const oneSurfaceCase = script === 'e2e:surface' && words.some(w => w === '-g' || w === '--grep' || w.startsWith('--grep='))
      // The framework controls are a bounded CT-gallery run and the reader opens no browser; neither is a walk.
      const surfaceTool = script === 'e2e:surface:controls' || script === 'e2e:surface:read'
      // A coverage run that names its files for every suite it runs is targeted, like `pnpm test <files>`.
      const coverageSuites = (words.find(w => w.startsWith('--suites='))?.slice('--suites='.length).split(',') ?? ['node', 'ct', 'e2e']).filter(s => s !== '')
      const targetedCoverage = script === 'unwired' && rest[0] === 'coverage' && coverageSuites.every(s => words.some(w => w.startsWith(`--${s}=`) && w.length > s.length + 3))
      // Owner ruling: a lane runs scoped real-tree unwired runs in its worktree. A graph verb scoped by --files, the
      // literal `hits` search and the git-based verbs are scoped; an unscoped graph build or a whole-tree scan is not.
      const unwiredVerb = script === 'unwired' ? rest[0] : undefined
      const scopedFiles = words.some(w => w.startsWith('--files=') && w.length > '--files='.length)
      const scopedUnwired = unwiredVerb !== undefined && (UNWIRED_LIGHT_VERBS.has(unwiredVerb) || (UNWIRED_FILE_SCOPED_VERBS.has(unwiredVerb) && scopedFiles))
      const heavy = (script === 'unwired' && !targetedCoverage && !scopedUnwired) || script === 'lint' || (script !== null && /^e2e/.test(script) && !oneSurfaceCase && !surfaceTool)
      if (wholeLint || wholeRun || heavy) {
        return deny(
          'lane-whole-tree',
          `\`pnpm ${script}${rest.length === 0 ? '' : ` ${rest.join(' ')}`}\` is a whole-tree run, and whole-tree runs are the orchestrator's to schedule. Run the targeted form on what you touched: \`pnpm test <files>\`, \`pnpm test:ct <files>\`, \`pnpm typecheck <tsconfig paths>\`, \`pnpm lint:eslint <paths>\`, \`pnpm unwired coverage --suites=<list> --<suite>=<file>\` for each suite named, \`pnpm unwired <graph verb> --files=<prefix>\`, \`pnpm unwired hits\`, \`removed-keys\` and \`deliberate-stale\`; \`pnpm depcruise\` and \`pnpm knip\` stay allowed. Name the whole-tree checks you think are owed in your report.`,
        )
      }
    }
    for (const h of heads) {
      const words = h.args.map(a => a.text)
      if (h.name === 'pnpm' && scriptOf(words) === 'doc') {
        const verb = words.slice(words.indexOf('doc') + 1).find(w => !w.startsWith('-'))
        if (verb !== undefined && DOC_WRITES.has(verb)) {
          return deny('doc-write-lane', `\`pnpm doc ${verb}\` changes the board, which the orchestrator owns. Put the item's title, what, why and done in your report. \`pnpm doc new adr|plan|law\` in your own worktree still runs.`)
        }
      }
      const dk = h.name === 'drizzle-kit' ? words : words.includes('drizzle-kit') ? words.slice(words.indexOf('drizzle-kit') + 1) : null
      const dverb = dk?.find(w => !w.startsWith('-'))
      if (dverb !== undefined && DRIZZLE_WRITES.has(dverb)) {
        return deny('drizzle-kit-lane', `\`drizzle-kit ${dverb}\` from a lane collides with sibling lanes on migration numbers. Report the schema change; migrations are generated on main.`)
      }
    }
  }

  // ripgrep reads `-rln` as --replace with the value "ln": it silently rewrites output instead of listing.
  for (const h of heads) {
    if (h.name === 'rg' && h.args.some(a => /^-r[A-Za-z]/.test(a.raw))) {
      return deny('rg-replace-mangle', '`rg -r` glued to other flags (`-rln`) is `--replace` with the glued letters as its value, so rg rewrites matches instead of listing them, with no error. Use `rg -l`/`--files-with-matches`/`--count`; spell a real replacement `-r \'text\'`.')
    }
  }

  // Waiting. Claude Code already notifies on a background job's exit; a hand-rolled poll spends calls.
  const allLoops = loops(b)
  for (const l of allLoops) {
    if ((l.kind === 'while' || l.kind === 'until') && TASK_FILE.test(raw.slice(l.start, l.end))) {
      return deny('task-file-wait', `This loop waits on a task output file, and the harness already tells you when that task exits. ${WAIT_NEXT}`)
    }
  }
  for (const h of heads) {
    if (h.name === 'tail' && h.args.some(a => /^-[A-Za-z0-9]*[fF]|^--follow/.test(a.text)) && TASK_FILE.test(raw.slice(h.s.start, h.s.end))) {
      return deny('task-file-wait', `\`tail -f\` on a task output file waits for a notice that is coming anyway. ${WAIT_NEXT}`)
    }
  }
  if (!ctx.background && allLoops.some(l => (l.kind === 'while' || l.kind === 'until') && l.bodySleeps)) {
    return deny('wait-loop', `A foreground \`until\`/\`while\` loop with \`sleep\` blocks your turn and re-bills your whole context on every poll. ${WAIT_FORMS}`)
  }
  if (cls.length > 0 && cls.every(c => c.stages.length === 1 && /^\s*(?:true|:)\s*$/.test(b.slice(c.start, c.end)))) {
    return deny('true-filler', `A command that is only \`true\`/\`:\` does nothing and spends a call. ${WAIT_NEXT}`)
  }
  const sleepOnly =
    cls.length > 0 &&
    cls.some(c => head(raw, b, c.stages[0]).name === 'sleep') &&
    cls.every(c => {
      const n = head(raw, b, c.stages[0]).name
      return n === 'sleep' || n === 'true' || n === ':' || n === 'echo' || n === 'cd' || n === ''
    })
  if (sleepOnly) {
    return deny('sleep-only', `A command whose only work is \`sleep\` is a wait, backgrounded or not. ${WAIT_NEXT}`)
  }
  for (const l of allLoops) {
    if (l.kind !== 'while' && l.kind !== 'until') continue
    const cond = b.slice(l.start, l.doAt)
    if (/\b(?:pgrep|pidof)\b|\bps\b[^\n]*\|\s*grep/.test(cond) && /vitest|playwright|pnpm\s+(?:test|e2e|typecheck)|eslint/.test(raw.slice(l.start, l.doAt))) {
      return deny('pgrep-wait-loop', `A \`pgrep\`/\`ps | grep\` loop on a test runner matches every checkout on the box, so a sibling lane's run keeps you waiting. ${WAIT_FORMS}`)
    }
  }

  // Deletes and live databases put a person in front of the call.
  for (const c of cls) {
    for (const s of c.stages) {
      const h = head(raw, b, s)
      if (h.name === 'rm' && h.args.some(a => /^-[a-zA-Z]*[rR]/.test(a.text) || a.text === '--recursive')) {
        const vars = assigned(raw, b, cls, s.start)
        const targets = h.args.filter(a => !a.text.startsWith('-')).map(a => expand(a.text, vars))
        const unsafe = targets.filter(t => !RM_SAFE.test(t))
        if (unsafe.length > 0) {
          return ask('rm-rf-unsafe', `\`rm -r\` on ${unsafe.map(t => `\`${t}\``).join(', ')}, which is not scratch (tmp, scratchpad, node_modules, reports/, .claude/worktrees/, dist, coverage, .cache, *.bak). Uncommitted work there is unrecoverable. Re-read the path.`)
        }
      }
      if (h.name === 'sqlite3' && !/\/tmp\/|scratchpad|:memory:|\.bak\b|test/i.test(raw.slice(s.start, s.end))) {
        return ask(
          'sqlite-live',
          'Bare `sqlite3` on a live database under WAL can corrupt the running stack. Copy the `db`, `db-wal` and `db-shm` files to the scratchpad, then open the copy read-only: `sqlite3 -readonly <scratch>/<name>.db`.',
        )
      }
      if (h.name === 'sg' && h.args.some(a => /^(?:run|scan|-p|--pattern)$/.test(a.text))) {
        notes.push('Use `ast-grep`: `sg` is deprecated upstream and is `newgrp` on this box. Run both `-l ts` and `-l tsx`.')
      }
    }
  }

  // A foreground commit or merge runs the hooks, which often outlive the 120 s default. Refuse with the exact retry
  // rather than raising the timeout in place: an input changed after the auto-mode classifier read it gets no verdict,
  // so a rewrite here costs the same retry and adds a misleading refusal.
  if (ctx.timeout === undefined && !ctx.background) {
    const hooked = heads.some(h => h.name === 'git' && h.args.some(a => a.text === 'commit' || a.text === 'merge'))
    if (hooked) {
      return deny(
        'commit-timeout',
        'a foreground `git commit` or `git merge` runs the hooks, which often outlive the 120 s default. Send the same command again with `timeout: 600000`, or with `run_in_background: true`.',
      )
    }
  }
  return { kind: 'pass', rule: notes.length > 0 ? 'advisory' : null, notes }
}

/** A refusal when a stage runs, by some other spelling, a tool or entry file that a package script owns. */
function toolDoor(repo: Repo, h: { name: string; full: string; args: { text: string }[] }): string | null {
  const words = h.args.map(a => a.text)
  let thing: string | null = null
  let spelled = h.full
  if (h.name === 'npx' || h.name === 'pnpx') {
    thing = words.find(w => !w.startsWith('-'))?.replace(/^.*\//, '') ?? null
    spelled = `${h.name} ${thing ?? ''}`
  } else if (h.name === 'pnpm') {
    const script = scriptOf(words)
    // `pnpm exec <tool>` carries pnpm's heap floor and is the sanctioned way to pass a tool its own flags.
    if (script === null || words.includes('exec') || repo.scripts.some(s => s.name === script)) return null
    thing = script
    spelled = `pnpm ${script}`
  } else if (h.name === 'node' || h.name === 'bash' || h.name === 'sh') {
    thing = words.find(w => !w.startsWith('-')) ?? null
    spelled = `${h.name} ${thing ?? ''}`
  } else if (repo.bins.has(h.name)) {
    thing = h.name
  }
  if (thing === null) return null
  const doors = doorsFor(repo, thing, words)
  if (doors.length === 0) return null
  const list = doors.slice(0, 4).map(s => `\`${spell(s)}\` (runs \`${s.cmd.length > 90 ? `${s.cmd.slice(0, 90)}…` : s.cmd}\`)`).join('; ')
  return `\`${spelled.trim()}\` runs ${thing} outside the package script that runs it, so it skips that script's config, flags and environment. Use ${list}. Pass extra arguments after the script name; \`pnpm exec ${thing.replace(/^.*\//, '')} …\` is the escape hatch when you need the tool's own CLI.`
}

/** The pnpm script a `pnpm …` call runs, past pnpm's own options and `run`. */
function scriptOf(words: string[]): string | null {
  let i = 0
  while (words[i]?.startsWith('-')) i += ['-C', '--dir', '--filter', '-F'].includes(words[i]) ? 2 : 1
  if (words[i] === 'run') i++
  if (words[i] === 'exec') return words[i + 1] ?? null
  return words[i] ?? null
}

/** The target of a command that is only a status read (`tail log`, `ps -p PID`), else null. */
export function statusTarget(command: string): string | null {
  const b = blank(command)
  const cls = clauses(b)
  if (cls.length !== 1 || cls[0].stages.length !== 1) return null
  const h = head(command, b, cls[0].stages[0])
  const isRead =
    ['tail', 'head', 'cat', 'wc', 'grep', 'egrep', 'fgrep'].includes(h.name) ||
    (h.name === 'ps' && h.args.some(a => a.text === '-p')) ||
    (h.name === 'kill' && h.args[0]?.text === '-0')
  if (!isRead) return null
  const args = h.args.filter(a => !/^\d*>&\d+$/.test(a.text))
  return `${h.name} ${args.at(-1)?.text ?? ''}`
}

/** A background until/while loop that waits: the text a duplicate would share, else null. */
export function waiterKey(command: string): string | null {
  const b = blank(command)
  const l = loops(b).find(x => (x.kind === 'while' || x.kind === 'until') && x.bodySleeps)
  if (l === undefined) return null
  const cond = command.slice(l.start, l.doAt)
  // The longest quote-free run in the condition (a path, a pid file) is what a pgrep can find again.
  const runs = cond.match(/[A-Za-z0-9_./-]{8,}/g) ?? []
  return runs.sort((x, y) => y.length - x.length)[0] ?? null
}
