---
name: codemod
description: Census, author, prove and run a repeatable multi-file rewrite with the pinned `codemod` CLI (JSSG, ast-grep in a sandbox), and hand its leftover sites to a lane. Use for import rewrites, export retirements, union or type-home moves, and any edit that applies one rule across many files.
---

# Codemod

A codemod is a TypeScript transform over the tree-sitter AST, with fixtures that prove it, run through `pnpm codemod`. The pin in `pnpm-workspace.yaml` is a 1.x CLI. A line marked `2.x:` changes with the 2.x bump; `reference/codemod-2.md` holds the 2.2 form and its evidence.

## When a codemod beats hand edits

| Use a codemod | Hand-edit |
| - | - |
| One rule applies to more than a handful of files | The files differ in judgment, not in shape |
| A census can list every site | Each site needs a reading of its caller or its data |
| The shape may recur, or its fixtures document it | The change is one file, or one line per file with different text |
| A rewrite claims type equivalence that assert mode can prove | The proof needs a runtime fact |

- Ship a one-off ast-grep rewrite over more than a handful of files as a codemod with fixtures. The engine is ast-grep, so a script loses only the fixtures, the dry-run diff and the kept transform.
- Write a codemod instead of running `eslint --fix` over the tree. A bulk fixer can write unparseable code, weaken assertions and change truthiness. Read a rule's fixer before you run it.
- Find the root type or source first. Fixing one `any` source often clears every site. An identity wrapper that only quiets a rule is not a fix.

## The flow

Work in this order. Each step names the evidence it leaves for the next.

1. Census. List every site with two methods.
2. Plan. Split the sites into mechanical and hand-judged, and write the plan file.
3. Fixtures. Write the cases before the transform, near-miss no-ops included.
4. Transform. Write the rule and the edits until the fixtures pass.
5. Dry run. Reconcile the changed-file set against the census, and read the diff.
6. Assert. Prove each site of a type change with the type checker.
7. Apply. Run it, rerun it as a no-op, then format, typecheck, lint and test.
8. Close. Turn on a lint rule at zero, and hand the hand-judged sites to a lane.

### 1. Census

Count the shape with ast-grep over both grammars. `--inspect summary` prints the scanned-file count on stderr.

```bash
ast-grep run -p '<pattern>' -l ts --inspect summary --json=stream <paths> > <scratch>/census-ts.jsonl
ast-grep run -p '<pattern>' -l tsx --inspect summary --json=stream <paths> > <scratch>/census-tsx.jsonl
rg --count-matches '<regex>' --type ts <paths>
```

- Read `scannedFileCount` before any count. A zero count with zero scanned files means the search did not run.
- ast-grep exits 1 on no match, and also on a wrong language or path. Prove a zero with the `rg` count.
- `-l ts` skips `.tsx`, and `-l tsx` scans only `.tsx`. `rg --type ts` covers `.ts`, `.tsx`, `.mts` and `.cts`.
- Explain every difference between the two counts. A comment, a string or a local function with the same name is a common cause.
- Keep both outputs. The dry run reconciles against them.

### 2. Plan

- Add the missing owner by hand first: the recipe value, token, primitive or helper. A codemod moves a site only to an owner that exists.
- Treat a site as mechanical only when the owner writes exactly what it replaces. Send any other site to the hand-edit list.
- Write the plan as a JSON file in the target directory, and read it from the transform with `options.targetDir`. Keep it out of the commit.
- Give each planned site a key from its position, such as `<path>:<line>:<ordinal>`, never its text alone.
- List every excluded site under a skip key with its reason. `tooling/src/codemods/vars-to-infer-input/scripts/codemod.ts` refuses a plan that lists one type as both a site and a skip.

### 3. Fixtures

Each codemod is one directory under `tooling/src/codemods/`. Copy the closest existing codemod to start. Do not run `codemod init`; its scaffold does not typecheck here.

