---
name: codemod
description: Census, author, prove and run a repeatable multi-file rewrite with the pinned `codemod` CLI (JSSG, ast-grep in a sandbox, `workflow.ts`), and hand its leftover sites to a lane. Use for import rewrites, export retirements, union or type-home moves, and any edit that applies one rule across many files.
---

# Codemod

A codemod is a TypeScript transform over the tree-sitter AST, with fixtures that prove it, run through `pnpm codemod`. Every codemod here runs on the native engine (`engine: "2.2"`) with a `workflow.ts`. The pin lives in `pnpm-workspace.yaml`.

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
- Keep the edit AST-first. Do not rewrite a parsed language with regex, line splits or whole-file `replace`, and do not use a transform as a file walker around such a rewrite.

## The flow

Work in this order. Each step leaves the evidence the next one reads.

1. Census. List every site with two methods.
2. Plan. Split the sites into mechanical and hand-judged, and write the plan file.
3. Fixtures. Write the cases before the transform, near-miss no-ops included.
4. Transform. Write the rule and the edits until the fixtures pass.
5. Dry run. Reconcile the codemod's keys with `graph-sites --reconcile`, read the diff, and trial the edits in a throwaway snapshot.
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
- When the target is a symbol or a type, run `pnpm unwired graph-sites` as the second method. It lists sites from the TypeScript 7.1 checker, keyed as the plan keys them. Its text pass lists each line that spells the name and holds no site, by kind and file type. `reference/hiding-shapes.md` holds the command, the shapes a syntax census misses and the shapes the checker misses.
- Use the `rg` count as the second method only for a target `graph-sites` cannot name: a string, a CSS class, or a shape with no declaration.
- The ast-grep census scopes the work. It is the engine the codemod runs on, so it cannot check the codemod's own matches. Reconcile the codemod's keys with `graph-sites --reconcile`, never against the ast-grep census alone.
- To count inside the engine, with the workflow's own selectors, add a census step: `forEachFile(selector, astGrep(rules, { byFile: true }))`. `reference/workflow.md` shows it under "Census step".
- Keep the outputs. The dry run reconciles against them.

### 2. Plan

- Add the missing owner by hand first: the recipe value, token, primitive or helper. A codemod moves a site only to an owner that exists.
- Treat a site as mechanical only when the owner writes exactly what it replaces. Send any other site to the hand-edit list.
- Write the plan as a JSON file in the target directory, and read it with `readPlan` from `tooling/src/codemods/lib/plan.ts`. Keep it out of the commit.
- Key each planned use site by where it sits, never by its line: `<path>#<enclosing names>#<reference kind>#<ordinal>`, the ordinal counting the target's sites of that kind in that scope. A codemod that keys its own shape's matches gives each match the kind the checker gives its name (`matchKind` in `tooling/src/codemods/lib/site-key.ts`), so its keys meet the `pnpm unwired graph-sites` keys. Key a planned declaration by its row key, `<path>:Home.member`. `SiteKeys` and `rowKey` in `tooling/src/codemods/lib/site-key.ts` build both, as `pnpm unwired graph-sites` does, and "The site key" in `reference/hiding-shapes.md` states the rule. Never key a stored plan by its line or its text alone.
- Make `pnpm unwired graph-sites` the producer when the target is a symbol or a type. It emits site keys directly.
- When a producer prints lines, give the codemod a keying mode. Its `positions` param names the producer's file. The transform keys its own matches with `keyPositions` from `tooling/src/codemods/lib/positions.ts` and rewrites nothing. The workflow computes the plan text with `keyedPlanText` from `tooling/src/codemods/keyed-plan.ts`, which refuses the run when a position keys no match. It then clears the old plan with `clearedFiles` and writes the new one with `createFile`, in separate steps: `commitChanges` refuses a delete and a create of one path in one commit. `tooling/src/codemods/drop-proven-cast-id` shows the pattern.
- A plan the same run produces from the same tree may keep lines, since nothing moves between the two steps. `tooling/src/codemods/compiler-sites` and `tooling/src/codemods/class-token-to-prop` do this.
- List every excluded site under a skip key with its reason. `tooling/src/codemods/vars-to-infer-input/scripts/codemod.ts` refuses a plan that lists one type as both a site and a skip.
- Name a plan's import target by its repository path, and write the specifier with `planSpecifier` from `tooling/src/codemods/lib/specifier.ts`. One specifier copied into every file climbs or crosses a module boundary the import policy refuses.
- Build an index the whole target needs in an earlier step, and pass the part each file needs as params. Never read or parse other files from every file's run.

