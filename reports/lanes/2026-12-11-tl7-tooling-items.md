# tl7 — tooling items 5280 and 5277

Commit: `e20077437c` chore(tooling): key the compiler cache on compile mode and close the rule-scope and lint-rule gaps (Closes: 5280, Closes: 5277). Parent `11542adde4` (main).

## Survey

| Item | codegraph | ast-grep / scan |
| - | - | - |
| A1 5280 | `codegraph_explore` withCompilerTransformCache compilerToolchainDigest pruneCompilerCache REACT_COMPILER_OPTIONS; `codegraph_callers withCompilerTransformCache` (1: vite.config.ts:702); `codegraph_impact pruneCompilerCache` (3 symbols, one file) | Read installed sources in full where it mattered: `@rolldown/plugin-babel@0.2.4` dist/index.mjs (400 lines), `@vitejs/plugin-react@6.1.2` reactCompilerPreset, `babel-plugin-react-compiler@1.0.0` Program visitor + env-config parse; `rg process.env` over the compiler bundle (22 reads, all bundled libs or docs except the isDev predicate) |
| A2 scope suites | `codegraph_callers scopePath` (12 call sites across 8 suites after the change) | ast-grep `resolvedConfig($E, join($ROOT, $P))` -l ts / -l tsx over tests/tooling: 50 files hold such a call (tsx 0); the five named suites all now route through scopePath/trackedFile |
| A2 closed-union | `codegraph_impact closedUnionDispatchRule` (index.ts, eslint.config.ts and config consumers) | the widened rule itself over packages/inference/src + packages/contracts/src/inference (343 tracked files): 3 new findings, all fixed |
| A2 scrub / reply-read | `codegraph_impact handBuiltScrubRule` | ast-grep `const { body = $D } = $R` -l ts and -l tsx over the same 343 files: 0 and 0 (no live site) |
| A2 fixed sites | `codegraph_callers dropAt` (4, all reply.ts), `codegraph_callers wordTrait` (1, effortWordSpelling) | n/a |

## A1 — 5280 compiler cache key

**Toggle found (installed source, not guessed).** `babel-plugin-react-compiler@1.0.0/dist/index.js:108432-108440`: at each Program, `isDev = globalThis.__DEV__ === true || process.env.NODE_ENV === "development"`; when `environment.enableResetCacheOnSourceFileChanges !== false && isDev` the option is forced true and the compiler emits the Fast Refresh guard (`if ($[0] !== "<sha256>")`, one extra slot). Unset, `parsePluginOptions` defaults it to false (:108636). plugin-react's command / isProduction / refresh never reach the compiler: `reactCompilerPreset` passes options straight through (plugin-react dist/index.js:45-52). plugin-babel loads with `babelrc:false, configFile:false`, so no file config is an input. The CT gallery build runs `vite build` with `NODE_ENV=development` (`playwright-ct.config.ts:33`), so it compiled guarded while a shipped build wrote unguarded entries under the identical key.

**Fix (option b, sent to main before building).** `packages/client/vite.config.ts`: `reactCompilerOptions(command)` sets `environment.enableResetCacheOnSourceFileChanges = command === "serve"`; `reactCompilerTransform(command)` builds the babel pass with that object and hands the same object to the cache digest. The ambient read is gone, the mode is a compiler option inside the key, and every `build` (shipped and CT) compiles one mode. The old keyspace is abandoned by the digest change, no hand clearing. `REACT_COMPILER_OPTIONS` removed (no other reader: rg over packages/tests/tooling/docs).

**Check.** `tests/tooling/vite-compiler-cache-mode.int.test.ts`: one child process per mode (dev = serve/development, prod = build/production, ct = build/component-test under NODE_ENV=development) loads the real config, takes its composed `@rolldown/plugin-babel` instance and compiles a planted hook at fresh temp paths through the real cache directory.
- Case 1: cold per-mode compiles are the reference; positive control asserts dev carries the guard, prod does not and dev's memo is one larger; then one shared module compiled dev, prod, ct, dev must equal each mode's cold output; finally ct equals prod.
- Case 2: the four real member-title hooks compile to one memo size in every mode.
- No production export added for the test; it reads the config's default export.

