# JSSG API used in this repository

This page holds the 1.x subset a codemod here needs, as the pinned CLI runs it. A line marked `2.x:` changes with the 2.x bump; `reference/codemod-2.md` holds the 2.2 form and its source.

## Transform contract

```ts
import type { Codemod, Edit, GetSelector } from "codemod:ast-grep";
import type TS from "codemod:ast-grep/langs/typescript";

export const getSelector: GetSelector<TS> = () => RULE;

const codemod: Codemod<TS> = async (root, options) => {
  // options.language, options.params, options.matches (selector hits), options.matrixValues, options.targetDir
  return null; // string = new source; null or undefined = unchanged
};
export default codemod;
```

- 2.x: import from `codemod/ast-grep` and `codemod/ast-grep/langs/<lang>`. The `codemod:` spelling still loads.
- 2.x: a transform may also return `{ edit, data }`, where `data` is any JSON value. It replaces `codemod:metrics`.

Languages: `codemod:ast-grep/langs/typescript`, `tsx`, `javascript`, `css`, `json`, `yaml`, `toml`, `html`, `python`, `rust`, `go`, `java`.

## Rule object

| Key | Meaning |
| - | - |
| `pattern: "import $NAME from $SRC"` | code with `$META` single captures and `$$$MULTI` spread captures; `$NAME:kind` restricts a capture to one node kind |
| `kind: "import_statement"` | tree-sitter node kind; list them with `pnpm codemod ai node-types <language>` |
| `regex: "^foo$"` | matches the node text; use on leaves |
| `has: { field: "source", ... }` | a child, optionally in a named field; add `stopBy: "end"` for any descendant |
| `inside: { kind: ... }` | an ancestor; `stopBy: "end"` for any ancestor |
| `precedes`, `follows` | a sibling after or before |
| `any: [...]`, `all: [...]`, `not: {...}` | composition |
| `constraints: { NAME: { regex } }` | restrict a capture |

## SgRoot

`root.root()`, `root.filename()`, `root.relativeFilename()`, `root.rename(path)` once per file. On a root obtained from `definition()` or `references()`, `root.write(content)` saves that other file; it is a no-op under `jssg test`.

- 2.x: in a `workflow.ts` callback, `file.rename(path)` replaces `root.rename()`. `root.write(text, { check })` applies only to a file a lookup reached.

## SgNode

| Group | Methods |
| - | - |
| search | `find(rule)`, `findAll(rule)`, `matches(rule)`, `inside(rule)`, `has(rule)` |
| walk | `parent()`, `children()`, `child(i)`, `next()`, `prev()`, `nextAll()`, `prevAll()`, `ancestors()` |
| fields | `field(name)`, `fieldChildren(name)` |
| facts | `text()`, `kind()`, `is(kind)`, `range()`, `id()`, `isNamed()`, `isLeaf()` |
| captures | `getMatch("NAME")`, `getMultipleMatches("NAME")` |
| edit | `replace(text)` returns an `Edit`; `commitEdits(edits)` on the root node returns the new source |
| semantic | `definition()`, `references()`; JavaScript and TypeScript only; cross-file with `--semantic-workspace <root>` |

- 2.x: `commitEdits` throws on two overlapping edits under `engine: "2.2"`. Pass `{ overlaps: "first-wins" }` only when the first edit is always right.
- 2.x: `root.edited(edits)` returns the edited tree, parsed again, for a second query (experimental).
- 2.x: `definition()` and `references()` exist only in compatibility mode. Use `symbols(lang).definition` and `.references` from `codemod/semantic`.

`range()` returns `{ start, end }` with `line`, `column` and `index`. `index` is a UTF-8 byte offset.

Semantic analysis gives bindings, not types. To prove which component a JSX name is:

1. Set `semantic_analysis: workspace` on the workflow step. Target the package root so the other package is indexed. 2.x: the key is ignored; lookups always see the whole target.
2. Call `importBindingOf(name)` for the imported name and its module.
3. To reach the source, call `definition()` on the name, then on the `import_specifier` it returns. The second call gives `kind: "external"` and the barrel in the other package. Each barrel costs one more hop. 2.x: `symbols(lang).definition` follows re-exports to the declaring file in one call.

Run `tsc` after the rewrite for anything that needs a type.

## Edit

```ts
interface Edit { startPos: number; endPos: number; insertedText: string }
```

Positions are UTF-8 byte offsets. An empty `insertedText` deletes. Build edits from `node.range()` or `node.replace()`, never from string searches over `text()`.

## Other modules

