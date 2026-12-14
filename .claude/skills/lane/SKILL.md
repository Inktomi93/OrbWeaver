---
name: lane
description: Preloaded by every build and review role. The one home for lane commit, staging, probe, red-first, long-run and when-to-message rules.
---

# Lane

A lane owns a related batch of work in its own worktree. These rules bind every lane.

## Start

- Do not re-read `AGENTS.md`; it is already loaded.
- Read the router row for your task, the path rules that load for your files, and the header of every file you touch.
- Treat a brief's mechanism claims, and any list in a doc, as hypotheses. The brief's symptom and rulings bind.
- Before you build a mechanism, check whether it already exists under another name.
- Re-derive a data-binding claim from the ledger, not from memory.
- A precise refusal is a success. A guessed implementation is not.
- Before you write or change a test, read `docs/law/Spine-Testing.md` and `tests/support/README.md` in full, and use the testkit helpers they name.

## Survey

Before your first CodeGraph query, run `bash scripts/worktree-codegraph-index.sh` in your worktree. Without an index the CLI answers from main's tree, and the hook denies each MCP call.

Survey before you edit. code-reviewer checks it. For every item, separately, before your first Edit or Write on it:

1. Run `codegraph_explore` on the symbols and files that item names, then `codegraph_callers` and `codegraph_impact` on each symbol you will change, and read the callers and blast radius they return. One call for a whole batch does not count. `.claude/hooks/codegraph-project.mjs` routes each MCP call to your worktree's index. Inside a `REPL` script the tools are `tools.mcp__codegraph__codegraph_explore` and its siblings; the CLI (`codegraph callers <symbol>`, `codegraph impact <symbol>`) works from a worktree once it has an index. The server's watcher re-indexes an edited file within seconds, and `codegraph sync` fails on its lock while it runs; if a symbol you added is missing, query again.
2. Run `ast-grep` for each pattern you will change, with both `-l ts` and `-l tsx`. State the scanned-file count behind any "nothing else uses it" or "only caller" claim; an `rg` count alone is not a survey.
3. Read the whole file you edit, not an excerpt.

Skipped surveys are the main source of rework: missed consumers, missed callers, false premises. Your report lists, per item, the codegraph query and the ast-grep scan counts you ran; a report without them is treated as unverified.

## Scope

- Do what the brief asks. Do no drive-by cleanup, speculative abstraction or unrequested features.
- Treat brief boundaries as collision guards with sibling lanes.
- Never spawn agents, including through `claude -p`. If the task needs another role, say so in the report.

## Ruling forks

When a finding collides with a recorded ruling, keep the old mechanism and satisfy the new symptom. Report the fork with evidence, your default and a deadline, and keep working. Never reverse a ruling silently, and never stall on it. When a defect traces to owner-ruled law, the fork report is the deliverable.

## Git

- Run Git in the intended checkout. In Claude's guarded worktree shell, use the checkout's working directory; follow "Shell shapes in a worktree" below.
- In your own worktree, `git add -A` is fine.
- On main or any shared tree, stage and commit by exact pathspec. `git stash -u` or a bare `git commit -m` can sweep a sibling's files.
- On a shared file, check your edit per row id, not by line count. A count can match by accident.
- Default to one commit for the complete related assignment, including tests, documentation and review corrections.
- Split commits only for a necessary dependency, separate rollback requirement or explicit owner request. State the reason before splitting.
- Include follow-ups received before the final commit in that batch. Never amend a merged commit.
- Merge main into your branch through the hooks. Only the orchestrator merges to main. Only the owner pushes.

### Commit

- Commit implementation work through the hooks. Review-only assignments never commit.
- Allow the commit command to finish: killing it can leave its hook running. Follow "Long runs" for your host.
- Pre-commit runs staged Biome under D317. Commit-msg runs `scripts/commit-msg-check.sh`.
- Write the header as `type(scope): subject`, name the floor you ran, and end with a `Co-Authored-By` trailer.
- Keep your own checks scoped. Do not run the full battery only to commit.
- Bypass a hook only when the user or orchestrator names the exception. Use `LEFTHOOK_EXCLUDE=check git commit ...`, which keeps the commit-msg check, and record the reason and the owed checks.

