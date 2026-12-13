# Transform API

The API a transform under `tooling/src/codemods/*/scripts/` uses, as the pinned `codemod` CLI declares it. The declarations ship in the `codemod` package (`node_modules/codemod/types/`); `tooling/src/codemods/tsconfig.json` loads them with `"types": ["codemod"]`. Workflows, tasks and testing live in `reference/workflow.md`. Lookups across files live in `reference/semantic.md`.

## Modules

Import from `codemod/<name>`. The older `codemod:<name>` spelling names the same module.

| Module | Exports | Use here |
| - | - | - |
| `codemod/ast-grep` | `parse`, `parseAsync`, `astGrep`; types `Codemod`, `GetSelector`, `RuleConfig`, `SgRoot`, `SgNode`, `Edit`, `TransformOptions`, `TransformResult`, `TransformData`, `WriteOptions` | every transform |
| `codemod/ast-grep/langs/<lang>` | per-language node types, the type argument of `Codemod<T>`, `SgNode<T>` and `parse<T>` | every transform |
| `codemod/files` | `files` (`read`, `exists`, `list`), `createFile`, `moveFile`, `deleteFile` | plan files read from the target |
| `codemod/runtime` | `progress`, `warn`, `setCurrentUnit`, `failFile`, `failStep`, `isCanceled` | skip reasons and refusals |
| `codemod/semantic` | `symbols`, `types`, `dataflow`, `crawl`, `mutations`, `callGraph`, `entryPoints`, `lookup`, `join`, `resolveExport`, `publicSpecifiers`, `hasTopLevelEffects` (experimental) | binding proofs; see `reference/semantic.md` |
| `codemod/ast-edit` | `code`, `replace`, `remove`, `insertBefore`, `insertAfter`, `ensureImport`, `freshName` (experimental) | template edits that stay valid where they land |
| `codemod/workflow` | `step`, `forEachFile`, `commitChanges`, `shell`, `http`, `shard`, `codemod`, `approval`, `choose`, `sleep`, `waitForEvent`, `fail` | `workflow.ts`; see `reference/workflow.md` |
| `codemod/testing` | `runWorkflow`, `runCallback`, `fixtures`, `assertTree` | Node.js tests of a workflow (experimental) |
| `codemod/compat` | `jssgFile`, `jssgWouldChange`, and the only declaration of `jssgTransform` | 1.x transforms only; do not use |
| `codemod/ai`, `codemod/deps`, `codemod/git` | `ask`, `agent`, `generate`; manifest and lockfile reads and edits; `branch`, `commit`, `pullRequest` | not used: a rewrite here stays deterministic and never commits |
| `codemod/host`, `codemod/vite`, `codemod/protocol`, `codemod/register` | the Node.js host, a Vite plugin for the `codemod:` spelling, the JSONL event types, a loader | not used |

`codemod/main` and `codemod/langs/*` are deprecated aliases of `codemod/ast-grep` and `codemod/ast-grep/langs/*`. `codemod/metrics` and `codemod/llm` are removed; a transform reports counts as data.

A transform may also import `path` and the other Node-style modules the sandbox declares. `fs` reads stay inside the target. An `fs` write needs the `fs` capability; see "Capabilities".

## Transform contract

```ts
import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";

const RULE: RuleConfig<TS> = { rule: { pattern: "oldCall($$$ARGS)" } };

export const getSelector: GetSelector<TS> = () => RULE;

const codemod: Codemod<TS> = async (root, options) => {
  // options.params, options.language, options.targetDir, options.matches, options.matrixValues, options.dryRun
  const top = root.root();
  const edits = top.findAll(RULE).map((node) => node.replace("newCall()"));
  return { edit: edits.length > 0 ? top.commitEdits(edits) : null, data: { edits: edits.length } };
};
export default codemod;
```

- Return a string for new text, `null` for no change, or `{ edit, data }`. `data` is any JSON value. Other keys on the result are an error.
- `TransformData` is an index-signature JSON type. An interface value does not satisfy it; return an object literal or a type alias.
- `Codemod<T>` returns a `Promise`. Return `Promise.resolve(...)` from a function with no `await`, because Biome refuses an `async` function without one.
- `getSelector` skips files with no match. `tooling/src/codemods/run-transform.ts` applies it before it calls the transform, as a workflow run needs.
- Wrap a transform that counts with `withCounts` from `tooling/src/codemods/tally.ts`, and call `count(metric, label)` per edit and per skip. The counts go out as the file's data, `{ metric: { label: count } }`.

## Rule object

| Key | Meaning |
| - | - |
| `pattern: "import $NAME from $SRC"` | code with `$META` single captures and `$$$MULTI` spread captures; `$NAME:kind` restricts a capture to one node kind |
| `kind: "import_statement"` | tree-sitter node kind; list them with `pnpm codemod ai node-types <language>` |
| `regex: "^foo$"` | matches the node text; use it on leaves |
| `has: { field: "source", ... }` | a child, optionally in a named field; add `stopBy: "end"` for any descendant |
| `inside: { kind: ... }` | an ancestor; `stopBy: "end"` for any ancestor |
| `precedes`, `follows` | a sibling after or before |
| `any: [...]`, `all: [...]`, `not: {...}`, `matches: "util-id"` | composition; `utils` holds reusable rules |
| `constraints: { NAME: { regex } }` | restrict a capture |

## SgRoot

| Member | Use |
| - | - |
| `root()` | the program node |
| `filename()`, `relativeFilename()`, `source()` | the file's path and text |
| `nodeByKey(key)` | the typed node a `node.key()` names in this root, or `null` (experimental) |
| `builder` | node builders that print in the file's style; a built node goes wherever text does |
| `write(text, { check })` | save another file reached through a lookup; it throws on the current file |
| `rename(path)` | rename the current file, once per file |

