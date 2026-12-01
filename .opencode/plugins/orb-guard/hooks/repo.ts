// What the repo itself says about how its tools run: every workspace package.json script, and what each one
// executes. Nothing here is a hand list: a tool's door is whichever script runs it.

export type Script = { pkg: string | null; name: string; cmd: string; runs: Set<string> }
export type Repo = { scripts: Script[]; bins: Set<string>; stamp: string }

export const EMPTY_REPO: Repo = { scripts: [], bins: new Set(), stamp: '' }

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
// npm runs these itself around install and publish; nobody types them, so they are never a door.
const LIFECYCLE = /^(?:pre|post)?(?:install|prepare|prepublish(?:Only)?|publish|pack|uninstall|version)$/

/** What one script command executes: binaries by name, files by path, and `pnpm:<script>` for a script it
 *  calls. A `node <wrapper> <tool> …` also counts the tool, so a niced or timed wrapper keeps its tool. */
export function runsOf(cmd: string): Set<string> {
  const runs = new Set<string>()
  for (const segment of cmd.split(/&&|\|\||;|\|/)) {
    const words = segment.trim().split(/\s+/).filter(w => w !== '' && !ASSIGN.test(w))
    const head = words[0]
    if (head === undefined) continue
    const args = words.slice(1).filter(w => !w.startsWith('-'))
    if (head === 'node' || head === 'bash' || head === 'sh') {
      if (args[0] !== undefined) runs.add(args[0])
      if (args[1] !== undefined && !args[1].includes('/') && !args[1].includes('.')) runs.add(args[1])
    } else if (head === 'pnpm') {
      const rest = words.slice(1)
      let i = 0
      while (rest[i]?.startsWith('-')) i += rest[i] === '--filter' || rest[i] === '-F' || rest[i] === '-C' ? 2 : 1
      if (rest[i] === 'run') i++
      if (rest[i] === 'exec') runs.add(rest[i + 1] ?? '')
      else if (rest[i] !== undefined) runs.add(`pnpm:${rest[i]}`)
    } else {
      runs.add(head.replace(/^.*\//, ''))
    }
  }
  runs.delete('')
  return runs
}

/** Fold in the tools a script's entry file spawns: a quoted binary name inside the file it runs. */
export function addSpawned(script: Script, fileText: string, bins: Set<string>): void {
  // A bare name (`spawn("eslint", …)`) or a path ending in `/bin/<name>` (`node_modules/x/bin/tsc`).
  for (const m of fileText.matchAll(/["'`](?:[^"'`\s]*\/bin\/)?([a-z][\w.-]*)["'`]/g)) {
    if (bins.has(m[1])) script.runs.add(m[1])
  }
}

/** Scripts that run `thing` (a binary name or an entry path). The script sharing the most words with what
 *  the agent typed comes first (a CT config names `test:ct`, not `e2e`), then root scripts, then the rest. */
export function doorsFor(repo: Repo, thing: string, typed: readonly string[] = []): Script[] {
  const norm = thing.replace(/^\.\//, '')
  // Only a path or a config file says which script was meant; shared flags say nothing.
  const score = (s: Script) => typed.filter(w => !w.startsWith('-') && /[./]/.test(w) && s.cmd.includes(w)).length
  return repo.scripts
    .filter(s => !LIFECYCLE.test(s.name) && [...s.runs].some(r => r === norm || r.replace(/^\.\//, '') === norm))
    .sort((a, b) => score(b) - score(a) || (a.pkg === null ? 0 : 1) - (b.pkg === null ? 0 : 1))
}

export function spell(s: Script): string {
  return s.pkg === null ? `pnpm ${s.name}` : `pnpm --filter ${s.pkg} ${s.name}`
}