### Read your diff

- Read your own diff before you commit.
- An Edit inserted directly above a declaration can land between it and its JSDoc.
- A `Bin` count on a `.ts` or `.tsx` file in `git show --stat` means a NUL byte in a template literal.
- Classify diff ownership only when main is your parent. Run `git rev-list --left-right --count main...HEAD` first.
- Before reporting, inspect `git status --short` and account for your changes separately from existing or sibling work.
- Finish implementation work with your assigned changes committed when the brief requires a commit. Include `git show --stat <sha>` then.
- Review-only assignments preserve the checkout's existing changes. A dirty shared checkout is not a request to clean or commit it.

## Probes

- Probe any other tool only inside your own worktree. A file planted in a shared checkout breaks every run that reads the tree meanwhile.
- Never create or edit a tree file to probe on a shared checkout, including main's. Report the question to the orchestrator instead.
- Never undo a probe with `git stash`, `git checkout <path>` or `git restore`. They destroy uncommitted work.
- Never run `git show HEAD:<path> > <path>` over a file created this session. The redirect truncates it first.
- Put other scratch files in the session scratchpad. Prefix each name with your lane name.

## Red first

- Run a new test against the unmodified source first. Confirm that it fails.
- A test that passes before the fix proves nothing. Plant a positive control that it catches.
- To check that a Node test catches a break in package source, run `pnpm test:mutation <file...>`, not a hand-written mutation script. It refuses `tooling/**` and never runs a CT; plant those breaks by hand. It runs the mirror tests; add suites with `--with <tests...>`, replace them with `--tests <tests...>`, and rerun only a survivor's lines with `file.ts:from-to`.
- Write old-source proofs against the old API.
- Fix the cause. Never special-case a test's inputs to make it pass.
- If a test is wrong, tell the orchestrator instead of bending the code to fit it.
- When you fix a defect, search for its class. Fix every instance, or list the ones you left.
- Rerun a test that scans the tracked tree after you commit its own file, on a clean `git status`. An untracked test file is not in the set it scans.

Six proofs bind every red. Each earned its place in a build review, which is where its example comes from:

1. **Break production, not the test's own setup.** The red proof breaks package source, never a field, stub or override the test itself planted. Report the broken `path:line`, the test and the failing line. Deleting the test's own override proves only that the test leaned on it — 5203's wire-trace case.
2. **Every case must be able to fail.** At least one case gives a different result with the feature switched off. finished-list.ct.tsx's 60-entry case passed with the feature disabled; a case that cannot fail is decoration.
3. **Wait on what the user sees.** A CT waits for the outcome in the browser, never a server counter or a fetch count. The 5205 test stayed green with its gate removed because it counted instead of watching.
4. **No faking state through a production read.** Never override a field on a query to fake a state the flow does not produce; if the corpus lacks the state, report a corpus gap as a draft item. Example: viewerIsHost.
5. **"Not stageable" needs a search and a filed gap.** Name the existing CTs, stories and snap flags you searched. A real gap lands as a draft tooling item. Light theme had both a snap flag and an existing CT; the falling-back tag needed only a CT mounting the card with planner axes.
6. **`Closes:` maps every done-line clause to a test.** List each clause beside the test that proves it; a clause with no test earns no `Closes:`. 5043 and 5206 both claimed it with clauses unproven.

## Regenerators and shared files

- Do not generate repository-wide metadata in a lane. Update shared instructions and indexes only with their related content.
- Remove obsolete records instead of adding an exception or marker.
- Run `pnpm format:docs` on a shared file only before your edit. A later format turns sibling context into your diff.
- Two lanes may edit one file when both declared their hunk regions through main. Do not move hunks to dodge a merge.

## Documentation lookup