| Path | Role |
| - | - |
| `scripts/codemod.ts` | the transform; default export plus an exported `getSelector` |
| `tests/<case>/input.ts` and `expected.ts` | one case per shape |
| `tests/<case>/input/` and `expected/` | a directory case, for files the codemod creates or deletes, or a plan file it reads from the target |
| `tests/<case>/metrics.json` | the counts the case must report; 2.x: `data.json` |
| `tests-crossfile/<case>/input/` and `expected/` | a case that needs cross-file resolution; `jssg run` proves it, not `jssg test` |
| `tests-refusals/<case>/input/` and `error.txt` | an input the codemod must refuse, with a fragment of the message |
| `scripts/<second>.ts` with `tests-<second>/` | a second transform; its fixtures prove that script (`tooling/src/codemods/plugin-node-sources/scripts/node-schemas.ts`) |
| `codemod.yaml` | name, description, target languages, workflow path |
| `workflow.yaml` | one `js-ast-grep` step per language with explicit `include` globs |

Write these cases:

- the positive case for each shape the census found;
- a near-miss no-op: similar code that must stay unchanged, such as a shadowed name, a local function with the same name, or the shape inside a string;
- a rerun case whose input is already rewritten, so a second run changes nothing;
- the helper's own file, when the rewrite adds a call to a helper;
- an `import type` line, when the rewrite adds a value import (`tooling/src/codemods/trpc-error-code/scripts/codemod.ts` shows the check);
- a callback that runs in another realm, kept unchanged (see "Gotchas").

`jssg test` compares a case's `metrics.json` exactly. The file has no trailing newline; one added newline fails the case with `Metrics mismatch`. A missing `metrics.json` is written on the first run, so read it before you commit it. 2.x: `codemod:metrics` is removed. The transform returns `{ edit, data }`, and `jssg test` snapshots `data.json` the same way.

Fixtures are data: Biome, ESLint, dependency-cruiser and knip skip them.

### 4. Transform

1. Read `reference/api.md` for the rule keys, node methods and edit contract.
2. Print the AST of a representative input: `echo '<code>' | pnpm codemod ai dump-ast --language typescript`.
3. Write the rule with `kind` and `has`, `inside` or `pattern`. Use `regex` only on a leaf node's text.
4. Export `getSelector` returning the same rule, so unmatched files are skipped. A workflow run uses it; `jssg run` does not load the workflow's filters.
5. Build every edit from `node.range()` or `node.replace()`, and commit once with `root.root().commitEdits(edits)`. Return `null` when nothing matched.
6. Match only the pre-change shape, so a rerun changes nothing.
7. When a rule keys on a component or function name, prove the name with `importBindingOf`, never by its text.
8. Count each edit and each skip reason with `codemod:metrics`, so a run reconciles against its plan. 2.x: return the counts as `data`.
9. Report a skipped site with `warn` from `codemod:runtime`. Stop a run whose plan and tree disagree with `failStep`.
10. Skip matches inside another match with `.inside()`. 2.x: overlapping edits throw under `engine: "2.2"`.

| Codemod | Shape it shows |
| - | - |
| `remove-composed-real-warm` | delete a matched statement with its line |
| `string-union-to-tuple` | insert a declaration and rewrite a node, comments preserved |
| `rewrite-import-specifiers` | config read from the target directory, workflow `params` |
| `rename-identifier` | semantic `references()` with cross-file `root.write()` |
| `prove-population` | metrics per edit shape and skip reason, checked by `metrics.json` |
| `vars-to-infer-input` | a plan file with sites and skips, and assert mode |
| `class-token-to-prop` | a whole migration in one workflow: plan, rewrite, format, prove, typecheck |

### 5. Dry run

Run from the repository root.

1. Run the plan step by hand when the transform reads its output. `--dry-run` skips every `run:` step.

2. Dry-run the workflow against the real target and keep the event stream:

   ```bash
   pnpm codemod workflow run -w tooling/src/codemods/<name> -t <dir> --dry-run --no-interactive --allow-dirty --format jsonl > <scratch>/dry.jsonl
   ```

3. List the files. Each path prints as `<target>/./<path>`.

   ```bash
   grep -o 'Would modify file (dry run): [^"]*' <scratch>/dry.jsonl
   ```

   2.x: `jq -r 'select(.event=="run_diff").path' <scratch>/dry.jsonl`.

