# Workflows, runs and tests

How a codemod here runs: `workflow.ts`, its tasks, dry runs, resume, sharding and the test tools. The source is the pinned `codemod` package's declarations (`types/modules/workflow.d.ts`) and the docs.codemod.com workflow reference, testing, sharding and upgrade pages.

## Package layout

| Path | Role |
| - | - |
| `codemod.yaml` | `engine: "2.2"`, name, description, `targets.languages`, `capabilities`, the workflow path |
| `workflow.ts` | the default export runs the steps |
| `scripts/codemod.ts` | the transform: default export `Codemod<T>` plus `getSelector` |
| `tests/<case>/` | fixtures for `jssg test`: `input` and `expected`, plus `data.json` |
| `tooling/src/codemods/run-transform.ts` | runs one transform on a `forEachFile` file: selector, write, data |
| `tooling/src/codemods/tally.ts` | `count(metric, label)` and `withCounts(transform)`: per-file counts as data |

`engine: "2.2"` selects the strict engine. A package without it, or a `workflow.yaml`, runs in 2.1 compatibility mode: first-wins overlaps, unchecked writes, `definition()` and `references()` on nodes, file-scoped lookups. `--compat 2.1|off` on `workflow run`, `jssg run` and `jssg test` overrides it. Every codemod here is native; a `compat` event in a run's JSONL means a package lost its engine line.

## The house workflow

`tooling/src/codemods/strict-object-sites/workflow.ts` shows the shape: one `step` per language, each a `forEachFile` whose callback calls `runTransform`.

```ts
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the plan file */
  readonly sites?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { sites: params["sites"] ?? "codemod-strict-object-sites.json" };
  await step(
    "Rewrite listed sites: TypeScript files",
    forEachFile({ include: ["**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
```

- Declare params in a `Params` interface with a doc comment each. `codemod workflow inspect` lists them.
- A `string` param stays a string (`--param s=19` gives `"19"`); other params are parsed as JSON when they parse (`--param n=5` gives `5`).
- Keep `include` to one extension per step. A `"tsx"` selector also takes `.ts` and `.js` files, and a `"typescript"` one takes `.js`.
- `tooling/src/codemods/prove-population/workflow.ts` loops the languages in the body instead of repeating the step. Both forms are fine.
- `tooling/src/codemods/class-token-to-prop/workflow.ts` is the multi-step example: plan with `shell`, rewrite, format, prove, typecheck, gated on params and `dryRun`.

## Steps

`step(label?, task, options?)` runs a task as a durable step and returns its frozen result.

| Option | Default | Does |
| - | - | - |
| `retries` | `0` | run a failed step again, up to this many more times |
| `retryDelay` | `"1s"` | wait before each retry |
| `timeout` | none | fail one attempt that takes longer |

A function step, `step("label", () => value)`, runs once in its own isolate and records its JSON result. The body outside steps runs again on every resume, so it must come out the same each time.

## forEachFile

| Form | Result |
| - | - |
| `forEachFile(selector, callback)` | `{ outputs, changes, failures }`; `outputs` holds the callback's return values in path order |
| `forEachFile(selector, callback, reducer, initial)` | `{ reduced, changes, failures }`; the reducer folds outputs as files finish |
| `forEachFile(selector, astGrep(rules, { repeat }))` | `{ changes, matches, failures }`; ast-grep rules with no JavaScript per file |

Selector fields: `include`, `exclude`, `language`, `containing` (only files whose text contains a string), `concurrency` (files in flight per worker). `semanticAnalysis` and `capabilities` are accepted and ignored.

The file object: `file.path`, `file.text`, `file.language`, `file.write(text, { check })`, `file.rename(path)`, `file.delete()`. Changes apply when the step ends, after conflict checks.

- A callback that throws fails only its file. The step finishes `partial`, and the run exits `2`.
- A callback that fails on every file fails the step.
- Two changes to one path in one step fail the step before anything is written.

### Callback rules

A callback runs in its own isolate. The build copies in what it uses:

- module-level constants, functions and classes;
- local variables of the surrounding function, as frozen JSON copies;
- imports: `codemod/ast-grep`, `codemod/files`, `codemod/runtime`, `codemod/semantic`, `path` and local files.

These are build errors: assigning to an outside variable, using a function or class declared inside `main`, calling `step()` or `forEachFile` inside a callback, and passing a callback by name instead of inline or imported. A local that is not JSON (a `Set`, a `Map`) fails when the step starts. Run `pnpm codemod workflow validate -w <dir>`; TypeScript does not check these rules.

Inside a callback, `fs`, `fetch`, `child_process`, timers and writes to `process.env` fail. `process.env` reads give `undefined`. Use `codemod/files`, `http()`, `shell()` and params instead.

