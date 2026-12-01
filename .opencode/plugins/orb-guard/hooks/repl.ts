// The REPL tool's script, judged before it runs. The engine shows the guard each `$` command a script dispatches, but
// not the script itself, so the flow hazards live here: a `.cwd` that moves the session, a `cd` inside `$`, a commit
// that runs after a check it never read, eval, and a lane staging everything.
import { blank, clauses, head } from './shell.ts'

export type ScriptCtx = { agentId?: string }
export type ScriptVerdict =
  | { kind: 'deny'; rule: string; reason: string; notes: string[] }
  | { kind: 'pass'; rule: string | null; notes: string[] }

interface ShellText {
  text: string
  start: number
  end: number
}

const SHELL_TEMPLATE = /\$`([^`]*)`/g
const CHECK = /\bpnpm\s+(?:test(?::[\w:-]+)?|typecheck|lint(?::[\w:-]+)?|depcruise|knip(?::prod)?|e2e[\w:-]*|unwired)\b/
const READ_EXIT = /exitCode|\.ok\b|\bstatus\s*[!=]==|\bthrow\b|\bif\s*\(|&&|\|\|/

function shellTexts(code: string): ShellText[] {
  const out: ShellText[] = []
  for (const m of code.matchAll(SHELL_TEMPLATE)) {
    const start = m.index ?? 0
    out.push({ text: m[1], start, end: start + m[0].length })
  }
  return out
}

/** Blank JS strings, template text and comments, keeping offsets: `eval` mentioned in a string or a comment is not a
 *  call. The shell templates the other rules read are text here too, which is right: `eval` in a shell string is data. */
function codeOnly(code: string): string {
  const out = code.split('')
  let quote: string | null = null
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (quote !== null) {
      if (ch === '\\') {
        out[i] = ' '
        if (i + 1 < code.length && code[i + 1] !== '\n') out[i + 1] = ' '
        i++
        continue
      }
      if (ch === quote) {
        quote = null
        out[i] = ' '
        continue
      }
      if (ch !== '\n') out[i] = ' '
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      out[i] = ' '
      continue
    }
    if (ch === '/' && code[i + 1] === '/') {
      while (i < code.length && code[i] !== '\n') out[i++] = ' '
      i--
      continue
    }
    if (ch === '/' && code[i + 1] === '*') {
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) out[i++] = ' '
      if (i < code.length) {
        out[i] = ' '
        out[i + 1] = ' '
        i++
      }
    }
  }
  return out.join('')
}

/** Every command a template runs: its head word and the words after it. */
function commandsOf(text: string): { name: string; args: string[] }[] {
  const b = blank(text)
  return clauses(b).flatMap(c => c.stages.map(s => head(text, b, s))).map(h => ({ name: h.name, args: h.args.map(a => a.text) }))
}

function gitVerb(command: { name: string; args: string[] }): { verb: string | undefined; rest: string[] } {
  if (command.name !== 'git') return { verb: undefined, rest: [] }
  let at = 0
  while (command.args[at]?.startsWith('-')) at += ['-C', '-c', '--git-dir', '--work-tree'].includes(command.args[at]) ? 2 : 1
  return { verb: command.args[at], rest: command.args.slice(at + 1) }
}

export function classifyScript(code: string, ctx: ScriptCtx): ScriptVerdict {
  const sub = ctx.agentId !== undefined
  const notes: string[] = []
  const shells = shellTexts(code)

  // `.cwd` moves the one shell every later command shares; a path argument moves it with no shell at all.
  if (/\.cwd\s*\(/.test(code)) {
    return {
      kind: 'deny',
      rule: 'repl-cwd',
      reason:
        '`.cwd(<path>)` moves the script’s working directory, and the session keeps it afterwards. Leave the cwd alone and put the directory on the command: `git -C <abs path> …`, `env -C <abs path> <command>`, a tool’s `--dir`, or an absolute path. A lane runs from its worktree root.',
      notes,
    }
  }

  // A `cd` inside a `$` command moves the same shell the script runs in.
  for (const shell of shells) {
    for (const command of commandsOf(shell.text)) {
      if (command.name === 'cd' || command.name === 'pushd' || command.name === 'popd') {
        return {
          kind: 'deny',
          rule: 'repl-cd',
          reason:
            'A `cd` inside a `$` command moves the script’s shell, and the session keeps that directory afterwards. Put the directory on the command instead: `git -C <abs path> …`, `env -C <abs path> <command>`, or the shell tool’s own working-directory argument where it has one.',
          notes,
        }
      }
    }
  }

  if (/\beval\s*\(|new\s+Function\s*\(/.test(codeOnly(code))) {
    return {
      kind: 'deny',
      rule: 'repl-eval',
      reason:
        '`eval` runs text the guard cannot read, so it can turn any refused shape into a call it never saw. Write the call itself: the tool you meant (`tools.<name>(…)`) or the command in `$`…``.',
      notes,
    }
  }

  // Staging everything sweeps sibling-lane debris: a lane gets the pathspec refusal, a main session a note.
  for (const shell of shells) {
    for (const command of commandsOf(shell.text)) {
      const { verb, rest } = gitVerb(command)
      if (verb === 'add' && rest.some(w => w === '-A' || w === '--all' || w === '.')) {
        if (sub) {
          return {
            kind: 'deny',
            rule: 'repl-add-all',
            reason:
              'A lane never stages everything: `git add -A` takes sibling lanes’ and the orchestrator’s uncommitted files with it. Stage by pathspec: `git add <paths>` after reading `git status --short`.',
            notes,
          }
        }
        notes.push('`git add -A`/`.` stages everything, including sibling-lane debris. Stage by pathspec: `git add <paths>`.')
      }
    }
  }

  // A commit after a check with nothing reading the check's exit code lands work whose checks failed.
  for (let i = 0; i < shells.length; i++) {
    if (!CHECK.test(shells[i].text)) continue
    const check = shells[i]
    const commit = shells.find((s, j) => j > i && commandsOf(s.text).some(c => gitVerb(c).verb === 'commit'))
    if (commit === undefined) continue
    const between = code.slice(check.end, commit.start)
    if (READ_EXIT.test(between)) continue
    return {
      kind: 'deny',
      rule: 'repl-unchecked-commit',
      reason:
        `The \`git commit\` runs whether or not the check above passed: nothing reads the check's exit code between them. Keep the result and stop on it: \`const r = await $\`pnpm test …\`; if (r.exitCode !== 0) throw new Error(r.text)\`, then commit.`,
      notes,
    }
  }

  return { kind: 'pass', rule: notes.length > 0 ? 'advisory' : null, notes }
}