4. Compare that set against the census. Explain each difference in either direction, so you prove what the transform skipped. Accept only when no difference stays unexplained.

5. Check the edit and skip counts against the plan. The run prints a `Metrics:` block at its end, in both output formats. 2.x: the counts are the step's `outputs`, or `output.metrics` for a `workflow.yaml` run.

6. Read the diff for the hunk shapes, with zero unexpected `+` lines:

   ```bash
   pnpm codemod jssg run tooling/src/codemods/<name>/scripts/codemod.ts --language typescript -t <dir> --dry-run --no-interactive --allow-dirty --no-color
   ```

7. Time a no-op on the same target when a run feels slow. The codemod should sit near it.

`jssg run` takes one language and no `include` globs. Use it for the diff, and for applying only on a single-extension target.

### 6. Assert mode

A rewrite that changes a type proves the new type is not wider. A wider type compiles at every call site, so a green typecheck proves nothing. `tooling/src/codemods/vars-to-infer-input/scripts/codemod.ts` shows the shape.

1. Run the codemod with a `mode` param set to `assert`. It appends one `[New] extends [Old]` check per planned site. Use this relation, not identity: identity also fails on `readonly`, which pushes a run to skip the check. Fail `any` first with `0 extends 1 & New`, because `any` passes the relation.
2. Run `pnpm typecheck` on the target. The type checker proves each site.
3. Mark each passing site as proved in the plan, keyed to the site and never to its type text alone. Remove every failing site and list it with a reason under `skip`.
4. Run the rewrite. It rewrites only proved sites, prints a reason for any other, and deletes the appended check lines in the same pass.

2.x: `types(lang).typeOf` from `codemod/semantic` prints a type but proves no relation. Keep assert mode as the proof; `reference/codemod-2.md` holds the judgment.

### 7. Apply

1. Run the dry-run command without `--dry-run`.
2. Rerun the dry run. It must report zero changes.
3. Run `pnpm typecheck` and `pnpm lint:eslint` on the touched paths, then `pnpm exec biome check --write <files>`. Typecheck alone misses lint findings.
4. Remove unused imports the rewrite left, with a scoped removal over the touched files.
5. Run the affected tests. The commit hook checks staged files.
6. Keep the codemod directory when the rewrite may recur or its fixtures document a shape. Delete a one-shot codemod in the same commit that applies it.

A migration that a census can list runs as one workflow: a `run:` plan step, one `js-ast-grep` step per language, then `run:` steps that format, rerun the census and typecheck.

- Gate the apply steps with `if: params.apply == "yes"`.
- Stop a run with `failStep` when the plan and the tree disagree.
- A workflow has no step that runs after a failure, so the command that starts it owns the transaction. `pnpm migrate-owner <owner>` plans and previews a `component.axis` recipe owner; `--apply` rewrites, formats, proves and typechecks, and restores every planned file on a failure. Its workflow is `tooling/src/codemods/class-token-to-prop/workflow.yaml`.
- Prove a move before you plan it. `tooling/src/ui-facts/move-proof.ts` states the rule: nothing that renders after the axis's slot conflicts with the class, and the variant value the prop selects does exactly what the class did.
- 2.x: a `run:` step starts in the `--target` directory.

### 8. Close

- Turn on a lint rule at zero, so the shape cannot return. Fix every remaining site first; never add a baseline.
- Rerun the census. The owner's count reaches zero, or each remaining site is on the hand-edit list.
- Hand the hand-judged sites to a lane. See "Hand-off".

## Authoring API

`reference/api.md` holds the 1.x API with a `2.x:` note on each changing line. `reference/codemod-2.md` holds the 2.2 surface. The table names where each topic lives.