| Module | Use |
| - | - |
| `codemod:ast-grep` `parse(language, text)`, `parseAsync(language, text)` | parse an embedded language, for example CSS in a template literal; 2.x adds `parse(file)` and `parse(text, { language })` |
| `codemod:ast-grep` `jssgTransform(fn, path, language)` | edit a second file from the current one; applied with the primary file; 2.x: declared only in `codemod/compat`, replaced by `commitChanges()` |
| `codemod:workflow` `getState`, `setState`, `acquireLock` | shared state across files in one step; lock a read-modify-write; 2.x: `workflow.yaml` runs only, pass step results instead |
| `codemod:metrics` | `useMetricAtom(name).increment(labels)`; counts print at the end of a run; 2.x: removed, return `{ edit, data }` |
| `codemod:runtime` | `progress`, `warn`, `setCurrentUnit`, `failFile`, `failStep`, `isCanceled`; prefer these to a thrown error, which logs less context; 2.x: the same names from `codemod/runtime` |
| `fs`, `path` | sandbox built-ins under bare names; `fs` reads stay inside the target; 2.x: `files.read`, `files.exists` and `files.list` from `codemod/files` |

The sandbox `fs` types declare no `existsSync`. Test for a file with a `readdirSync` listing of its directory. 2.x: call `files.exists(path)`.

`@jssg/utils` runs inside the sandbox. The catalog pins it and `tooling/package.json` declares it, because Biome and knip read the nearest package.

| Subpath | Use |
| - | - |
| `@jssg/utils/javascript/imports` | `getImport`, `getAllImports`, `listImports`, `addImport`, `removeImport`, `updateImport` |
| `@jssg/utils/javascript/bindings` | `importBindingOf(node)` gives `{ importedName, localName, source }`, or `null` for a local name; `resolveDefinition(node)` follows one import; `resolvesToFactory`, `renameReferences` |
| `@jssg/utils/javascript/style` | `getLineIndent`, `indentText`, `getFileStyle` |

Use `importBindingOf` to prove what a name is. It handles an alias, and it returns `null` for a local name that shadows an import. 2.x: `@jssg/utils` 0.1.0 keeps these subpaths and takes its types from the `codemod` package.

## Workflow steps

A workflow can run a whole migration: plan, rewrite, format and check. Order the nodes with `depends_on`.

| Field or step | Use |
| - | - |
| `run:` | a host shell step; it runs in the directory that called the CLI, and `$CODEMOD_PATH` is the codemod directory; 2.x: it runs in the `--target` directory |
| `js-ast-grep:` | a JSSG step; add `semantic_analysis: workspace` for cross-file bindings |
| `ast-grep:` | a YAML rule step, for a rule that needs no code |
| `if:` | gate a step on `params.x`, `state.x` or `matrix.x` |
| `depends_on:` | run this node after the named nodes |
| `strategy:`, `shard:` | fan a node out; shards and commit checkpoints target Campaign runs, so a local run here does not need them |
| `ai:` | hand a step to a coding agent; do not use it, because a rewrite here stays deterministic |

`--dry-run` skips every `run:` step. Run the plan step by hand before a dry run that reads its output.

`jssg run --max-threads <n>` limits parallel files on a shared box. `--report` opens a web report of a run.

2.x: a `workflow.yaml` runs through a run-time translation to `workflow.ts`, in compatibility mode. `reference/codemod-2.md` compares the two forms.

## Commands

| Command | Use |
| - | - |
| `pnpm codemod jssg test -l <lang> <codemod.ts> <tests dir>` | run fixtures; `-u` rewrites expected files; `--strictness ast` ignores formatting; 2.x: adds `--compat` and `--callback` |
| `pnpm codemod jssg run <codemod.ts> --language <lang> -t <dir> --dry-run --no-interactive --allow-dirty --no-color` | preview the diff on a real tree; 2.x: adds `--compat` |
| `pnpm codemod workflow validate -w <codemod dir>` | check `workflow.yaml` |
| `pnpm codemod workflow run -w <codemod dir> -t <dir>` | run every step; 2.x: adds `--compat` and changes the JSONL events |
| `echo '<code>' \| pnpm codemod ai dump-ast --language <lang>` | print the node tree; a file path works in place of stdin |
| `pnpm codemod ai node-types <lang>` | list kinds and fields |
| `pnpm codemod ai docs <resource>` | read the upstream docs; they describe the current 2.x CLI, not the pinned 1.x |
| `pnpm codemod workflow upgrade <codemod dir> --keep-yaml --dry-run` | 2.x only: preview the `workflow.ts` translation |
