// A small shell reader for the guard: enough structure to find each command's head and the loops around it.
// Quoted text, comments and heredoc bodies are blanked to spaces (same length), so a rule never fires on a
// commit message or a heredoc, and every index into the blanked text is an index into the raw text.

export type Stage = { start: number; end: number }
export type Clause = { start: number; end: number; stages: Stage[]; bg: boolean }
export type Token = { text: string; raw: string; start: number; end: number }
export type Loop = { kind: 'while' | 'until' | 'for' | 'select'; start: number; doAt: number; end: number; bodySleeps: boolean }

/** Blank quoted spans, comments and heredoc bodies. Newlines survive so clause boundaries stay put. */
export function blank(cmd: string): string {
  const out = cmd.split('')
  const pending: { delim: string; strip: boolean }[] = []
  let quote: '"' | "'" | null = null
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]
    if (quote !== null) {
      if (quote === '"' && ch === '\\') {
        out[i] = ' '
        if (i + 1 < cmd.length && cmd[i + 1] !== '\n') out[i + 1] = ' '
        i++
        continue
      }
      if (ch === quote) quote = null
      if (ch !== '\n') out[i] = ' '
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      out[i] = ' '
      continue
    }
    if (ch === '#' && (i === 0 || /\s/.test(cmd[i - 1]))) {
      while (i < cmd.length && cmd[i] !== '\n') out[i++] = ' '
      i--
      continue
    }
    if (ch === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      const m = /^<<(-?)\s*(['"]?)([A-Za-z0-9_]+)\2/.exec(cmd.slice(i))
      if (m) {
        pending.push({ delim: m[3], strip: m[1] === '-' })
        i += m[0].length - 1
      }
      continue
    }
    if (ch === '\n' && pending.length > 0) {
      let at = i + 1
      for (const { delim, strip } of pending.splice(0)) {
        while (at < cmd.length) {
          const nl = cmd.indexOf('\n', at)
          const stop = nl === -1 ? cmd.length : nl
          const line = cmd.slice(at, stop)
          const isEnd = (strip ? line.replace(/^\t+/, '') : line) === delim
          for (let j = at; j < stop; j++) out[j] = ' '
          at = stop + 1
          if (isEnd) break
        }
      }
      i = at - 1
    }
  }
  return out.join('')
}

/** Split blanked text into clauses (`&&`, `||`, `;`, newline, a backgrounding `&`) and pipe stages. */
export function clauses(b: string): Clause[] {
  const out: Clause[] = []
  let start = 0
  let stageStart = 0
  let stages: Stage[] = []
  const end = (at: number, bg: boolean) => {
    stages.push({ start: stageStart, end: at })
    if (b.slice(start, at).trim() !== '') out.push({ start, end: at, stages, bg })
    stages = []
  }
  // Depth inside `$( … )` or backticks: their operators belong to the substituted command, not this one.
  let sub = 0
  let tick = false
  for (let i = 0; i < b.length; i++) {
    const c = b[i]
    const n = b[i + 1]
    if (c === '$' && n === '(') {
      sub++
      i++
      continue
    }
    if (c === '`') {
      tick = !tick
      continue
    }
    if (sub > 0) {
      if (c === '(') sub++
      else if (c === ')') sub--
      continue
    }
    if (tick) continue
    if ((c === '&' && n === '&') || (c === '|' && n === '|')) {
      end(i, false)
      i++
      start = stageStart = i + 1
    } else if (c === ';' || c === '\n') {
      end(i, false)
      start = stageStart = i + 1
    } else if (c === '&' && b[i - 1] !== '>' && n !== '>') {
      end(i, true)
      start = stageStart = i + 1
    } else if (c === '|') {
      stages.push({ start: stageStart, end: i })
      if (n === '&') i++
      stageStart = i + 1
    }
  }
  end(b.length, false)
  return out
}

function unquote(raw: string): string {
  return raw.replace(/'([^']*)'/g, '$1').replace(/"((?:[^"\\]|\\.)*)"/g, (_m, s: string) => s.replace(/\\(.)/g, '$1'))
}

/** Words of one stage, located on the blanked text and read off the raw text (quotes removed). */
export function words(raw: string, b: string, s: Stage): Token[] {
  const tokens: Token[] = []
  // A quoted word is blank in `b`, so walk the raw text with a quote-aware splitter instead.
  let i = s.start
  while (i < s.end) {
    while (i < s.end && /\s/.test(raw[i])) i++
    if (i >= s.end) break
    const from = i
    let q: string | null = null
    while (i < s.end) {
      const ch = raw[i]
      if (q === null && /\s/.test(ch)) break
      if (q === null && (ch === '"' || ch === "'")) q = ch
      else if (q !== null && ch === q && raw[i - 1] !== '\\') q = null
      i++
    }
    const r = raw.slice(from, i)
    tokens.push({ raw: r, text: unquote(r), start: from, end: i })
  }
  void b
  return tokens
}

const LEAD = new Set(['(', '{', 'do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', 'command', 'time', 'exec', 'nohup', 'setsid'])
const WRAPPER_ARGS: Record<string, Set<string>> = {
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
  nice: new Set(['-n', '--adjustment']),
  env: new Set(['-u', '-C', '-S', '--unset', '--chdir', '--split-string']),
}

/** Index of the command word in `tokens`, past group openers, reserved words, env assignments and the
 *  timeout/nice/env/setsid/nohup wrappers with their own flags. */