## SgNode

| Group | Methods |
| - | - |
| search | `find(rule)`, `findAll(rule)`, `matches(rule)`, `inside(rule)`, `has(rule)` |
| walk | `parent()`, `children()`, `child(i)`, `next()`, `prev()`, `nextAll()`, `prevAll()`, `ancestors()`, `getRoot()` |
| fields | `field(name)`, `fieldChildren(name)` |
| facts | `text()`, `kind()`, `is(kind)`, `range()`, `id()`, `isNamed()`, `isLeaf()` |
| identity | `key()`, `equals(other)`, `toJSON()`; a key matches the same node across queries and roots (experimental) |
| captures | `getMatch("NAME")`, `getMultipleMatches("NAME")` |
| edit | `replace(text or built node)` returns an `Edit`; `commitEdits(edits, options)` returns the new text; `edited(edits)` returns the edited tree, parsed again (experimental) |

`range()` returns `{ start, end }` with `line`, `column` and `index`. `index` is a UTF-8 byte offset.

`node.definition()` and `node.references()` are gone. Ask `symbols(lang)` from `codemod/semantic`.

## Edits

```ts
interface Edit { startPos: number; endPos: number; insertedText: string }
```

- Positions are UTF-8 byte offsets. An empty `insertedText` deletes. Build edits from `node.replace()` or `node.range()`, never from string searches over `text()`.
- `commitEdits` throws when two edits overlap. The message names both ranges. Skip matches inside another match with `not: { inside: ... }` or `.inside()`.
- A returned text or a write that adds a syntax error fails the file: `edit produced a syntax error at <line>:<column>`.
- `{ overlaps: "first-wins" }` on `commitEdits`, `edited` and `commitChanges` keeps the first of two overlapping edits. Use it only when the first edit is always right, and name why in a comment.
- `{ check: false }` exists on `file.write`, `SgRoot.write` and `commitChanges`, not on `commitEdits` or a returned text. Use it only for syntax the grammar does not know yet.
- `commitChanges(changes)` from `codemod/workflow` commits edits in any file of the target plus `createFile`, `moveFile` and `deleteFile`, all or nothing (experimental). The Node.js host throws for it.

## Structured edits

`codemod/ast-edit` builds `Edit` values from templates (experimental):

| Function | Does |
| - | - |
| `code(template, values)` | a template whose `$NAME` holes take nodes; an edit inside a copied node lands in the copy |
| `replace(node, value, { comments })` | replace a node; adds braces or parentheses where the place needs them; `comments: "keep"` is the default |
| `remove(node)` | remove a node with its comments; in a list, the separator goes too |
| `insertBefore(node, value)`, `insertAfter(node, value)` | insert as a list item in a list, otherwise as a statement on its own line |
| `ensureImport(node, { from, name, default, namespace })` | the local name to use and the import edit, or `null` when the file already imports it; never merges into a type-only import |
| `freshName(node, name)` | `name`, or `name2`, `name3`, whichever the file does not use |

## Files

| Call | Does |
| - | - |
| `files.read(path)` | UTF-8 text, pending changes included; throws for a missing file |
| `files.exists(path)` | whether a file or directory exists |
| `files.list(glob)` | matching paths relative to the target, sorted |
| `createFile(path, text)`, `moveFile(from, to)`, `deleteFile(path)` | whole-file changes for `commitChanges`; `createFile` never overwrites |

A path is relative to the target, or absolute inside it. `files.read(join(options.targetDir, plan))` and `files.read(plan)` read the same file. A path outside the target throws.

## Capabilities

A transform under `jssg test` or `jssg run` gets the sandboxed `fs`: reads inside the target, no writes. A capability in `codemod.yaml` or a flag widens it:

| Capability | Flag | Gives |
| - | - | - |
| `fs` | `--allow-fs` | the real-disk `fs`, writes included; it removes the target guard |
| `fetch` | `--allow-fetch` | the `fetch` global |
| `child_process` | `--allow-child-process` | the `child_process` module |

- Without it, `fs.writeFileSync` throws: `needs the fs capability to write files: pass --allow-fs, or add "fs" to capabilities in codemod.yaml`.
- A `forEachFile` callback and its transforms get no capability inside `workflow.ts`. The docs say: "`--allow-fs`, `--allow-fetch`, `--allow-child-process` and `capabilities` in `codemod.yaml` no longer give callbacks anything".
- Prefer `commitChanges([createFile(path, text)])`, or return the sidecar as data, to an `fs` write. `tooling/src/codemods/class-token-to-prop/codemod.yaml` declares `fs` for its skip sidecar.

## Runtime hooks

`warn(message, meta)` and `progress(message, meta)` append to the run's log. `failFile(message)` fails the current file. `failStep(message)` fails the step. Prefer these to a thrown error, which logs less context.

## Commands

| Command | Use |
| - | - |
| `pnpm codemod jssg test -l <lang> <codemod.ts> <tests dir>` | run fixtures; `--filter <case>`, `-v`, `--sequential`, `--strictness ast`, `--compat 2.1\|off`, `--callback` |
| `pnpm codemod jssg run <codemod.ts> --language <lang> -t <dir> --dry-run --no-interactive --allow-dirty --no-color` | preview a diff without the workflow's selectors |
| `echo '<code>' \| pnpm codemod ai dump-ast --language <lang>` | print the node tree; a file path works in place of stdin |
| `pnpm codemod ai node-types <lang>` | list kinds and fields |
| `pnpm codemod ai docs <resource>` | read the upstream docs bundled with the pinned CLI |
