# gf19 — 5323: a commit that stages a generated file's sources regenerates it or is refused

Outcome: one table (`tooling/src/generated-files/table.ts`) + one pre-commit job (`generated-files`, runs first) + one post-commit job (`restage-generated`). Every generated file with a generator is a row; each was planted stale and fixed or refused.

Commits (wt/agent-a6688897c28195ade, base main at 413803e90f; main has since moved 2 commits):
- 0a1b547099 build(hooks): regenerate or refuse generated files whose sources a commit stages
- 04b539e5e8 build(hooks): spell generated-file outputs as git reads them
- 910837288c build(hooks): hand the generated-files job its path list and route the CLI through its door
- 95b226f080 build(hooks): read the index in the generated-files job so a deleted source still runs its row (Closes: 5323)

## Survey

- codegraph: index built (`scripts/worktree-codegraph-index.sh`); `codegraph_callers isGeneratedFile` -> hand-rolling.ts, literal-hits.ts, coverage-merge.ts, generated-file.repo.int.test.ts. No production symbol was changed; new modules only, plus the generated-file test and lefthook.yml.
- ast-grep `isGeneratedFile($$$)`: ts 7 matches in 4 files, tsx 0 matches; rg files-with-matches 5 (the declaration file included).
- Generator import closures: dependency-cruiser per generator entry (now the committed test `tests/tooling/generated-files/table.repo.int.test.ts`).
- Generated-file inventory: `git ls-files` + GENERATED header grep (7 marked files), `.gen.` infix (2), every `package.json` script with build/check pairs, `--check` modes under scripts/tooling.

## A1 inventory