export function headIndex(tokens: Token[]): number {
  let i = 0
  for (;;) {
    const t = tokens[i]?.text.replace(/^[({]+/, '')
    if (t === undefined) return i
    if (t === '' || LEAD.has(t) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
      i++
      continue
    }
    const base = t.replace(/^.*\//, '')
    const flags = WRAPPER_ARGS[base]
    if (flags === undefined) return i
    i++
    while (tokens[i] !== undefined) {
      const w = tokens[i].text
      if (/^\d+[a-z]?$/.test(w) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i++
      else if (w.startsWith('-')) i += flags.has(w) ? 2 : 1
      else break
    }
  }
}

/** The command word (path stripped) and the words after it. */
export function head(raw: string, b: string, s: Stage): { name: string; full: string; args: Token[] } {
  const tokens = words(raw, b, s)
  const at = headIndex(tokens)
  const full = (tokens[at]?.text ?? '').replace(/^[({]+/, '').replace(/[)}]+$/, '')
  return { name: full.replace(/^.*\//, ''), full, args: tokens.slice(at + 1) }
}

const LOOP_WORD = /(?:^|[;&|\n({]|\bdo\b|\bthen\b|\belse\b)\s*(while|until|for|select)\b/g
const SLEEP_CMD = /(?:^|[;&|\n({]|\bdo\b|\bthen\b|\belse\b)\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(?:\S*\/)?sleep\b/

/** Every loop in the blanked text, closed at its own `done` with nesting counted. */
export function loops(b: string): Loop[] {
  const found: Loop[] = []
  for (const m of b.matchAll(LOOP_WORD)) {
    const kind = m[1] as Loop['kind']
    const start = (m.index ?? 0) + m[0].length - kind.length
    const doMatch = /\bdo\b/.exec(b.slice(start))
    if (doMatch === null) continue
    const doAt = start + doMatch.index
    let depth = 1
    let end = b.length
    const re = /\b(while|until|for|select|done)\b/g
    re.lastIndex = doAt + 2
    for (let t = re.exec(b); t !== null; t = re.exec(b)) {
      if (t[1] === 'done') {
        depth--
        if (depth === 0) {
          end = t.index + 4
          break
        }
      } else depth++
    }
    found.push({ kind, start, doAt, end, bodySleeps: SLEEP_CMD.test(b.slice(doAt, end)) })
  }
  return found
}

/** `$( … )` bodies and `bash -c '…'` / `sh -c` / `eval` operands: commands that run but hide in quotes. */
export function nested(raw: string): string[] {
  const out: string[] = []
  let quote: string | null = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (ch === "'" && quote === null) {
      quote = "'"
      continue
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"'
      continue
    }
    if (ch === '$' && raw[i + 1] === '(' && raw[i + 2] !== '(') {
      let depth = 0
      for (let j = i + 2; j < raw.length; j++) {
        if (raw[j] === '(') depth++
        else if (raw[j] === ')') {
          if (depth === 0) {
            out.push(raw.slice(i + 2, j))
            break
          }
          depth--
        }
      }
    }
  }
  for (const m of raw.matchAll(/(?:^|[\s;&|(])(?:\S*\/)?(?:bash|sh|zsh|dash)\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c\s+('([^']*)'|"((?:[^"\\]|\\.)*)")/g)) {
    out.push(m[2] ?? m[3].replace(/\\(.)/g, '$1'))
  }
  for (const m of raw.matchAll(/(?:^|[\s;&|(])eval\s+('([^']*)'|"((?:[^"\\]|\\.)*)")/g)) {
    out.push(m[2] ?? m[3].replace(/\\(.)/g, '$1'))
  }
  return out.filter(s => s.trim() !== '')
}

/** `NAME=value` assignments that lead a clause, in order, so `SP=/tmp/x; rm -rf "$SP"` resolves. */
export function assigned(raw: string, b: string, cls: Clause[], before: number): Map<string, string> {
  const vars = new Map<string, string>()
  for (const c of cls) {
    if (c.start >= before) break
    for (const t of words(raw, b, c.stages[0])) {
      const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(t.text)
      if (m === null) break
      const value = expand(m[2], vars)
      if (/[$`]/.test(value)) vars.delete(m[1])
      else vars.set(m[1], value)
    }
  }
  return vars
}

export function expand(text: string, vars: Map<string, string>): string {
  // `${V:?}`, `${V?msg}`, `${V:-d}` and `${V=d}` all yield V's value when V is set, and the guarded `${V:?}` form is
  // the one the harness's own rm safety check asks for; `${V:+x}` yields something else, so it stays unexpanded.
  return text.replace(/\$\{([A-Za-z_]\w*)(?::?[?=-][^}]*)?\}|\$([A-Za-z_]\w*)/g, (whole, a?: string, c?: string) => vars.get(a ?? c ?? '') ?? whole)
}

/** Resolve `path` against `base` and normalize `.`/`..`: the guard compares a `git -C` target with a checkout root. */
export function resolvePath(base: string, path: string): string {
  const full = path.startsWith('/') ? path : `${base}/${path}`
  const parts: string[] = []
  for (const segment of full.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return `/${parts.join('/')}`
}

/** Two paths name the same directory once trailing slashes and `.`/`..` are gone. */
export function samePath(a: string, b: string): boolean {
  return resolvePath('/', a).replace(/\/$/, '') === resolvePath('/', b).replace(/\/$/, '')
}
