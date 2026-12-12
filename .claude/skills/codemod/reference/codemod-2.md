# Codemod 2.2 reference

This page holds the codemod 2.2 surface a codemod here needs. The repository pin in `pnpm-workspace.yaml` stays on 1.x until the 2.x bump lands, so `pnpm codemod` runs none of this yet. Each section names its source: the `codemod` 2.2.1 npm tarball (`types/`, `package.json` `exports`), a page on docs.codemod.com, or a scratch run of 2.2.1. The sources list closes the page.

Run 2.2.1 before the bump from a scratch directory, never through the repository pins:

```bash
npm i --prefix <scratch>/cm2 codemod@2.2.1
cd <scratch>/cm2 && pnpm exec codemod --disable-analytics --version
```

## Packages

| Package | Holds | Use here |
| - | - | - |
| `codemod` | the CLI, every type declaration, and the runtime modules | the dev dependency; `tooling/src/codemods/tsconfig.json` sets `"types": ["codemod"]` |
| `@jssg/utils` | helpers that run in the sandbox | an optional peer of `codemod` |
| `@codemod.com/jssg-types` | a mirror of the `codemod` types | drop it on 2.x |

The `codemod` package bundles LLRT declarations. Under the base `skipLibCheck: false` they clash with the TypeScript lib. Run `pnpm typecheck tooling/src/codemods/tsconfig.json` after the switch and fix each clash in the tsconfig, not with `skipLibCheck`.

## Module paths

Import from `codemod/<name>`. The docs say the `codemod:<name>` spelling "still works" and names the same module, so a 1.x import keeps loading.

| 2.2 path | Exports | 1.x spelling |
| - | - | - |
| `codemod/ast-grep` | `parse`, `parseAsync`, `astGrep`, `SgNode`, `SgRoot`; types `Codemod`, `Edit`, `GetSelector`, `RuleConfig`, `TransformResult`, `TransformData`, `WriteOptions` | `codemod:ast-grep` |
| `codemod/ast-grep/langs/<lang>` | per-language node types, the type argument of `Codemod<T>` | `codemod:ast-grep/langs/<lang>` |
| `codemod/files` | `files` (`read`, `exists`, `list`), `createFile`, `moveFile`, `deleteFile` | `fs` in the sandbox |
| `codemod/runtime` | `progress`, `warn`, `setCurrentUnit`, `failFile`, `failStep`, `isCanceled` | `codemod:runtime` |
| `codemod/workflow` | `step`, `forEachFile`, `commitChanges`, `shell`, `http`, `shard`, `codemod`, `approval`, `choose`, `sleep`, `waitForEvent`, `fail` | `codemod:workflow` |
| `codemod/semantic` | `symbols`, `types`, `dataflow`, `crawl`, `mutations`, `callGraph`, `entryPoints`, `lookup`, `join`, `resolveExport`, `publicSpecifiers`, `hasTopLevelEffects` (experimental) | none |
| `codemod/ast-edit` | `code`, `replace`, `remove`, `insertBefore`, `insertAfter`, `ensureImport`, `freshName` (experimental) | none |
| `codemod/compat` | `jssgFile`, `jssgWouldChange`; the only home of `jssgTransform` | `jssgTransform` on `codemod:ast-grep` |
| `codemod/testing` | `runWorkflow`, `runCallback`, `fixtures`, `assertTree` on the Node.js host (experimental) | none |
| `codemod/ai`, `codemod/deps`, `codemod/git` | `ask`, `agent`, `generate`; manifest and lockfile edits; `branch`, `commit`, `pullRequest` | none |
| `codemod/host`, `codemod/vite`, `codemod/protocol`, `codemod/register` | the Node.js host, a Vite plugin, the JSONL event types, a loader | none |

`codemod/main` and `codemod/langs/*` are deprecated aliases of `codemod/ast-grep` and `codemod/ast-grep/langs/*`. `types/main.d.ts` says: "deprecated, the same module as `codemod/ast-grep`. Import from `codemod/ast-grep`; `codemod workflow upgrade` rewrites the imports." `@jssg/utils` 0.1.0 still imports its types from `codemod/langs/*`.

Removed in 2.x:

