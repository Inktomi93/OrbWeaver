# Hiding shapes and the checker census

A syntax census matches text and node shapes. The shapes below hide a site from it, or show it a site that is not one. `pnpm unwired graph-sites` lists sites from the TypeScript 7.1 checker over the merged program, so it is the second census method for any shape that depends on a binding or a type.

## The checker census

```bash
pnpm unwired graph-sites --files=<prefix> '<path>#<declaration path>' --out=<scratch>/sites.json
pnpm unwired graph-sites --files=<prefix> --type='<path>#<TypeName>' --out=<scratch>/sites.json
```

- `--files` here limits the files `graph-sites` walks and checks. No other verb narrows its walk. On `graph-verify` and on `pnpm unwired all` with the `graph`, `codes` and `css` scans, `--files` only filters the reported rows of a whole-tree build. Read a usage verdict from those runs, never from `graph-sites`.
- A symbol target lists every find-references site, then the uses of each local the target is destructured or assigned into, to any depth.
- A member target also lists its quoted spellings the checker ties to it, and each constant that spells it with the element accesses that constant keys. This pass needs a git checkout; `stringKeys` says whether it ran.
- A type target lists the type's own references, then every identifier and call the checker types as it, and every string literal its context types as it.
- Each site carries `key`, `kind`, `context`, `hides`, and a `rowKey` at a declaration, import or export. The JSON header holds the key rule and the kind list.
- `textOnly` lists each occurrence of the name on a line that holds no site, by the literal search's kinds (`HIT_KINDS` in `tooling/src/unwired/engine/literal-hits.ts`): a string, a template, a comment, a doc comment, a doc, a config key or value, and the rest. TypeScript lines keep to `--files`. Every other file counts across the tracked tree, grouped by extension, since a doc, a style sheet or a config is where a text control finds what the checker cannot. Explain each one; a string is what a rename misses.
- The text pass prints what it read: the tracked files searched, the files matched, the ignored paths left out and the `git grep` it ran.
- `control` must be `declaration-found` when the target's file is in scope. Any other value means the run has no verdict.
- `--in-scope=ctx,deps` lists, per site, the names the checker resolves at it. Use it to choose a binder or a `$IN_SCOPE` name.
- `--check=<file>` takes the keys a codemod touched, one per line. It prints `confirmed`, `refuted` or `unresolved` for each, and exits 1 on any refuted or unresolved key.
- `--coupled` builds the whole graph first, then lists each declaration the graph ties the target to: twins, overrides, `satisfies` checks, derivations, flows and column flows. A codemod that changes the target changes these too. `coupledLeftOut` names each relation the closure does not follow.
- `--coupled` peaks near 31 GB on the whole tree (Node 17.6 GB, compiler 13.6 GB). Only main runs it, and it runs alone.
- `--reconcile=<dry run jsonl>` joins the codemod's keyed matches with the plan. `--explained=<file>` holds one `<key> <reason>` line for each one-sided key. The codemod skill's dry-run step shows the run.
- `--provenance` blames each site and text-only line: the commit that last wrote it, its date, its subject and its `Closes:` and `Refs:` ids, with the enclosing symbol path and `--context=<n>` lines on each side. Blame walks past sweeps (a merge, a codemod, a format pass, or a commit over `--sweep-files=<n>` files) unless `--no-ignore-sweeps` is given. The `profile blame` line prints the files blamed, the wall time and the sweeps passed.
- `--trial=<dry run jsonl> --trial-target=<the dry run's -t>` loads a dry run's edits into a throwaway snapshot. It reports each new error with its kind, the edited file that causes it, and the planned site it sits on.

### The site key

A key is `<path>#<enclosing names>#<reference kind>#<ordinal>`. `enclosingNames` and `keySites` in `tooling/src/unwired/questions/site-plan.ts` are its one home; a codemod computes the same key from syntax.

- A function, generator, method, accessor or class declaration names itself. A constructor names itself `constructor`.
- A variable declarator or object literal member names itself when its value is an arrow or a plain function expression.
- A declaration with no body, an abstract class, a class field and a generator expression name nothing.
- `module` stands for no enclosing name.
- The ordinal counts the sites of the same kind in that scope, in source order. A module-level call beside its import specifier is the scope's first call, so the kind in the key keeps the two apart: `#module#import#0` and `#module#call#0`.
- A plan that keys two sites alike is refused.

## The shapes

| Shape | Example | `graph-sites` |
| - | - | - |
| Barrel re-export | `export { getLog } from "./logger.ts"`, then `import { getLog } from "#foundation/observability"` | Finds both: `export` and `import` sites in the target's own group |
| Renaming import or export | `import { getLog as log } from "./logger.ts"` | Finds it; `hides` holds `alias`, and `group` names the alias |
| Destructured module or object | `const { getLog } = await import("#foundation/observability")` | Finds the binding (`destructure`) and its uses (`rebound`) |
| Alias by assignment | `const make = getLog; const run = make; run(base)` | Finds the uses at every step (`rebound`) |
| Value handed whole | `wrap(getLog)`, `call(...[getLog])` | Finds it; `hides` holds `hand-off` |
| Type query | `ReturnType<typeof getLog>` | Finds it as kind `type` |
| Doc link | `{@link getLog}` | Finds it as kind `doc` |
| Same-named local or parameter | `(getLog: PluginService["getLog"]) => getLog(input)` | Leaves it out, and `textOnly` lists its line; a text census counts it |
| Value typed with no annotation | `const copy = pick();` where `pick` returns the target type | Type mode finds `copy` and the call |
| Literal typed by its context | `only("host")` where `only` takes the target type | Type mode finds the literal |
| Union that holds the type | `given: Role \| undefined` | Type mode finds it with `match: within` |
| Assertion chain | `(row.role as Role)!` | Finds the name; the `context` signature shows `wrap(!,as)` |
| Shorthand property | `{ getLog }` | Finds it as kind `value`; a rename must expand it to `getLog: log` |
| Computed key through a constant | `row[ROLE_KEY]` with `const ROLE_KEY = "role"` | Finds the access (`computed-key`) and the constant's string (`string-key`) |
| String key under `keyof` | `Pick<Row, "role">`, `field(row, "role")`, `"role" in row` | Finds it (`string-key`) beside a value or type that holds the member |
| String handed to a plain `string` parameter | `note(row, "role")` | Leaves it out, and `textOnly` lists its line |
| Constant through a second binding | `const key = ROLE_KEY; row[key]` | Misses it: a constant is followed to its own element accesses only |
| Spread into a literal | `{ ...row, role: "host" }` | Misses the members the spread carries; use a syntax rule |
| Opaque slot | `bag[key] = row.role` with `bag: Record<string, unknown>` | Type mode loses the type past the slot; plan the write site by hand |
| Drizzle column copy | `db.insert(chats).values({ role: input.role })` | Finds the read; the column read-back carries the value on, so follow the column |
| Type built apart with the same shape | a Drizzle row's `role` typed by its column, beside a contract type | Type mode matches by type identity only; search the other type as its own target |
| Raw SQL, script text or selector | `` sql`… role = 'host'` ``, `data-role="host"` | Misses it; use a string rule |
| Non-literal dynamic import | `await import(path)` | Misses it; no tool resolves the module |
| World apart from the merged program | a file only `packages/showcase-plugins/tsconfig.author-ui.json` holds | Misses it; `worldsApart` names the world, so census it by syntax |

## Fixture rows

Add a fixture case for each shape a codemod's census found. The rows in the skill's fixture matrix cover the shapes every codemod meets.