| Topic | 1.x, as pinned | 2.x |
| - | - | - |
| Workflow file | `workflow.yaml` with `js-ast-grep`, `run:` and `if:` steps | `workflow.yaml` still runs, translated; `workflow.ts` for steps that pass values |
| Engine | one engine | `engine: "2.2"` in `codemod.yaml`; without it, 2.1 compatibility mode |
| Edits | `commitEdits` keeps the first of two overlapping edits | overlaps throw and a new syntax error fails the file |
| Modules | `codemod:ast-grep`, `codemod:ast-grep/langs/*`, `codemod:metrics`, `codemod:runtime`, `codemod:workflow`, `fs`, `path` | `codemod/ast-grep`, `codemod/ast-grep/langs/*`, `codemod/runtime`, `codemod/files`, `codemod/workflow`; `codemod:metrics` removed |
| Counts | `useMetricAtom(name).increment(labels)`, `metrics.json` | return `{ edit, data }`, `data.json` |
| Runtime helpers | `warn`, `failStep`, `failFile`, `progress`, `isCanceled` | the same, from `codemod/runtime` |
| Params | `params.schema` in `workflow.yaml`, read as `options.params` | `WorkflowContext.params`, the argument of the workflow's `main` |
| Plan files | `readFileSync(join(options.targetDir, plan), "utf8")` | `files.read(plan)` |
| Types | `@codemod.com/jssg-types` with a local patch | `"types": ["codemod"]` |

Typecheck every script with `pnpm typecheck tooling/src/codemods/tsconfig.json`. `biome.json` turns `noDefaultExport` and `useNodejsImportProtocol` off for codemod scripts.

## Run, test and debug

| Task | Command |
| - | - |
| One codemod's fixtures | `pnpm codemod jssg test -l typescript tooling/src/codemods/<name>/scripts/codemod.ts tooling/src/codemods/<name>/tests` |
| One case | add `--filter <case>`; the fixture argument stays the parent `tests/` directory |
| Every codemod's fixtures, cross-file and refusal cases | `pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts` |
| Script types | `pnpm typecheck tooling/src/codemods/tsconfig.json` |
| Workflow shape | `pnpm codemod workflow validate -w tooling/src/codemods/<name>` |
| Node tree of a snippet | `echo '<code>' \| pnpm codemod ai dump-ast --language typescript`, or pass a file path |
| Node kinds and fields | `pnpm codemod ai node-types typescript` |
| Upstream docs | `pnpm codemod ai docs <name>`, for example `jssg-instructions` or `jssg-runtime-capabilities-instructions` |

- Pick `-l` from the fixture extensions: `tsx` when a case holds a `.tsx` file, `css` for CSS. The suite test does the same.
- Run `jssg test -v` or `--sequential` to read one failing case.
- `pnpm codemod ai docs` serves the current upstream docs, which describe 2.x. Check an API against `reference/api.md` before you use it on the pinned CLI.
- Report a site from a transform with `warn` from `codemod:runtime`. Its message and metadata reach the run's log.
- 2.x: `jssg test --compat 2.1|off` picks the engine mode, and `jssg test --callback` tests a `forEachFile` callback file.

## Hand-off

A codemod rarely covers every site. Hand the rest to a lane with two artifacts.

1. A hand-edit list: one row per site the codemod did not change, with `path:line`, the shape and the reason.

   | Site | Shape | Reason |
   | - | - | - |
   | `packages/server/src/<file>.ts:<line>` | the matched code | why the owner does not write exactly what it replaces |

2. A skips plan: the JSON file the codemod reads, listing each site it must leave by key and reason. A rerun then reports the same skips instead of new findings.

- Put the list in the work item's evidence or the lane's brief, never only in a report.
- Take each reason from the run's `warn` lines and the plan's skips, not from memory.
- Name the owner each site needs. A site that needs a new owner is a design question for the lane, not an edit.
- Include the census commands and their counts, so the lane can rerun them.

## Gotchas