- `codemod:metrics`. A 2.2.1 `jssg test` refuses it, with or without `--compat 2.1`: `Error loading module 'codemod:metrics': it was removed: a transform reports counts by returning { edit, data }`. A `workflow.yaml` run still loads it. See "Data replaces metrics".
- `codemod/llm`. `generate` moved to `codemod/ai`.
- `getState`, `setState` and `acquireLock`. The 2.2.1 `codemod:workflow` declarations no longer have them. A `workflow.yaml` run keeps them, and `workflow upgrade` refuses a transform that calls them.

Our scripts map as follows:

| 1.x use | 2.2 form |
| - | - |
| `import type { Codemod, Edit } from "codemod:ast-grep"` | `from "codemod/ast-grep"` |
| `import type TS from "codemod:ast-grep/langs/typescript"` | `from "codemod/ast-grep/langs/typescript"` |
| `useMetricAtom(name).increment(labels)` | return `{ edit, data }` |
| `warn`, `failStep` from `codemod:runtime` | the same names from `codemod/runtime` |
| `readFileSync(join(targetDir, plan), "utf8")` | `files.read(plan)` |
| `readdirSync(dir).includes(name)` as an existence test | `files.exists(path)` |
| `mkdirSync` and `writeFileSync` for a skips file | `commitChanges([createFile(path, text)])`, or return the skips as data |
| `declaration.references()` then `fileRoot.write(...)` | `symbols("typescript").references`, then `commitChanges` with the edits |

## Engine opt-in and compatibility mode

A package runs in 2.1 compatibility mode when it is a `workflow.yaml`, when its `codemod.yaml` lacks `engine: "2.2"`, or when it has no `codemod.yaml`. `jssg run` and `jssg test` apply the same rule to the package they find for a transform. The upgrade page lists what compatibility mode keeps:

- of two edits that overlap, `commitEdits` keeps the first;
- writes and returned text are not checked for new syntax errors;
- nodes have `definition()` and `references()`;
- lookups stay in the file unless the step asks for `"workspace"`.

Opt in with one line in `codemod.yaml`:

```yaml
engine: "2.2"
```

Override per run with `--compat 2.1` or `--compat off` on `workflow run`, `codemod <package>`, `jssg run` and `jssg test`. A run in compatibility mode emits one `compat` event with `--format jsonl`. A scratch run of a `workflow.yaml` showed `{"event":"compat","package":"prove-population"}`.

## Strict edits

In 2.2 mode `commitEdits` refuses an overlap, and a transform that writes a new syntax error fails its file. A scratch `jssg test` under `engine: "2.2"` printed both:

```text
Error: commitEdits: edits overlap at 10..20 ("x(1)") and 10..17 ("y"). Each place takes one edit: skip matches inside another match (find them with .inside()), or copy the inner node with a codemod/ast-edit template hole so the inner edit lands in the copy. If the first edit is always the one you want, pass { overlaps: "first-wins" }
JavaScript execution failed: edit produced a syntax error at 1:17 (unexpected "(")
```

The same overlap case under `--compat 2.1` kept the first edit and failed only on the output comparison.

| Opt-out | Declared on |
| - | - |
| `{ overlaps: "first-wins" }` | `SgNode.commitEdits(edits, options)`, `SgNode.edited(edits, options)`, `commitChanges(changes, options)` |
| `{ check: false }` | `WorkflowFile.write(text, options)`, `WriteOptions` for `SgRoot.write`, `commitChanges(changes, options)` |

`commitEdits` declares no `check` option. Skip matches inside another match with `.inside()` before you reach for `first-wins`. `workflow upgrade` adds `{ overlaps: "first-wins" }` to every `commitEdits` call it rewrites; remove each one the fixtures prove unneeded.

`root.edited(edits)` returns the root with the edits applied and parsed again, so a transform can query its own result (experimental). `commitChanges(changes)` from `codemod/workflow` commits edits in any file of the target plus `createFile`, `moveFile` and `deleteFile`, all or nothing (experimental). It replaces `jssgTransform` and `root.write()` for cross-file work.

## workflow\.yaml or workflow\.ts