### 3. Fixtures

Each codemod is one directory under `tooling/src/codemods/`. Copy the closest existing codemod to start. Do not run `codemod init`; its scaffold sets `skipLibCheck` and a test layout this repository does not use.

| Path | Role |
| - | - |
| `codemod.yaml` | `engine: "2.2"`, name, description, `targets.languages`, `capabilities`, `workflows` pointing at `workflow.ts` |
| `workflow.ts` | one `forEachFile` step per language that calls `runTransform` from `tooling/src/codemods/run-transform.ts` |
| `scripts/codemod.ts` | the transform: default export plus an exported `getSelector` |
| `tests/<case>/input.ts` and `expected.ts` | one case per shape |
| `tests/<case>/input/` and `expected/` | a directory case: files the codemod creates or deletes, a plan file it reads from the target, or an import that must resolve to another file of the case |
| `tests/<case>/data.json` | the data the case must report: `[{ "file": ..., "data": ... }]` |
| `tests-crossfile/<case>/input/` and `expected/` | a case that edits files other than the one handed to the transform; the suite runs it through the package's `workflow run`, with each `name=value` string in the case's `params.json` as a `--param` |
| `tests-refusals/<case>/input/` and `error.txt` | an input the codemod must refuse, with a fragment of the message |
| `scripts/<second>.ts` with `tests-<second>/` | a second transform; its fixtures prove that script (`tooling/src/codemods/plugin-node-sources/scripts/node-schemas.ts`) |

Write these cases. A no-op case keeps `expected` equal to `input`.

| Case | Proves |
| - | - |
| positive, one per shape the census found | the rewrite |
| the name not imported from the package the rule targets | a binding check, not a text match |
| an unrelated use of the same shape in the same file | the rule touches only its sites |
| a shadowed name: a parameter, a local or a local function with the same name | scope |
| a conflict: the target name or import already exists | the rewrite skips, or merges without a duplicate |
| a variant the plan excludes on purpose | the exclusion holds |
| comments next to and inside the rewritten node | comments survive |
| namespace, default and aliased imports, and `require` where the target has CommonJS | each import form |
| non-ASCII text before the first edit | byte offsets, not string indexes |
| a rerun: an input already rewritten | a second run changes nothing |
| the helper's own file, when the rewrite adds a call to a helper | no self-import |
| an `import type` line, when the rewrite adds a value import | the value import lands (`tooling/src/codemods/trpc-error-code/scripts/codemod.ts` shows the check) |
| a callback that runs in another realm | it stays unchanged (see "Gotchas") |
| the shape inside a string or a comment | no match |
| the target reached through a barrel re-export | the binding check follows the barrel |
| a renaming import (`import { a as b }`) | the rule matches the local name |
| a destructured module (`const { a } = await import(...)`) | the use of the destructured local is a site |
| the target passed whole as a value (`wrap(a)`) | the rule edits it or skips it with a reason |
| a same-named parameter (`(a: T) => a()`) | no match |
| a call inside a class field arrow (`f = () => a()`) | the key names the class, not the field |
| the value behind `as`, `satisfies` or `!` | the rule matches through the assertion |
| a shorthand property (`{ a }`) | a rename expands it to `a: b` |

Skip a row only when the shape cannot occur, and say why in the work item.

`jssg test` writes a missing `data.json` on the first run and compares an existing one exactly, without a trailing newline. Read a new `data.json` before you commit it.