**Reds.**
- Case 1 on the unmodified config: red at line 116 `expect(warm).toEqual(cold)` — warm prod received dev's guarded entry (`_c(4)` + `if ($[0] !== "c5503…")` vs `_c(3)`). Log: scratch tl7-a1-red2.log. (An earlier ordering went red at `cold.ct` vs `cold.prod`, guard present in the CT build.)
- Case 2 green on the old config (fresh compiles share one mode), so a production plant: `use-roster-collection.ts` `useRosterMemberTitle` given a second memo scope → red `dev: 6, 6, 6, 8`. Plant reverted.
- Green after the fix: 2 passed, ~5 s.

**CT floor.** `CT_PORT=6417 pnpm test:ct tests/client/features/word-lists/surfaces/word-list-member.ct.tsx`
- run 1 (new keyspace, i.e. cold for every module): 13 passed (1.3 m); cache 37 → 3326 entries.
- run 2 (warm, entry count unchanged at 3326): 13 passed (25.5 s) but exit 1 from the working-tree guard — I edited a test file mid-run. Re-run post-commit on a clean tree: 13 passed (30.9 s), exit 0.

**Latent design risk — not fixed, draft item below.** `config-selection-title.ts:63` swaps four collections' `useMemberTitle` in one fiber; safety rests on equal compiled memo sizes. The clean fix (host owns one `useQuery`, the contract hands over the member-name query) needs a uniform query-options type across four differently typed tRPC list procedures — not small. `"use no memo"` is refused (`packages/ui/src/primitives/table/variants.ts:4-5`, D54). Case 2 above pins equal sizes until then.

Side effect to know: the test writes a handful of entries for temp paths into `packages/client/node_modules/.cache/react-compiler` per run; the startup prune bounds them.

## A2 — 5277

### Scope suites

| Suite | Change | Alone (vitest Duration) | repo-integrity |
| - | - | - | - |
| eslint-policy-configuration | all real paths via `scopePath` (incl. ROLE_DATA rows); `button.tsx` (missing) → `primitives/probe.tsx`; `example.*` → `probe.*`; `surfaces/other.tsx` → `surfaces/probe.tsx` | 25.9 s | **no** — not fast |
| eslint-raw-intrinsic-paint | `features/a/control.tsx` → `features/probe/control.tsx`; `app-shell/components/frame.tsx` (missing, a vacuous row) → `app-shell/components/probe.tsx`; ui probe | 3.4 s | joined |
| eslint-viewer-visibility-parameter | brand home via `trackedFile`, list-journal via `scopePath` | 6.6 s | joined |
| native-token-scales | four fictional paths → `native-token-probe.*`; globals.css entry points and token artifacts via `trackedFile` | 5.7 s | joined |
| eslint-feature-classname | probes renamed (`features/probe/control.tsx`, `components/probe.tsx`, ui probe), reads via `scopePath` | 7.9 s | already in |

Loud-failure proof (production move, not a test edit): `git mv` of `packages/server/src/domain/rpg/verbs/read/list-journal.ts` → viewer-visibility suite red with "the scope assertion names … which no tracked file is"; moved back, status clean. Two real paths the suites named no longer existed (`frame.tsx`, `primitives/button.tsx`) — both rows were vacuous before.

### Rule gaps (each red first)