| Need | Use |
| - | - |
| A transform with fixtures and nothing else | a jssg transform (`export default` a `Codemod`) under a `workflow.yaml` |
| Plan, rewrite, format, prove and check steps that pass values | `workflow.ts` |
| A step result read by a later step | `workflow.ts`: `step()` returns it |
| A run that fails with a report | `workflow.ts`: `fail(message, { output })` |
| A 1.x transform that calls `jssgTransform` or `root.rename()` | `jssgFile` from `codemod/compat`, as `workflow upgrade` writes it |

A `workflow.yaml` keeps running on 2.x: the CLI translates it at run time, in compatibility mode. `codemod workflow upgrade [PATH] [--keep-yaml] [--dry-run] [--format text|jsonl]` writes the translation. The `jssg(...)` task of the 2.0 prereleases is gone; per-file work is a `forEachFile` callback. The upgrade of `rename-identifier` wrote this step for each language:

```ts
type Params = Record<string, string>;
type JssgResult = string | { edit?: unknown, data?: unknown } | null | void;

export default async function main({ params, target }: WorkflowContext<Params>) {
  await step(
    "TypeScript files",
    forEachFile(
      { include: ["**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" },
      async (file) => {
        const result = await transform(parse(file), { params, language: "typescript", targetDir: target }) as JssgResult;
        if (typeof result === "string") return file.write(result);
        if (typeof result?.edit === "string") file.write(result.edit);
        return result?.data;
      },
    ),
  );
}
```

A scratch `workflow upgrade --keep-yaml --dry-run` of `rename-identifier` showed what the upgrade does to our code: `readFileSync` becomes `files.read`, each `commitEdits` gains `{ overlaps: "first-wins" }`, `codemod.yaml` points at `workflow.ts`, and `declaration.references()` gets a `// codemod upgrade: TODO` comment. The package stays in compatibility mode until every TODO is done and `engine: "2.2"` is set.

2.x changes our workflow steps in three ways:

- A shell step (`run:` or `shell()`) starts in the `--target` directory, not the directory that called the CLI.
- A `language: TypeScript` ast-grep rule also runs on `.js`, `.mjs` and `.cjs` files the `include` globs select. Keep `include` to the extensions the rule was written for.
- `semantic_analysis` is accepted and ignored. Lookups always see the whole target.

## Data replaces metrics

Return the counts with the edit. `data` is any JSON value; other keys on the result are an error.

```ts
const codemod: Codemod<TS> = async (root) => {
  const top = root.root();
  const edits = top.findAll(RULE).map((node) => node.replace("next"));
  return { edit: edits.length > 0 ? top.commitEdits(edits) : null, data: { edits: edits.length } };
};
```

- `jssg test` snapshots the data in `data.json` next to `input` and `expected`, as `[{ "file": ..., "data": ... }]`. A directory case keeps one `data.json` at the case root.
- A missing `data.json` is written on the first run. A scratch run wrote it with sorted keys and no trailing newline.
- The comparison is exact. A trailing newline added to a passing `data.json` failed the case with `Data mismatch`.
- It reports as its own case, `<case>: data.json`. A case whose run stopped early skips the check.
- `-u` (`--update-snapshots`) rewrites a changed `data.json`. Read the diff before you commit it.
- In a workflow, a `forEachFile` callback's return values land in the step's `outputs` in path order. A reducer folds them: `forEachFile(selector, callback, (total, output) => total + output.edits, 0)`.
- A `workflow.yaml` run in compatibility mode still loads `codemod:metrics`. A scratch run put the counts in `run_finished` as `output.metrics`.

## Dry runs and events

`workflow run --dry-run --format jsonl` emits `run_started`, `compat`, `step_started`, `step_progress`, `step_finished`, one `run_diff` per changed file (`path`, `diff`, `additions`, `deletions`) and `run_finished` (`output`, and `steps[].result.changes.written`). List the changed files:

```bash
jq -r 'select(.event=="run_diff").path' <scratch>/dry.jsonl
```

A 2.x exit code says how the run ended (`0` to `3`); `docs.codemod.com/community/workflows/exit-codes.md` holds the table.

## Files and fs

No declaration set declares `existsSync` on the sandbox `fs`: not `@codemod.com/jssg-types` 1.6.3 or 1.7.0, and not `codemod` 2.2.1 `types/llrt/fs.d.ts`. The served `jssg-runtime-capabilities-instructions` doc lists `existsSync` as a working call.