- The suite runs `jssg test --semantic-workspace`, so lookups resolve across the files of one directory case. The case's temporary directory is the workspace.
- Keep `engine: "2.2"` in `codemod.yaml`. A package without it passes its fixtures but runs in compatibility mode for real. `tests/tooling/codemods/fixtures.suite.repo.int.test.ts` fails a package that lacks the line.
- `jssg test` loads the transform alone, so it cannot catch a `workflow.ts` that fails to load. `tests/tooling/codemods/fixtures.suite.repo.int.test.ts` also dry-runs each package's workflow over the input of its first `tests/` case.
- Add the package to `SMOKE_PARAMS` in that suite when its workflow needs a param to find what the fixture input carries, such as a plan file whose default path the real run writes.

Fixtures are data: Biome, ESLint, dependency-cruiser and knip skip them.

### 4. Transform

1. Read `reference/api.md` for the modules, rule keys, node methods and edit rules.
2. Print the AST of a representative input: `echo '<code>' | pnpm codemod ai dump-ast --language typescript`.
3. Write the rule with `kind` and `has`, `inside` or `pattern`. Use `regex` only on a leaf node's text.
4. Export `getSelector` returning the same rule. `runTransform` skips a file with no match before it calls the transform.
5. Build every edit from `node.replace()` or `node.range()`, and commit once with `root.root().commitEdits(edits)`. Return `null` when nothing matched.
6. Skip matches inside another match with `not: { inside: ... }`. Overlapping edits throw, and a new syntax error fails the file.
7. Match only the pre-change shape, so a rerun changes nothing.
8. When a rule keys on a component or function name, prove the binding with `bindsPlanned` or `importOf` from `tooling/src/codemods/lib/binding.ts`, never by its text. `reference/semantic.md` names the rule they read.
9. Wrap the transform in `withCounts` from `tooling/src/codemods/tally.ts`, and call `count(metric, label)` for each edit and each skip reason. A run then reconciles against its plan.
10. Report a skipped site with `warn` from `codemod/runtime`. Stop a run whose plan and tree disagree with `failStep`.
11. Read other files with `files.read` and `files.exists` from `codemod/files`, with paths relative to the target. Write them as the next section says.

A rule-shaped codemod, one that moves the shape a lint rule refuses, proves its bindings and declares its scope:

- Prove each name it keys on (see step 8), and skip a site whose binding is another module's or a local's.
- Visit only the files the rule lints, or the files a plan names. Take the rule's glob from `tooling/src/floor/shared-facts/source-globs.ts`, the module `eslint.config.ts` mounts on, never a copy; name the rule or the policy that sets the scope in the workflow's header.
- Never write an import a dependency-cruiser policy forbids; refuse the file instead.
- Leave a deliberate site that only looks like the shape. Give each such false positive a fixture, red first.

Gate the edits:

- Rewrite a definition only when every use from `references()` is rewritable. When one use is not, skip the definition and all its uses, and report the blocking use.
- Leave a whole file unchanged when one of its sites fails a check the others depend on, such as an import the rewrite needs and cannot add. Report the file with its reason.
- Take every skip reason from a string-literal union in the transform, so the data, the hand-edit list and the plan group by the same reasons.
- Insert a shared edit once per file, such as an import that several sites need. Collect the sites first, then add the insertion.

### Writing files other than the handed one

A workflow ignores `capabilities` and `--allow-fs`; they apply only to a standalone `jssg run` or `jssg test`. A workflow callback that imports `fs` fails to load: "fs is not available in 2.0 workflows". Use one of these:

| Need | Do |
| - | - |
| Edit another file the lookups reached | The transform for the declaring file computes every edit from `references()`. The workflow commits them with `commitChanges([...own, ...others])`. The transform alone keeps only its own file's edits. |
| Create, move or delete a file | `commitChanges([createFile(...), moveFile(...), deleteFile(...)])` from `codemod/workflow`, in a `forEachFile` callback or a function step |
| A report per file, such as skips | Return it as the transform's data, and write it in a later function step from the step's `outputs` |