## Tasks

| Task | Does |
| - | - |
| `shell(command, { env, cwd, allowFailure })`, ``shell`command` `` | runs in the `--target` directory; template values are quoted; result `{ stdout, stderr, exitCode }` |
| `http(url, options)` | one request as a step; `dryRun: "perform"` sends it in a dry run (experimental) |
| `shard(options)` | groups files for one run per shard (see "Sharding") |
| `codemod(source, { params })` | runs another codemod package inside this step |
| `approval(message)`, `choose(message, options)` | waits for a person; `--no-interactive` stops at it with exit `3` |
| `sleep(duration)`, `waitForEvent(name, { timeout })` | waits as a step (experimental) |
| `commitChanges(changes)` | commits edits across files and whole-file changes at the end of the step (experimental) |
| `fail(message, { output, exitCode })` | ends the run as failed with its report kept; exit `2` by default; body only |
| `agent`, `ask` from `codemod/ai`; `branch`, `commit`, `pullRequest` from `codemod/git`; `dependencyGraph` from `codemod/deps` | not used here |

## Dry runs

- `--dry-run` writes nothing and is never saved, so it cannot be resumed.
- Shell, HTTP and agent steps are skipped. A skipped shell step logs `skipped: shell commands do not run in a dry run` and gives `{ skipped: true }`.
- Later steps read the earlier steps' changes from memory.
- `WorkflowContext.dryRun` tells the body which mode it is in. `class-token-to-prop` refuses a preview that is not a dry run.
- With `--format jsonl`, each changed file is one `run_diff` event (`path`, `diff`, `additions`, `deletions`), and `run_finished.output` holds what the body returned.

```bash
jq -r 'select(.event=="run_diff").path' <scratch>/dry.jsonl
```

## Runs and resume

Every real run is saved. Only one run at a time can work on a target.

| Command | Does |
| - | - |
| `pnpm codemod workflow list` | the saved runs |
| `pnpm codemod workflow status --id <id> --format json` | one run's steps, result and the question it waits on |
| `pnpm codemod workflow resume --id <id>` | replay finished steps and continue; `--approve` gives approvals; `--force` reruns changed or rejected steps |
| `pnpm codemod workflow cancel --id <id>` | end a run as canceled |
| `pnpm codemod workflow inspect -w <dir>` | the workflow's params and steps (experimental) |

| Exit | Means |
| - | - |
| `0` | the run succeeded |
| `1` | a step failed, or the run was paused, canceled or rejected, or the workflow did not build |
| `2` | the run finished with failed files (a partial step), or the body called `fail()` |
| `3` | the run waits at an approval, or a resume needs `--rerun-step` or `--skip-step` |

## Sharding

`shard({ method, target, files, filter, previous })` groups files. `method` is `{ type: "directory" | "codeowner", maxFilesPerShard, minShardSize }` or `{ function }`. Each result has `name`, `_meta_shard` and `_meta_files`. Run the rewrite per shard with `forEachFile({ include: current._meta_files, ... })`. Pass the earlier result as `previous` to keep assignments stable. Sharding serves one pull request per group; a local run here does not need it.

## Testing

| Tool | Tests | Use here |
| - | - | - |
| `pnpm codemod jssg test -l <lang> <codemod.ts> <tests dir>` | one transform against `tests/<case>/` fixtures, plus `data.json` | every codemod; `tests/tooling/codemods/fixtures.suite.repo.int.test.ts` runs them all |
| `pnpm codemod jssg test --callback ...` | a `forEachFile` callback file | not used |
| `runWorkflow`, `fixtures`, `assertTree` from `codemod/testing` | the whole workflow on a temporary copy | not used: semantic lookups throw on the Node.js host unless `host: "quickjs"` |

`jssg test` details:

- The test directory is the parent `tests/`; `--filter <case>` runs one case.
- A directory case compares every file: created files must sit in `expected/`, removed files must be missing from it.
- `data.json` holds `[{ "file": ..., "data": ... }]` with sorted keys and no trailing newline. A missing one is written on the first run. A changed one fails as `<case>: data.json`.
- `-u` rewrites `expected` outputs as well as `data.json`.
- `--strictness ast` ignores formatting. Keep `strict`, the default, unless formatting is not the transform's job.
- A case whose run stopped early skips its `data.json` check.

## Upgrading a package

`pnpm codemod workflow upgrade <dir> --dry-run` previews the move of a `workflow.yaml` package to `workflow.ts`. Do not run it on a native package: it proposes `{ overlaps: "first-wins" }` on every `commitEdits` call, even under `engine: "2.2"`.