- On 1.x, test for a file with a `readdirSync` listing of its directory. It is declared, so the transform typechecks without a cast.
- On 2.2, call `files.exists(path)` from `codemod/files`. A path is relative to the target and must stay inside it. A scratch `jssg test` returned `true` for `files.exists("input.ts")` inside a fixture case.
- `files.read(path)` throws for a missing file. `files.list(glob)` returns sorted paths relative to the target.
- `createFile` never overwrites. `files.create` is deprecated in favor of `commitChanges([createFile(path, text)])`.
- In a `workflow.ts` you write, callbacks cannot write through `fs`, call `fetch` or start processes. Use `codemod/files`, `http()` and `shell()`.

## @jssg/utils 0.1.0

The published 0.1.0 tarball holds the same JavaScript exports as 0.0.11. Its one change for us is that it imports its types from `codemod` (`codemod/langs/*`), with `codemod` as an optional peer.

| Subpath | Exports |
| - | - |
| `@jssg/utils/javascript/bindings` | `importBindingOf`, `resolveDefinition`, `resolvesToFactory`, `renameReferences` |
| `@jssg/utils/javascript/imports` | `getImport`, `getAllImports`, `listImports`, `addImport`, `removeImport`, `updateImport`, `stringToExactRegexString` |
| `@jssg/utils/javascript/style` | `getLineIndent`, `indentText`, `getFileStyle` |
| `@jssg/utils/java/*`, `@jssg/utils/xml/*` | other languages |

The docs also list `core/edits` (`planEdit`, `planInsert`, `groupByFile`, `applyEdits`), `core/nodes`, `javascript/modules` and `javascript/typecheck` (`parseTypeErrors`, `newTypeErrors`, `typeErrorCauses`). The 0.1.0 tarball has none of them. Check `npm view @jssg/utils version` and the tarball before you import one.

## Semantic analysis

`codemod/semantic` answers what a name refers to, where a value flows, who calls a function and what type an expression has. The docs mark it experimental: "This can change in a minor release of the CLI, but not in a patch. Pin the CLI version." Its module comment says "Every answer is a 'may' answer".

| Lookup | Answers | Engine for TypeScript |
| - | - | - |
| `symbols(lang).definition`, `.references` | the declaration a name means, through re-exports; every use | oxc |
| `symbols(lang).resolveModule`, `.specifierFor`, `.imports`, `.importers` | module resolution through tsconfig `paths` and package `exports` | oxc |
| `callGraph(lang).callers`, `.callees` | resolved calls, each with `via`: `direct`, `method`, `constructor`, `callback`, `jsx` or `type` | oxc; `type` edges need the checker |
| `types(lang).typeOf.get(node, { partial })` | the type as the checker prints it, or `undefined` | the TypeScript 7 checker |
| `dataflow`, `crawl`, `mutations` | where a value comes from and goes; whether a variable changes | oxc |
| `entryPoints`, `lookup`, `join` | functions called from outside; custom edges and lookups passed across steps | oxc |

The lookups throw instead of answering empty when analysis is off, on the Node.js host (`codemod/testing` by default), and on a root parsed from a string. Under compatibility mode they stay in the file, so a `workflow.ts` without `engine: "2.2"` answers `null` for every cross-file question. Run with `--compat off` or set the engine.

### The TypeScript checker needs 7.0.x

The types page says `types` needs "`typescript@7.0.x` in the target's `node_modules`, or `CODEMOD_TS_API` set to its `tsc` binary". It adds: "Other versions are not used: its protocol changes between minors." This repository's `node_modules/typescript` is the TypeScript 6 compatibility build, and `@typescript/native` is 7.1.0-beta, both from `pnpm-workspace.yaml`. Neither is used, so `typeOf` answers `undefined` on this tree by default. Importing `types` from `codemod/semantic` is the only switch.

These steps made the probes answer:

```bash
npm i --prefix <scratch>/ts70 typescript@7.0.2
cd <scratch>/cm2 && CODEMOD_TS_API=<scratch>/ts70/node_modules/@typescript/typescript-linux-x64/lib/tsc \
  pnpm exec codemod --disable-analytics workflow run --compat off -w <scratch>/probe/workflow.ts \
  -t <worktree>/packages/server --no-interactive --allow-dirty --dry-run --format jsonl > <scratch>/probe.jsonl
```