| Row | Outputs | Generator command | Freshness check | Sources (globs) |
| - | - | - | - | - |
| design tokens | packages/ui/src/styles/theme.css, packages/ui/src/tokens/index.ts, packages/ui/src/tokens/themes.gen.ts | `pnpm --filter @orb/ui tokens:build` | tests/ui/styles/generated-theme-drift.repo.int.test.ts | packages/ui/{tokens.build,tokens.near-duplicate,tokens.pigments,tokens.tones,token-contract}.ts, packages/ui/src/tokens/**, packages/ui/src/content/**, packages/kit/src/{path-containment,strings,theme-derivation}/**, pnpm-lock.yaml |
| appearance channel sheet | packages/client/src/styles/appearance-channel.gen.css | `pnpm --filter @orb/client appearance:build` | tests/client/styles/appearance-channel-drift.repo.int.test.ts | packages/client/appearance-channel.build.ts, packages/contracts/src/{identity,settings,theme,versioned-config}/**, packages/kit/src/**, packages/ui/src/tokens/**, lockfile |
| owner CSS surface | packages/client/owner-css-surface.ts | `pnpm --filter @orb/client surface:build` | tests/client/owner-css-surface.repo.int.test.ts | packages/client/{owner-css-surface.build,appearance-channel.build}.ts, packages/client/src/**, packages/ui/src/**, packages/contracts/src/{identity,settings,theme,versioned-config}/**, packages/kit/src/**, lockfile |
| plugin author support | packages/plugin-toolchain/src/support.generated.ts, packages/plugin-sdk/skills/README.md | `pnpm plugin:author-support` | `pnpm check:plugin-author-support` | scripts/generate-plugin-author-support.ts, packages/contracts/src/**, packages/kit/src/**, packages/plugin-toolchain/src/**, packages/plugin-sdk/**, tooling/src/plugin-author-skills/**, lockfile |
| buddy pet pack | packages/contracts/src/buddy/cozy-pixel-animals.generated.json | `pnpm buddy:pet-pack` | `pnpm check:buddy-pet-pack` | scripts/{buddy-pet-pack,generate-buddy-pet-pack}.ts, packages/client/public/pets/cozy-pixel-animals/**, lockfile |
| showcase release entries | packages/showcase-plugins/release-entries.json | `pnpm --filter @orb/showcase-plugins build` | `pnpm --filter @orb/showcase-plugins check:artifacts` | packages/showcase-plugins/**, packages/plugin-toolchain/src/**, packages/plugin-sdk/**, tooling/src/plugin-author-showcase/**, lockfile; validation-only: contracts, kit |
| biome config | biome.json | `pnpm biome:write` | `pnpm biome:check` | tooling/src/biome-config/**, lockfile |
| doc indexes | docs/{adr,law,plans,work}/README.md (listed one by one), docs/plans/*/tasks.md | `pnpm doc index` | tests/tooling/doc/ops/check.int.test.ts | docs/{adr,law,work}/*.md, docs/plans/**/*.md, tooling/src/doc/**, tooling/src/floor/prose/**, packages/kit/src/{path-containment,strings}/**, lockfile |
| unicode handle-key tables | packages/kit/src/handle-key/unicode-data.ts | `node scripts/generate-unicode-handle-key.ts` (network) | none offline (generator says so) | scripts/generate-unicode-handle-key.ts |

Out of the class, with reason: corpus (`pnpm corpus:publish` writes a new untracked directory, then a hand copy + Biome format; no tracked output the commit could leave stale from staged sources), drizzle migration snapshots (generated on main only; orb-guard refuses generation in lanes), showcase `dist/` zips (gitignored; the tracked receipt is the row), and `packages/default-content/embeddings.json` (written by `scripts/generate-seed-vectors.ts`; rows keyed by content hash, so a stale copy is a cache miss, `packages/default-content/src/embeddings.ts`). The list now also sits in the `table.ts` header.

Plumbing excluded from every row (`GENERATOR_PLUMBING`): tooling/src/floor/{artifacts,cli,git,host,process}/**, packages/kit/src/{env-file,error-message}/**. Showcase `validationOnly`: contracts and kit reach `packPluginDirectory` only through manifest/registration validation; zip entries are the transpiled sources, raw manifest bytes and assets (packages/plugin-toolchain/src/index.ts:668-693).

## A2 mechanism per row

- Every row but unicode: `regenerate`. Rows run in table order; a regenerated output counts as staged for later rows (tokens -> appearance -> owner-css; plugin support -> showcase). Outputs changed by the run are `git add --all`ed into the hook's index (GIT_INDEX_FILE passed through the git door's `extra`).
- Refusals, each with the next step: generator exits non-zero (tail of its output + the command); a matched source has unstaged or untracked changes the commit does not carry ("stage them with `git add`, or commit them apart"); outputs of earlier rows are exempt.
- unicode: `co-staged` — staged generator without its staged output refuses with the network command.
- Doc indexes: `reportsDrift` — rewritten index lines whose links name no staged doc print as a warning (coordinator ruling), never silently.
- Post-commit `restage-generated`: `git diff --cached --quiet || node ... post-commit`; resets an output whose index entry differs from HEAD while its working copy equals HEAD (the pathspec-commit temporary index case, same rule as restage-docs).
- format-docs / restage-docs: no fight. generated-files has priority 1 and runs first; format-docs then sees the regenerated index, which the doc tool already formats (formatMarkdown), so its write is a no-op. restage-docs and restage-generated may both reset a docs README after a pathspec commit; the second finds index == HEAD and does nothing. Not folded: format-docs owns authored-doc formatting, not generation. (Reasoned from the job definitions; no real doc-index commit was run through format-docs.)

## A3

`tooling/src/generated-files/table.ts` is the one home. No floor registry existed: `tooling/src/floor/paths/generated-file.ts` is the marker rule, and the hand list in `generated-file.repo.int.test.ts` is now derived from the table (the duplicate list is gone). New controls, both added to pre-push repo-integrity:
- generated-file.repo.int.test.ts: every tracked file the marker reads as generated is a table output.
- table.repo.int.test.ts: each generator's import closure lies inside its row's sources + outputs + plumbing + validationOnly; every output glob names tracked files and git's pathspec reading equals path.matchesGlob's; every freshness entry resolves.

## A4 planted stale cases (hook CLI, clean tree, each restored after)

| Plant (staged without outputs) | Result |
| - | - |
| tokens.json card L 0.205 -> 0.207 | regenerated + staged theme.css, tokens/index.ts (appearance, owner-css ran, no change) |
| contracts appearance CHAT_WIDTH_PCT_DEFAULT 60 -> 61 | regenerated + staged appearance-channel.gen.css |
| new data-slot in a client .tsx | regenerated + staged owner-css-surface.ts |
| plugin-sdk/skills/chat.md description | regenerated + staged plugin-sdk/skills/README.md |
| animals.json category order | regenerated + staged cozy-pixel-animals.generated.json (an animal rename refused: generator's own sheet-path check) |
| scene-chips/main.ts new statement | regenerated + staged release-entries.json |
| biome policy lineWidth 160 -> 161 | regenerated + staged biome.json |
| docs/work/0461 title | regenerated + staged docs/work/README.md, no drift on this branch |
| unicode generator edit | refused, exit 1, with `node scripts/generate-unicode-handle-key.ts` and the output to stage |
| unstaged edit in another client .tsx | refused, names the file and `git add` |
| slot dropped without a rename row | refused with surface:build's own error |

Real commits through lefthook on a throwaway branch (deleted after): two rows in one commit (owner-css-surface.ts + biome.json joined the commit, status clean); pathspec commit (post-commit reset the stale real-index entry, status clean); partial staging in one file (lefthook hid the unstaged hunk: surface holds the staged slot, unstaged hunk kept); deleted source (job ran and refused: the deleted file's slot left without a rename row); showcase-only commit (release-entries.json joined the commit).

Defects found and fixed by these runs: brace glob in outputs matched nothing in git pathspecs (04b539e5e8); lefthook drops deleted paths from `{files}`, which skipped the job on a deletion (95b226f080).

## A5 timing

Box load average 33-77 throughout; numbers are noisy.
- Fast path (no source staged), 15 runs: cli pre-commit min 357 ms / median 1431 ms vs bare `node -e 0` min 112 / median 894 (load 65). Earlier quieter runs: 118-180 ms vs 60-90 ms. Module costs, min of 15: bare 65, table+match 138, index.ts 198, run-tool 482 ms; the fast path skips run-tool.
- In real commits the job reported 0.30-0.74 s (load 40-70) beside Biome's 4-16 s.
- Post-commit on a commit without pathspecs: 0.01-0.02 s (shell `git diff --cached --quiet` short-circuit; node never starts).
- Showcase-only commit: generated-files 54 s under load 65 (CLI-only run 28.6 s at load ~70; the generator alone 15.8 s on the earlier quieter box). Plugin support ~3.7 s, owner-css ~2.3 s, tokens ~2.4 s, doc index ~6.3 s generator time on the quieter box, plus ~0.3-0.5 s pnpm start each.
- Verdict: not zero. The added cost is one node start + the index.ts import graph + one git read, about 0.1-0.25 s at the minimum. Cutting the ~60 ms index.ts share needs a lazy import of the git door and proc inside index.ts.

## Checks

- `pnpm test:tools tests/tooling/generated-files tests/tooling/floor/paths/generated-file.repo.int.test.ts`: 21 passed.
- Hand mutations (test:mutation refuses tooling): 8 in index.ts against staged-sync (restage, unsaved guard, chain, drift, co-staged, post-commit filter, failure, output triggers), restaged exemption, rowsApply x2, deletion listing, post decision; 4 in table.ts against the table tests (kit sources, validationOnly, unicode output, freshness path), brace output glob. Every one red for its case.
- `pnpm typecheck tooling/tsconfig.json tsconfig.node.json`: pass.
- `pnpm lint:eslint:changed`: 8 files, exit 0.
- `pnpm depcruise`: clean after 910837288c (first version had 3 violations: tooling-subprocess-import-owner, tooling-cli-via-index x2; fixed).
- `pnpm knip` / `pnpm knip:prod`: red, inherited only: `malformedToolCalls`, `RPG_TOOL_ROUND_TOOL_NAMES` in packages/contracts/src/rpg (untouched), plus @internal tag hints in server trpc context.
- Biome scoped: clean.

## Flags

- Cost of wide sources: plugin support runs on every packages/contracts/src or packages/kit/src commit (~4 s); owner-css on every client/ui src commit (~2.5 s); doc index on every docs/{adr,law,work} commit (~6.5 s, a no-op regeneration for board-tool commits). Narrowing needs per-constant source globs; the closure test would then need a validation-only list per row.
- pre-merge-commit does not run the job. A merge of two sides that each kept a file fresh can still leave it stale; adding it would regenerate every row main's diff touches on each merge. Owner's call.
- A new generated file without the GENERATED header (JSON, Markdown) is not caught by the marker test; only code files can carry the header.
- Board: nothing new filed.

## Leg 2

Outcome: merges are covered, hot-path rows are narrowed, the doc-index row skips its render when a cheap proof holds, and a dry run of every generator closes the generated JSON/Markdown header gap.

Commits:
- 20c35bff61 build(hooks): run generated files on merges, narrow row sources, prove doc indexes cheaply
- c9d3120a0b build(hooks): stop a merge the generated-files job restaged a file for

### Merges (ruling 2)

- Git writes a merge commit's tree before pre-merge-commit runs. The first probe proved it: the hook regenerated and staged `owner-css-surface.ts`, the merge commit left it out, and it stayed staged. So pre-merge-commit cannot fix a merge; it can only stop one.
- The job now stops a merge it restaged a file for (`hookRefusals` in `tooling/src/generated-files/index.ts`). The files stay staged, and the message says to run `git commit`, whose pre-commit pass commits them.
- `--no-commit` (and conflicted) merges finish with `git commit`, which runs pre-commit: confirmed.
- Real-tree probe, with a side branch cut from 413803e90f (pre-hook config) that adds a slot without the surface:
  - `git merge --no-ff`: exit 1, "Not committing merge"; the surface is staged; `git commit` gives 2 parents and the surface holds the slot.
  - `git merge --no-commit` then `git commit`: the pre-commit job regenerated the surface; 2 parents; the surface holds the slot.
- `tests/tooling/generated-files/staged-sync.int.test.ts` runs real fixture merges: the stop case, and a control whose hook restages without stopping, so the merge commits the stale output. Mutations (never stop; stop on pre-commit too) are both red.

### Narrowed sources (ruling 1)

- Rows split `imports` (module globs, one per directory) from `reads` (data files and the lockfile). For each row, `table.repo.int.test.ts` requires the generator's dependency-cruiser closure to lie within imports, outputs and plumbing, and every import glob to match a closure file. A control row with `imports: []` fails.
- Doc indexes: `provenCurrent: docIndexesCurrent` (`tooling/src/generated-files/currency.ts`).
  - A body-only edit skips the render when each staged doc's `indexFacts` (summary and item row, exported from the doc tool) matches HEAD's.
  - Otherwise the render runs only to compare the indexes on disk, and the command is skipped when they already match. This is the board-write case, proven with `setStatus` in `currency.int.test.ts`.
  - `currency.ts` mutations: 4 of 4 red.

Per-path job cost on real commits, load 35-40 (leg 1: any docs/work commit 6.5 s, any contracts or kit commit ran the plugin rows):

| Staged path | Job |
| - | - |
| docs/work body edit | 1.05-1.29 s, no regen |
| docs/work title edit without its index | 7.5-15.4 s, regenerates `docs/work/README.md` |
| contracts/buddy (no row reads it now) | 0.27 s |
| client CSS no row reads | 0.26 s |
| client tsx (owner CSS row) | 1.8-4.0 s |
| contracts/chat (plugin author support row) | 3.0-4.1 s |
| no row (docs/Mission.md) | 0.37 s |

A board-write commit was not timed through a commit: the guard denies `pnpm doc` writes in a lane. `currency.int.test.ts` proves that path skips the command.

### Undeclared outputs (ruling 3)

- `tests/tooling/generated-files/dry-run.repo.int.test.ts` copies the tree, makes every output of a row stale, runs the generator through node (not pnpm, per the tooling rule on symlinked node_modules), and walks for written files.
- It fails when a row's output is not rewritten, or when a file outside its declared outputs is written (ignored paths excluded).
- Removing the skill README from its row's outputs turns it red.
- `table.repo.int.test.ts` requires output globs to match tracked files. `generated-file.repo.int.test.ts` requires every marker-headed tracked file to be a row's output.
- All three suites joined repo-integrity in lefthook.yml.

### Leg 2 checks

- `pnpm test:tools tests/tooling/generated-files`: 33 passed. The dry run takes about 30 s of test time.
- `tests/tooling/doc`: one red, `law-directory-lists` "omitted word-lists". It is inherited: this branch's `docs/law/Constitution.md` predates main's fix (the only diff against main there).
- `pnpm typecheck tooling/tsconfig.json tsconfig.node.json`, `pnpm lint:eslint` on the changed paths, Biome and `pnpm depcruise`: clean.
- A probe script's cleanup ran `git reset --hard` on a dirty tree and wiped uncommitted edits once. They were reapplied from the session, and both probes now refuse a dirty tree.

## Leg 3 (review findings, reports/code-reviewer/2026-12-12-gf19-5323-review.md)

- Merged main first (5b47b87d45). The merge ran through the new pre-merge-commit job, which took 10.8 s, restaged nothing and did not stop the merge.
- F1 (P2): `currency.int.test.ts` adds a case where a staged work item's `priority: P2 -> P1` refuses the proof, with a body-line control that holds. M7 (`indexFacts` returns `{ summary }` only, `tooling/src/doc/lib/generated.ts:62`) turns it red: "expected true to be false".
- F2: during a merge (`MERGE_HEAD` present), the unsaved-source refusal now says "Run `git merge --abort`, commit those changes or move them out of the tree, then merge again." Outside a merge, the commit's steps are unchanged. `staged-sync.int.test.ts` covers this with a real `--no-commit` merge and an aborted-merge control. Forcing `merging: false` turns it red.
- F3: `embeddings.json` was added to the out-of-class list in the `table.ts` header and in this report.
- F5: M6 (drop the modified-only status check, `currency.ts:23`) is red on the new staged-deleted-doc case. M8 (drop the outputs exemption, `index.ts` unsaved guard) is red on the new case where a row's reads cover its own output.
- F4, a known limit, left as is: the first doc-index proof (a body edit with unchanged facts) trusts HEAD's indexes. An index committed stale by a `--no-verify`/`LEFTHOOK=0` commit, or from pre-hook history, stays stale through body-only doc commits, and its drift warning does not fire. The next doc commit that changes index facts renders it and fixes it.
- Rerun after merging main: `table.repo.int.test.ts` (main changed `packages/kit/src/strings`).