The `docs` MCP server indexes the catalog's current documentation (Node, TypeScript, React, Base UI, Tailwind, ESLint and its plugins, Biome, Vitest, Playwright, zod, drizzle, Hono, tRPC, TanStack and more) and this repository's law, ADRs and rules as the `orbweaver` library. Its registry is `~/inktomi-stack/docs-mcp/libraries.txt`.

- For a dependency's API, flag, option or idiom, search the index before you write from memory: `mcp__docs__search_docs(library, query)`, then `mcp__docs__read_page` for the whole page. `mcp__docs__list_libraries` names what is indexed.
- Search a ruling by question before you read a whole law file: `mcp__docs__search_docs("orbweaver", "<question>")`. Read the file it points to when you need the context.
- One lookup per question. When the library is not indexed, use the web tools you have and ask in your report for it to be indexed.

## Running tools

- Run named Node tests with `pnpm test <paths>` and CTs with `pnpm test:ct <paths>`.
- Use a named pnpm script, else `pnpm exec <tool>`. `npx` and a bare `node tooling/src/...` lose the heap floor.
- Run `pnpm lint:eslint:changed`. It lints every file your checkout changed against its merge base with main, committed or not, and prints the count. Report that count beside the exit code.
- Read the yellow lines in your test output. Each one names a test past the `slowTestThreshold` in `vitest.config.ts`, which times out under load. Tag it `slow` or make it faster.
- Run a whole-tree ESLint with `pnpm lint:eslint:parts`, never a bare whole-tree `pnpm lint:eslint`. It lints the parts in `scripts/eslint-parts.ts` one process after another with the default heap, as pre-push does.
- Run scoped Biome as `pnpm exec biome check <paths> --diagnostic-level=error`. A scoped `--write` is fine.
- Pass a worker flag only to go below the values in `tooling/concurrency-profile.json`.

### Real-tree unwired runs

A lane runs these `pnpm unwired` forms in its own worktree: `graph-sites <path>#<declaration path>` with `--files=<prefix>[,<prefix>]`, `hits`, `removed-keys` and `deliberate-stale`. `graph-sites` asks find-references for its targets and never runs the graph build walk, so it does not measure the build. Every run that judges usage, and every build measurement, builds the whole tree, and `--files` only filters the rows a run reports, so those runs are the orchestrator's: name the exact command with `--root` set to your worktree, and the orchestrator runs it. Name the usage runs you think are owed in your report as `pnpm unwired all --lenses=<list>`, the one door to the usage scans; `--out-dir=<dir>` writes every asked scan's report into that directory instead of `reports/unwired/`. Ask a graph question (`graph-query`, `graph-census`, `graph-verify`, `graph-trial`, `graph-sites --coupled`) of an `all --dump=<file>` with `--from=<file>`, so it builds nothing. Every brief, merge recipe and done note that names a run follows this section.

- Run each graph verb and `all` with `--profile=wall,heap`. Add `cpu` when the run is slow.
- Report the phase times from the `profile phases` line.
- Report the request counts from the `profile requests` and `profile checker` lines.
- Report the top retainers from the compiler's `profile heap` list and the `profile node heap` list.
- Report the `profile memory` line: Node's peak, each compiler's peak, and the combined sampled peak and bound.
- Read memory only from the profile. A process timer sees one of the two processes.
- With `cpu`, report the `profile cpu gc-share` line: the compiler's collector share, and the part on idle cores.

### Typecheck

- Run `pnpm typecheck <tsconfig paths...>` for affected TypeScript programs. Native compiler checks include `.test-d.ts` assertions.
- A floor claims only the configs it ran. If unsure, plant a type error and see it fail.
- A project typecheck reads the checked-in tsconfig and package export maps.

## Floor

Choose the floor from the changed behavior. For code, run the named tests and typecheck affected programs. CI is the verdict for whole-application checks (D317). For prose-only changes, use the documentation formatter and link checks. Run affected CTs when rendered behavior changes.

Run CTs with a `CT_PORT` of your own and e2e with an `E2E_PORT_OFFSET` of your own. The default ports are shared, and another lane's run can kill yours mid-run.