The checker reads the nearest tsconfig, and a 7.0 checker types a 7.1 tree. Treat a type the 7.1 compiler would print differently as a census difference, not as a finding.

### Probe results

Each probe was a `workflow.ts` in scratch with one `forEachFile` step that returned its answers as data. Wall time and peak single-process RSS come from `/usr/bin/time -v`.

```text
(a) cast operand, target packages/server, types on
    input.userId as UserId            operand "UserId | null"   whole "UserId"   partial: same answer
    castId<HostOwnedAssetId>(assetId) argument "AssetId"        result "HostOwnedAssetId"
(b) drizzle eq, same run
    eq(chatParticipants.role, "host") column "SQLiteColumn<{ name: \"role\"; tableName: \"chat_participants\"; ... data: \"host\" | \"member\"; ... }>"
                                      value "\"host\""
    definition of chatParticipants    the import binding in export-chat.ts: @orb/db lies outside the target
    definition of the member .role    null
    cost: 2.4 s wall, 0.73 GB peak RSS
(c) callers of nonEmpty, target the worktree root, types off
    callGraph callers: 508 call sites in 239 files, all via "direct"; references: 748
    ast-grep 'nonEmpty($$$A)' over ts and tsx: 510 sites in 241 files
    difference: a local nonEmpty in packages/contracts and the codemod fixture copies
    cost: 33.6 s wall, 3.19 GB peak RSS
(a, b) with no 7.0 checker, or in compatibility mode: every answer null
```

### Judgment for the typed codemods

| Job | Today | `codemod/semantic` | Verdict |
| - | - | - | - |
| Prove which binding a name is | `importBindingOf` from `@jssg/utils` | `symbols.definition` follows re-exports to the declaring file, but answers only inside the target | Keep `importBindingOf` for an in-file import proof. Use `definition` when the proof needs the declaring module, with the repository root as the target. |
| Prove a cast operand's type for assert mode | `[New] extends [Old]` checks, then `pnpm typecheck` | `typeOf` returns the printed type text, from a 7.0 checker | Keep assert mode as the proof. `typeOf` text is not a type relation and comes from a different compiler minor. Use it to plan sites. |
| Find a role literal passed to a drizzle `eq` on a role column | a syntax match on the table and column names | `typeOf` on the column names `tableName` and `name`, through any alias | Use it as the census's second method, then record each difference. |

### Rules for a codemod that uses codemod/semantic

1. Match on types through `codemod/semantic` only when a syntax rule cannot tell the sites apart, and say which lookup decides.
2. Fall back to the syntax rule where a lookup answers `undefined` or `partial`. Record each such site as a skip with its reason.
3. Record the census difference between the semantic and the syntax match in the item's evidence, each site with its explanation.
4. Pin the exact `codemod` version in `pnpm-workspace.yaml`, because the module is experimental and can change in a minor release.
5. Give every such codemod a fixture whose expected output or `data.json` fails when a lookup's answer changes.
6. Run it with `CODEMOD_TS_API` set to a 7.0.x `tsc` when it imports `types`, and state that path in the workflow's description.

## Sources

- Release notes: `gh release view <tag> -R codemod/codemod` for `codemod-cli@2.0.0`, `2.1.0`, `2.1.1`, `2.1.2`, `2.2.0`, `2.2.1`, `@jssg/utils@0.1.0`, `@codemod.com/jssg-types@1.7.0`; `gh pr view 2485` and `gh pr view 2542` in `codemod/codemod`.
- The `codemod` 2.2.1 tarball: `package.json` `exports`, `types/main.d.ts`, `types/modules/{ast-grep,ast-edit,files,runtime,semantic,workflow}.d.ts`, `types/llrt/fs.d.ts`.
- The `@jssg/utils` 0.1.0 and `@codemod.com/jssg-types` 1.7.0 tarballs.
- docs.codemod.com pages read through `webread`, each served as the site's own markdown: `community/workflows/upgrade-from-1x.md`, `community/workflows/migrate.md`, `community/workflows/reference.md`, `community/jssg/api-reference.md`, `community/jssg/metrics.md`, `community/jssg/testing.md`, `community/jssg/semantic/overview.md`, `community/jssg/semantic/types.md`.