`root.write()` throws inside a `forEachFile` callback. Edit the other files from the declaring file's run: after a rename lands, a use in another file no longer resolves to its declaration. `tooling/src/codemods/rename-identifier/workflow.ts` shows the commit. `tooling/src/codemods/class-token-to-prop/workflow.ts` shows the report: the transform returns `data.skips`, and on apply a function step commits the `createFile` changes `skipSidecars` builds.

| Codemod | Shape it shows |
| - | - |
| `remove-composed-real-warm` | delete a matched statement with its line |
| `string-union-to-tuple` | insert a declaration and rewrite a node, comments preserved |
| `rewrite-import-specifiers` | config read from the target directory, workflow params |
| `rename-identifier` | the declaring file computes edits in every file from `references()`; the workflow commits them with `commitChanges` |
| `prove-population` | data per edit shape and skip reason, checked by `data.json`; the language loop in the workflow body |
| `strict-object-sites` | the plain house workflow: one `runTransform` step per language |
| `vars-to-infer-input` | a plan file with sites and skips, and assert mode |
| `class-token-to-prop` | a whole migration in one workflow: plan, rewrite, format, prove, typecheck; skips as data, written by a function step |

### 5. Dry run

Run from the repository root.

1. Run the plan step by hand when the transform reads its output. A dry run skips every `shell` step.

2. Dry-run the workflow against the real target and keep the event stream:

   ```bash
   pnpm codemod workflow run -w tooling/src/codemods/<name> -t <dir> --dry-run --no-interactive --allow-dirty --format jsonl > <scratch>/dry.jsonl
   ```