- `orb/closed-union-dispatch` (`tooling/src/eslint/closed-union-dispatch.ts`): exits are return/throw/continue/break; every exit over one subject in a list joins the run whatever sits between; a closing if/else over the same subject continues the run and its final `else` is the sink (a closing chain of 2+ tests stays the chain visitor's). Red before: 5 refuse cases (broken by a statement, broken by an exit over another subject, early return + if/else, continue run, break run). Controls that pass: broken run ending in assertNever, early return + if/else ending in `satisfies never`, early return + if/else over another subject, continue run ending in assertNever. 37 passed after.
- `orb/no-hand-built-scrub` (`inference-http.ts`): a held value carries scrubbed text through a template, `+`/logical, a conditional, or another constant. Red before: 5 cases. Control: fixed text picked by a ternary passes.
- `orb/no-unbounded-reply-read`: a destructured `body` with a default (`{ body = null }`, `{ body: stream = null }`). Red before: 2 cases. 68 passed after.

Live sites the wider closed-union rule found, fixed:
- `packages/inference/src/backends/openai-compat/phrase-ban.ts` runBanned: verdict dispatch is a switch with `assertNever` default (loop labelled `attempts` for the `ends` break; an `if` for the third member trips `no-unnecessary-condition`, the rule header's trap).
- `packages/inference/src/plan/reply.ts` dropAt: switch over the segment kind with `assertNever`; the name arm moved to `dropNamed`.
- `packages/inference/src/plan/reasoning.ts` wordTrait: `WORD_TURNS_OFF`, a total `Record<ReasoningWord, boolean>`, so a new word is decided at the table.
- `pnpm lint:eslint packages/inference/src packages/contracts/src/inference`: exit 0 after.

### Turn-teaching

`turn-teaching.suite.int.test.ts` cheap-mode and honored-route cases assert `WARNING_CODE.prefillSuppressedByTools` absent again (beside the tail code). Red proof: planted in `packages/server/src/domain/chat/engine/pipeline.ts` prefillVerdictOf so an honored authored tail raises the Continue code → red at :503 and :557 (exactly the two new lines); reverted.

## Commands and results

- `pnpm test:tools` vite-compiler-cache-mode, vite-async-hooks, vite-gallery-config, vite-fs-deny, eslint-closed-union-dispatch, eslint-inference-http (post-commit): 127 passed.
- `pnpm test:tools` five scope suites, each alone post-commit: all exit 0 (times above).
- `pnpm test` turn-teaching.suite, native-phrase-ban, reasoning, tool-call-reshaped-nulls (post-commit): 74 passed. Earlier: reasoning, tool-call-reshaped-nulls, native-phrase-ban, word-status, reply-reshape, openrouter-reasoning-wire, gemini-25-budget, mandatory-clamp: 80 passed.
- `pnpm typecheck tooling/tsconfig.json tsconfig.node.json packages/inference/tsconfig.json`: exit 0 (tsconfig.node covers vite.config.ts and tests).
- `pnpm lint:eslint packages/inference/src packages/contracts/src/inference`: exit 0.
- `pnpm lint:eslint:changed`: 16 files, exit 0.
- Biome scoped on every changed file: clean.
- No whole-tree depcruise (per brief). No yellow slow-test lines in the read logs.

## Decisions and refusals

- Compile mode decided by the vite command, not mirrored into the key (mirroring the compiler's predicate would drift on a compiler bump).
- policy-configuration stays out of repo-integrity: 26 s alone, an order of magnitude above the others.
- Process slips: two file writes went through heredocs (a python edit script, a timing script) instead of Write; the warm CT run was disturbed by my own mid-run edit and re-run clean.

## Owed checks (orchestrator)

- Whole-tree `pnpm depcruise` and `pnpm lint:eslint:parts` before merge.
- Whole `pnpm test:ct` is CI's; the CT gallery now compiles without the HMR guard, which changes every compiled CT module's memo layout (intended; one mode per build).

## Draft board items

1. **The Settings title host reads every collection's member name through one hook.** What: `useConfigSelectionTitle` (`packages/client/src/features/config/lib/config-selection-title.ts`) swaps four collections' `useMemberTitle` hooks in one fiber; make the contract hand over the member-name query and let the host call one `useQuery`. Why: the swap is safe only while the four hooks compile to one memo size; any hook that gains a memo scope crashes the shell with "Expected a constant size argument for each invocation of useMemoCache" (pinned today by `vite-compiler-cache-mode.int.test.ts`, not closed by structure). Done: the host calls one hook for every kind, the per-collection title hooks are gone or reduced to data, and a CT switching member kinds in one mount stays error-free.
2. **The remaining rule-scope suites route their real paths through scopePath.** What: 50 files under `tests/tooling/` call `resolvedConfig(…, join(ROOT, path))`; beyond the five done here, audit each for real paths not checked by `scopePath`/`trackedFile` and probes off the probe convention. Why: this lane found two vacuous rows (`app-shell/components/frame.tsx`, `ui/src/primitives/button.tsx`) in five suites. Done: every real scope path in those suites goes through the tracked-file check and the fast ones run in repo-integrity.
3. **eslint-policy-configuration runs fast enough for repo-integrity.** What: 26 s alone, dominated by its `slow` ambient-declaration case and per-path config resolution. Why: it guards role-data, Principal and control-character scopes, yet runs only by hand. Done: under ~10 s and listed in repo-integrity.