| Fact | Consequence |
| - | - |
| `range().index` and `Edit` positions are UTF-8 byte offsets | Never index `root.text()` by them. Use `new TextEncoder().encode(text)` for byte lookups. |
| Each file runs in a fresh QuickJS runtime | A module-level cache dies between files. Share through `codemod:workflow` state under `acquireLock`, in small per-file pieces. 2.x: return per-file data and fold it in the workflow. |
| Semantic analysis gives bindings, not types | Run `tsc` after a rewrite that depends on a type. Under `jssg run`, pass `--semantic-workspace <root>`. |
| `Codemod<T>` must return a `Promise` | Return `Promise.resolve(...)`; Biome refuses an `async` function with no `await`. |
| `--language typescript` skips `.tsx`; `--language tsx` also visits `.ts` and parses it with the TSX grammar | Give a mixed target one workflow step per language with `include` globs. |
| tree-sitter parses `await using x = ...` as `await (using = ...)` | No `ERROR` node appears. Do not target explicit resource management declarations. |
| The fixture argument is the parent `tests/` directory | Use `--filter <case>` to run one case. |
| The transform is the module's default export | `biome.json` turns `noDefaultExport` off for `tooling/src/codemods/*/scripts/*.ts`. |
| Fixtures run in test mode | `jssgTransform` to secondary files is a no-op there; cover multi-file edits with a directory fixture. |
| The sandbox denies `fetch`, `child_process` and disk outside the target | Declare a capability in `codemod.yaml` only when the transform needs it. No codemod here does. |
| `validate_codemod_package` wants a `package.json` and `README.md` | It checks registry packages. Use `codemod workflow validate` here. |
| `jssg test --semantic-workspace` resolves bindings within one fixture file only | Keep a cross-file case under `tests-crossfile/` and prove it with `jssg run --semantic-workspace <copy>` against its `expected/`. |
| Cross-file edits order-dependent through `definition()` | Edit from the declaring file: `declaration.references()` then `fileRoot.write(...)`; `jssgTransform` and `write` are no-ops under `jssg test`. 2.x: `commitChanges()` from `codemod/workflow`. |
| jssg-types declares `fs` and `path`, not `node:fs` and `node:path` | Import the bare names in a codemod; `biome.json` turns `useNodejsImportProtocol` off for codemod scripts. |
| The sandbox `fs` types declare no `existsSync` | Test for a file with a `readdirSync` listing of its directory. 2.x: `files.exists(path)` from `codemod/files`. |
| `jssg test` compares `metrics.json` byte for byte | Keep the file without a trailing newline. Read a `metrics.json` the first run wrote before you commit it. |
| `page.evaluate`, `evaluateAll`, `evaluateHandle`, `waitForFunction`, `addInitScript`, `$eval` and `$$eval` serialize their callback to the browser | An imported helper does not exist there. Skip these callbacks; typecheck passes, so only ESLint's error-typed argument shows the break. |
| A bare pattern such as `case $S:` matches nothing in ast-grep | Write the whole node, for example `switch ($X) { case $S: $$$B }`. |
| A metavariable cannot match inside a string literal | Match the string node and test its text. |
| ast-grep exits 1 on no match, and on a wrong language or path | Read `scannedFileCount` from `--inspect summary`, and count such shapes from another source. A zero count proves nothing. |
| The 1.x dry-run file list prints `<target>/./<path>` | Strip the `/./` before you compare it with the census. |
| `pnpm codemod ai docs` serves the current upstream docs | They describe 2.x. A 2.x-only API fails to load on the pinned CLI. |
| 2.x: `codemod:metrics` fails to load under `jssg test`, even with `--compat 2.1` | Port the counts to `{ edit, data }` before the fixtures run on 2.x. |
| 2.x: `types` from `codemod/semantic` needs `typescript@7.0.x` or `CODEMOD_TS_API` | This tree's compilers are 6.0 and 7.1 beta, so `typeOf` answers `undefined` until `CODEMOD_TS_API` points at a 7.0 `tsc`. |

## Reference

- `reference/api.md`: the 1.x JSSG API and rule syntax used here, with `2.x:` notes.
- `reference/codemod-2.md`: the codemod 2.2 surface, compatibility mode, strict edits, data, `codemod/files`, `@jssg/utils` 0.1.0 and the `codemod/semantic` judgment with its probes.
- `tests/tooling/codemods/fixtures.suite.repo.int.test.ts`: how the suite picks a language and runs cross-file and refusal cases.