3. Reconcile the codemod's keys against the checker. The dry run must report each matched site under `keyed`, as `keyPositions` in `tooling/src/codemods/lib/positions.ts` does:

   ```bash
   pnpm unwired graph-sites --files=<dir> '<target>' --reconcile=<scratch>/dry.jsonl --explained=<scratch>/explained.txt --out=<scratch>/reconcile.json
   ```

   The run prints three buckets: `both`, `checker-only` (a site the codemod's syntax cannot reach, with its hiding shape) and `codemod-only` (a lookalike the codemod must not touch). Write one `<key> <reason>` line in the explained file for each one-sided key. The run exits 1 until every one-sided key has a reason, and exits 2 when the dry run reported no key. Add `--provenance` to see the commit that last wrote each one-sided line.

4. For a target `graph-sites` cannot name, list the changed files with `jq -r 'select(.event=="run_diff").path' <scratch>/dry.jsonl` and compare that set against the `rg` census. Explain each difference in either direction, so you prove what the transform skipped.

5. Check the counts against the plan. Each step's data sits in `run_finished.steps[].result.outputs`.

6. Read the diff for the hunk shapes, with zero unexpected `+` lines. Each `run_diff` event carries its `diff`. `jssg run` prints one without the workflow's selectors:

   ```bash
   pnpm codemod jssg run tooling/src/codemods/<name>/scripts/codemod.ts --language typescript -t <dir> --dry-run --no-interactive --allow-dirty --no-color
   ```

7. Time a no-op on the same target, through the same entry path. The codemod should sit near it, not at many times its cost.

8. Trial the edits before you apply them. The trial reports each error the edits add, keyed to the planned site it sits on:

   ```bash
   pnpm unwired graph-sites --files=<dir> '<target>' --trial=<scratch>/dry.jsonl --trial-target=<dir> --out=<scratch>/trial.json
   ```

   Fix or skip every `trial-error` row before the apply. A `trial-refused` row means the diff no longer fits its file: rerun the dry run.

   The codemod CLI cuts a long `run_diff` short and keeps its hunk header, so the trial refuses that file as `diff-truncated`. When a run creates or rewrites a large file, trial the real output instead:

   1. Add a throwaway checkout: `git worktree add --detach <scratch>/apply HEAD`, then `pnpm worktree:bootstrap` inside it.
   2. Run the workflow for real with `-t <scratch>/apply`, from the repository root, so the codemod source is yours.
   3. Run `pnpm typecheck` inside the checkout. It is the apply's verdict.
   4. Trial and reconcile from the repository root with `--trial=<scratch>/apply`. A directory makes the trial read the checkout's whole changes from git, created files included.
   5. Fix each defect in the codemod with a fixture, then remove the checkout and add a fresh one. Never hand-edit the checkout's codemod output.
   6. Remove the checkout with `git worktree remove --force <scratch>/apply` and `git worktree prune` before you hand back.

### 6. Assert mode

A rewrite that changes a type proves the new type is not wider. A wider type compiles at every call site, so a green typecheck proves nothing. `tooling/src/codemods/vars-to-infer-input/scripts/codemod.ts` shows the shape.

1. Run the codemod with a `mode` param set to `assert`. It appends one `[New] extends [Old]` check per planned site. Use this relation, not identity: identity also fails on `readonly`, which pushes a run to skip the check. Fail `any` first with `0 extends 1 & New`, because `any` passes the relation.
2. Run `pnpm typecheck` on the target. The type checker proves each site.
3. Mark each passing site as proved in the plan, keyed to the site and never to its type text alone. Remove every failing site and list it with a reason under `skip`.
4. Run the rewrite. It rewrites only proved sites, prints a reason for any other, and deletes the appended check lines in the same pass.

`types(lang).typeOf` from `codemod/semantic` prints a type but proves no relation. Use it to plan sites; keep assert mode as the proof.

### Threading a parameter

Hand calls a value read from their nearest enclosing parameter with `tooling/src/codemods/thread-parameter`. Its plan names the callee, the file that declares it (`declaredIn`), the specifier to accept when the module does not resolve, the argument position, the binder names, the field to read, fillers for skipped positions and optional site keys. Run it with the repository root as the target, so each import resolves to its declaration through any specifier or barrel. A call with no binder in scope is refused; a call whose position already holds a value counts as present.

### Compiler-named sites

After a type change, rewrite the sites the compiler names with `tooling/src/codemods/compiler-sites`. Do not write a one-shot codemod for them.

1. Write the log from the target directory, so its paths are relative to it: `pnpm exec tsc -p <tsconfig> --noEmit --pretty false > codemod-compiler-sites.txt`.
2. Write `codemod-compiler-sites.json`: a list of rules. Each rule names a diagnostic `code`, an optional `message` regex, the node `kinds` at the error position and an `action`.
3. Pick the action: `replace` takes a `template` with `$NODE`; `delete` cuts a list member with its comma; `add-property` adds `name: value` to an object literal.
4. Use `$<group>` for a named group of the message regex. Use `$IN_SCOPE(a|b)` for the first of those names in scope, by `namesInScope` in `tooling/src/codemods/lib/scope.ts`: a parameter, a declaration above the site in an enclosing block, a hoisted function, a value import, the binding of an enclosing `for`, `for…of` or `for…in` loop, or a catch parameter.
5. List the names a rule's text needs under `imports`. `ensureImport` adds each import once, and a taken name gets a fresh one.
6. Dry-run the workflow. Rewritten, duplicate, skipped and unhandled counts must add up to the log's diagnostics; `duplicate` counts a second diagnostic on a site one rule already fixed. A site no rule handles is reported and left alone.
7. After the apply, rerun `tsc` into a fresh log. The rerun reports what is left.

### Export dispositions

Apply a reviewed table of delete, unexport and keep rows for top-level exports with `tooling/src/codemods/apply-export-dispositions`. Do not hand-edit an export cleanup.

1. Write `codemod-export-dispositions.json`: a list of `{ key, disposition }` rows. `key` is the ledger row key `<path>:<Name>`, as `pnpm unwired review --json` prints it; a knip export is `<file>:<name>`.
2. Run the workflow with `--param mode=targets`. It writes `codemod-export-targets.txt`, one `<path>#<Name>` per row its declaring file still declares.
3. Plan the sites over the whole tree: `xargs -a codemod-export-targets.txt pnpm unwired graph-sites --out=codemod-export-sites.json`. A report scoped with `--files` is refused.
4. Run the workflow with `--param mode=explain`. It edits nothing and writes `codemod-export-outcomes.json` and `codemod-export-explained.txt`: one `<site key> <outcome>: <detail>` line per planned site no edit keys.
5. Read the refusals in the outcomes. `moved` means the file no longer declares the name. `gained-reader` lists each site the review did not see. A delete allows only its declaration and export sites; an unexport also allows sites in its own file.
6. Dry-run the workflow with `--format jsonl > dry.jsonl`.
7. Reconcile: `xargs -a codemod-export-targets.txt pnpm unwired graph-sites --reconcile=dry.jsonl --explained=codemod-export-explained.txt --out=reconcile.json`. An unexplained key is a site no outcome accounts for; stop and read it.
8. Apply: run the workflow without `--dry-run`. It writes both files again. Use `--trial` before a large delete.

An unexport also removes every barrel specifier that re-exports the name. A default export, a value and a type that share a name, and one declarator of a shared statement are refused by shape.

### 7. Apply

1. Run the dry-run command without `--dry-run`.
2. Rerun the dry run. It must report no `run_diff` event.
3. Run `pnpm typecheck` and `pnpm lint:eslint` on the touched paths, then `pnpm exec biome check --write <files>`. Typecheck alone misses lint findings. When the target has type errors before the run, compare instead (see below).
4. Remove unused imports the rewrite left, with a scoped removal over the touched files.
5. Run the affected tests. The commit hook checks staged files.
6. Keep the codemod directory when the rewrite may recur or its fixtures document a shape. Delete a one-shot codemod in the same commit that applies it.

A differential typecheck counts only the errors the run added. Key each error by file, code and message, without its line and column, because the rewrite moves lines:

```bash
pnpm typecheck <tsconfig> > <scratch>/tc-before.txt
# apply the codemod
pnpm typecheck <tsconfig> > <scratch>/tc-after.txt
key() { grep ': error TS' "$1" | sed -E 's/\([0-9]+,[0-9]+\): /: /' | sort -u; }
comm -13 <(key <scratch>/tc-before.txt) <(key <scratch>/tc-after.txt)
```

Every line it prints is a new error. Fix or skip each site, then rerun until it prints nothing.

A migration that a census can list runs as one workflow: a `shell` plan step, one `forEachFile` step per language, then `shell` steps that format, rerun the census and typecheck.

- Gate the apply steps on a param, and read `dryRun` from `WorkflowContext`.
- Stop a run with `failStep` when the plan and the tree disagree, or end it with `fail(message, { output })` to keep a report.
- A workflow has no step that runs after a failure, so the command that starts it owns the transaction. `pnpm migrate-owner <owner>` plans and previews a `component.axis` recipe owner; `--apply` rewrites, formats, proves and typechecks, and restores every planned file on a failure. Its workflow is `tooling/src/codemods/class-token-to-prop/workflow.ts`.
- Prove a move before you plan it. `tooling/src/ui-facts/move-proof.ts` states the rule: nothing that renders after the axis's slot conflicts with the class, and the variant value the prop selects does exactly what the class did.

### 8. Close

- Turn on a lint rule at zero, so the shape cannot return. Fix every remaining site first; never add a baseline.
- Rerun the census. The owner's count reaches zero, or each remaining site is on the hand-edit list.
- Hand the hand-judged sites to a lane. See "Hand-off".

## Shared helpers

`tooling/src/codemods/lib/` holds the syntax helpers codemods share. They run in the transform sandbox, read no other file, and take any `SgNode` through the `Syntax` interface. Use a helper instead of a copy; add one only when two codemods need it. Each module's fixtures are `lib/tests-<module>/`, run by `lib/scripts/<module>.ts`.

| Module | Helpers |
| - | - |
| `binding.ts` | `bindsPlanned`, `importOf`, `importBinding`: whether a name is the planned declaration, and which import it reads |
| `scope.ts` | `bindingNames`, `namesInScope`, `nearestBinder`, `scopesOf`: what each scope around a site binds |
| `members.ts` | `deleteMember`, `deleteMembers`: delete a list member, its statement when it was the only one; `leadingComments`: the comments directly above a node, never a comment that trails the token before it |
| `syntax.ts` | `unwrap`, `outerOf`, `stringText`, `keyText`, `memberName`: see through wrappers and read keys |
| `plan.ts` | `readPlan`, `parsePlan`, `planSites`, `planMember` and the `plan*` readers: one error shape for a bad plan, map or config. Read every JSON input through them; a free-form config gets its own `PlanReader` |
| `site-key.ts` | `SiteKeys`, `referenceKind`, `enclosingNames`, `rowKey`, `declarationAt`: plan keys |
| `specifier.ts` | `importSpecifier`, `planSpecifier`: the import specifier a file writes for a module, in the form the import policy wants; `planImports`: a `package.json` `imports` map |
| `positions.ts` | `keyPositions`, `shapeKeys`, `parsePosition`, `parseLineOrdinal`: a keying run's producer positions to site keys |

## Run, test and debug

| Task | Command |
| - | - |
| One codemod's fixtures | `pnpm codemod jssg test -l typescript tooling/src/codemods/<name>/scripts/codemod.ts tooling/src/codemods/<name>/tests` |
| One lib module's fixtures | add `--compat off`: `lib/` has no `codemod.yaml` to name the engine |
| One case | add `--filter <case>`; the fixture argument stays the parent `tests/` directory |
| A case that resolves imports across its files | add `--semantic-workspace` |
| Every codemod's fixtures, cross-file and refusal cases, and a workflow dry run per package | `pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts` |
| Script and workflow types | `pnpm typecheck tooling/src/codemods/tsconfig.json` |
| Workflow build and callback rules | `pnpm codemod workflow validate -w tooling/src/codemods/<name>` |
| Workflow params | `pnpm codemod workflow inspect -w tooling/src/codemods/<name>` |
| Node tree of a snippet | `echo '<code>' \| pnpm codemod ai dump-ast --language typescript`, or pass a file path |
| Node kinds and fields | `pnpm codemod ai node-types typescript` |
| Upstream docs | `pnpm codemod ai docs <name>`; `jssg-gotchas` and `ast-grep-gotchas` before a new transform |

- Pick `-l` from the fixture extensions: `tsx` when a case holds a `.tsx` file, `css` for CSS. The suite test does the same.
- Run `jssg test -v` or `--sequential` to read one failing case.
- `reference/workflow.md` covers steps, tasks, dry runs, resume, sharding and the test tools, with every `jssg test` flag.

## Hand-off

A codemod rarely covers every site. Hand the rest to a lane with two artifacts.

1. A hand-edit list: one row per site the codemod did not change, with `path:line`, the shape and the reason.

   | Site | Shape | Reason |
   | - | - | - |
   | `packages/server/src/<file>.ts:<line>` | the matched code | why the owner does not write exactly what it replaces |

2. A skips plan: the JSON file the codemod reads, listing each site it must leave by key and reason. A rerun then reports the same skips instead of new findings.

- Put the list in the work item's evidence or the lane's brief, never only in a report.
- Take each reason from the run's `warn` lines, its data and the plan's skips, not from memory.
- Name the owner each site needs. A site that needs a new owner is a design question for the lane, not an edit.
- Include the census commands and their counts, so the lane can rerun them.

## Gotchas

| Fact | Consequence |
| - | - |
| `range().index` and `Edit` positions are UTF-8 byte offsets | Never index `root.text()` by them. Use `new TextEncoder().encode(text)` for byte lookups. |
| Each file runs in a fresh QuickJS runtime | A module-level cache dies between files. Build an index in an earlier step and pass it as params. |
| `jssg test -u` rewrites `expected` outputs as well as `data.json` | Diff the outputs first. Run `-u` only to write `data.json`, then read the whole diff. |
| `data.json` is compared byte for byte | Keep it without a trailing newline. |
| Overlapping edits throw, and a new syntax error fails the file | Skip nested matches with `not: { inside: ... }`. Pass `{ overlaps: "first-wins" }` or `{ check: false }` only with a comment that says why. |
| `workflow upgrade` adds `{ overlaps: "first-wins" }` to every `commitEdits` | Never run it on a native package. |
| `symbols().definition` reports an unaliased import from an unresolved module as `kind: "local"`, and a resolved one as `external` | Read the rule under "Is a name an import" in `reference/semantic.md`. |
| `Lookup.get` takes a node or its `key()` | Use `root.nodeByKey(key)` to get a typed node back, with no cast. |
| `TransformData` has an index signature | An interface value does not satisfy it. Return an object literal. |
| A `forEachFile` callback cannot use a function declared inside `main` | Declare helpers at module level, or import them. Callbacks can call imports. |
| A dry run skips `shell` steps | Run the plan step by hand before a dry run that reads its output. |
| A `shell` step starts in the `--target` directory | Write commands relative to the target, or set `cwd`. |
| `types` from `codemod/semantic` needs `typescript@7.0.x` or `CODEMOD_TS_API` | `typeOf` answers `undefined` on this tree without it. `reference/semantic.md` holds the procedure. |
| `--language typescript` skips `.tsx`; `--language tsx` also visits `.ts` and parses it with the TSX grammar | Give a mixed target one step per language with `include` globs. |
| tree-sitter parses `await using x = ...` as `await (using = ...)` | No `ERROR` node appears. Do not target explicit resource management declarations. |
| The fixture argument is the parent `tests/` directory | Use `--filter <case>` to run one case. |
| The transform is the module's default export | `biome.json` turns `noDefaultExport` off for `tooling/src/codemods/*/scripts/*.ts`. |
| `jssg test` without `--semantic-workspace` resolves lookups within one file only | Pass the flag; it makes each directory case's temporary directory the workspace. |
| `jssg test` runs the transform alone, so it never sees the edits the workflow commits in other files | Put a case that edits other files under `tests-crossfile/`; the suite runs it through `workflow run`. |
| `--expect-errors` and `expect_errors` in `test.config.json` do not pass a case whose transform throws, on the pin | Keep refusals under `tests-refusals/`; the suite also checks the message and that the input stayed unchanged. |
| The sandbox `fs` types declare no `existsSync` | Call `files.exists(path)` from `codemod/files`. |
| `page.evaluate`, `evaluateAll`, `evaluateHandle`, `waitForFunction`, `addInitScript`, `$eval` and `$$eval` serialize their callback to the browser | An imported helper does not exist there. Skip these callbacks; typecheck passes, so only ESLint's error-typed argument shows the break. |
| A bare pattern such as `case $S:` matches nothing in ast-grep | Write the whole node, for example `switch ($X) { case $S: $$$B }`. |
| A metavariable cannot match inside a string literal | Match the string node and test its text. |
| ast-grep exits 1 on no match, and on a wrong language or path | Read `scannedFileCount` from `--inspect summary`, and count such shapes from another source. A zero count proves nothing. |
| A token gate that matches most files saves nothing | Gate on a syntax-shaped check, or let `getSelector` decide. |

## Reference

- `reference/api.md`: modules, the transform contract, rules, nodes, edits, files, capabilities and runtime hooks.
- `reference/workflow.md`: `workflow.ts`, steps, `forEachFile`, tasks, dry runs, resume, sharding and tests.
- `reference/semantic.md`: `codemod/semantic`, the import rule, the TypeScript checker pin, probes and the judgment for typed codemods.
- `reference/hiding-shapes.md`: the checker census (`pnpm unwired graph-sites`), the site key rule, and the shapes that hide a site from a syntax census.
- `tests/tooling/codemods/fixtures.suite.repo.int.test.ts`: how the suite picks a language, runs cross-file and refusal cases, and dry-runs each workflow.