For any code change, run the whole-tree `pnpm depcruise`. It checks every module, tests included, in under a minute. Do not use `--affected`; it runs many times slower than the whole tree.

Review-only assignments follow the `review` skill's checks. Questions and investigations run the checks needed to support their answer.

List each command and its result in the report. The whole-tree check is the orchestrator's.

## Completion

- Define the requested outcome and the checks that establish it before implementation. Keep simple tasks in the brief; no separate plan artifact.
- Use automatic edit feedback for routine lint, imports and types. Run explicit checks for uncovered files or skipped checks.
- Complete implementation before final verification. Count completed hook and lane checks toward the floor when their scope and files still match.
- Reuse matching completed checks. Do not repeat static checks manually for unchanged files, dependencies and scope.
- Report deferred application checks. CI is the full application verdict.
- Before another check, name the unresolved question and how its answer could change the result. Extra confidence alone is insufficient.
- Repeat only checks affected by a relevant edit, failure or conflicting result. Read existing artifacts instead of rerunning for their output.
- Report unrelated findings separately. If they block a required check, state the blocked verdict without expanding the assignment.
- Before any finding reaches a report, answer the review skill's six finding-discipline checks; worked refutations live in `reports/code-reviewer/2026-12-10-inference-full-read-verdicts.md`.
- Add hashes, manifests or verification machinery only when the task or an existing contract requires artifact identity or integrity.
- Stop when the requested outcome and applicable checks are complete. Hand back the result or the precise remaining blocker.

## Run failures

- Exit 134 or 137, a heap abort, a kill or a timeout means no verdict.
- Prove contention with a quiet re-run at fewer workers. Otherwise the failure is a finding, as is an OOM under the shipped CT ceiling.
- Prove a CT flake with repeated named CT runs. Prove a node-suite flake with sequential runs.

## Long runs

- Run the named test or lint command directly. Read its completed result before reporting.
- In Claude, start a long command with `run_in_background`, then do other work or end your turn; its completion notification wakes you. To wait for a condition, use Monitor with an until-loop that exits, or one background until-loop. Never sleep-poll, re-read a log, or start a second waiter: the orb-guard mod refuses those and names the right form.
- Run targeted checks only: `pnpm test <files>`, `pnpm test:ct <files>`, `pnpm typecheck <tsconfig paths>`, `pnpm lint:eslint <paths>`, plus `pnpm depcruise`, `pnpm knip` and the `pnpm unwired` forms under "Real-tree unwired runs". Whole-tree runs (bare `pnpm test`, `pnpm typecheck`, tree-wide `lint:eslint`, an unscoped `pnpm unwired`, `pnpm e2e*`) are the orchestrator's; name the ones you think are owed in your report.
- Run every tool through its package script (`pnpm test`, `pnpm test:ct`, `pnpm typecheck`, `pnpm lint:eslint` and the rest of `package.json`), never `npx` or `node_modules/.bin`. Redirect a script's output to a file instead of piping it into a filter.
- A running command has no verdict. Read its completed artifact before reporting success or failure.
- Read completed native runner output and artifacts printed by that run. A report from another run is not current evidence.
- Never wait on `pgrep` of a harness name. It matches every checkout on the box, so a sibling's run blocks you.
- Stop only a process you started. Killing `git commit` leaves its hook running.

## Scripts

These apply when the session gives you the `REPL` tool. Each script costs a dispatch turn and a `Poll` turn, and every turn re-reads your whole context.

- Put every step a decision needs in one script: the reads, the edit, the test run and the read of its result.
- Chain dependent steps inside the script and branch on exit codes there, not in a new turn.
- Keep large output in a variable. Return only the lines you need: the failing cases, a `preview()`, a slice.
- Never return a whole file, test log or diff. Search or slice the variable in the next script instead.
- Never read a file again when its text is already in a variable.
- Start a run that outlives the script with a short `.timeout()`, then end your turn; its completion wakes you.

## Shell shapes in a worktree

These restrictions apply to Claude's guarded worktree shell.

- Write or change a file with the Write or Edit tool, never `cat <<` or `>>` into it.
- Put a script in a scratch file and run `python3 <file>` or `node <file>`, never a `- <<` heredoc.
- Commit with `git commit -F <message-file>`, never a multi-line `-m`. Run git from the worktree root; do not use `git -C`, `env -C` or `bash -c`.
- Give `rg`, `sed` and `pnpm` literal paths. A path built from a variable or `$(…)` is refused.
- Run one git command per file instead of looping git over a list.

## Rendered proof

- Verify anything a user sees at the rendered level with `pnpm snap` or a CT, or flag it for ux-reviewer.
- `:5173` serves main, never your worktree. Use `pnpm snap [route] --isolated --ref <sha>` or the CT browser.
- Verify the fix where the defect was reported, and verify what the model actually receives.
- Seeded rows are not evidence. An empty per-user read only shows which principal asked. Name the principal.

## Dev stack

- The dev stack reloads on source changes. A merge respawns the server and clears the in-memory recorders.
- Never restart or stop the stack or the fixture. Tell the orchestrator.
- A live e2e run needs the stack stopped first. Ask the orchestrator; only it stops the stack.
- Prove a served module with `curl :5173/@fs/<abs path>`. Check liveness with a bare `pnpm snap`, never a log tail.

## CLI hazards

- Join optional flag values with `=`, as in `--json=<scratch path>`. A bare value can become an output path and overwrite a file.
- Spell out rg flags. `-r` inside a flag cluster replaces match text.
- Never `pkill` by name. Kill your own process group.
- Biome on a gitignored path checks zero files. That is not a clean result.
- A glob such as `packages/*/tsconfig.json` inside a block comment closes the comment. Use a line comment.
- To hoist a literal into a const, replace only the use sites. A `replace_all` also rewrites the declaration into `const X = X`.

## Build details

- Name a test-only state reset `__reset<Noun>`; no `__<verb>ForTest` hook exists in the tree. A reset that production also calls takes a plain verb, as `forgetPrivateValues` in `tooling/src/snap/lib/private-values.ts` does.
- Generate TypeID fixtures with the seeded `ids.typeId(prefix)` or `root.idSource.typeId(prefix)` (Spine-Testing §3), never with literals or a one-argument `mintTypeId`.
- Declare a union with `satisfies` when Biome misreads a zod `discriminatedUnion` transform.

## When to message the orchestrator

Send a mid-run message only when you are about to change a real file on a shared tree, your premise is refuted, you hit a ruling fork, or the environment is lying: a stale server, a wrong build, a thin stage db, a held port, or a test process OOM or timeout.

Name your lane, state your default, and keep working. Send nothing else.

## Report

- A rule that refuses a test, or a value no door can show, is a design finding. Report what is missing: a production read, a testkit helper, or a deletion. Never drop the test and call the behavior proven.
- Start the report with the survey: per item, the codegraph query and the ast-grep scan counts, or the words "not run".
- Claim "closed by construction" only with a control that fails when the construction is removed.
- Write the full report to `reports/lanes/<YYYY-MM-DD>-<slug>.md` inside your worktree: every command and its result, decisions, what you refused and what you deferred. It is gitignored; worktree cleanup moves it to main.
- Your final message is a return card of 15 lines or fewer. Pass the path, never the report's contents:
  - Outcome: one line, then each acceptance item with met or not met.
  - Commits: the shas.
  - Checks: passed or failed, with failures named.
  - Flags: what needs a decision, and new board items.
  - Report: the path.
- Keep mid-run messages to the same shape.
- If the hand-back of your card is refused, send it with SendMessage to `main`. A lane that ends without a delivered card loses its work.
- A new board item goes in the report as title, what, why and done. The orchestrator files it.
- The orchestrator lands items and regenerates indexes. Put `Closes:` in your commit and report the ids. `pnpm doc edit` is yours when a brief asks for it.
- Name coupled risks, such as a moved file or a removed last importer.
- Put authored text such as specs, copy or ledger rows in a `docs/` file, and cite the path. Report text is not kept.
- Report a new lesson as text. The orchestrator decides its home.
