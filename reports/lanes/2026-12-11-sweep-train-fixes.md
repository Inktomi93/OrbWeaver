# Sweep train fixes (combined-tree reds + review F4–F13)

Worktree `.claude/worktrees/sweep-train` (branch `wt/sweep-train`, tip `c2ffa9f6da` at start). Nothing committed by the lane: orb-guard refuses `git commit` from a subagent shell (its cwd resets to main), and the orchestrator agreed to commit from pathspecs below. Message files: `/tmp/claude-1000/s/543703579903/scratchpad/sweepfix-msg{1..8}.txt`.

## Survey

- #1: read `embedding-generation/index.ts` and `legacy-features.ts` whole; `rg NARROWING_BUILD_FEATURES` (only reader `index.ts:167`); `rg -l verbosityField` (5 files; the frozen table was the only frozen one).
- #2: scratch test over `curatedRows` (1417 ids) classified the moved set; partition check in Python.
- #3: `git show 5773393d81` local-light hunks; `rg workerLostError` (ProviderError, passes `atBoundary` unwrapped).
- #4: `codegraph_explore` fetchJson/classifyFailedAnswer/credentialHealthOfList; `codegraph_callers providerErrorFromHttp` (5); ast-grep `new Error($$$)` over `packages/inference/src/backends` (13 ts / 0 tsx; 9 scrub-built sites listed); `rg credentialHealthOfList` (openai-compat, anthropic, google only).
- F11: ast-grep `{ $$$A, secrets, $$$B, signal: $S, $$$C }` over `packages/inference/src` after the edit: 0 ts / 0 tsx.
- F9: `rg drainStream`: no barrel importer.

## Root causes, lanes, fixes

| # | Root cause | Lane (proven on its tip alone) | Fix | Evidence |
| - | - | - | - | - |
| 1 | `legacy-features.ts` frozen `NARROWING_BUILD_FEATURES` gained `verbosityField: false` ×11 (`2e849e01d0`); `legacyFeatureSets` hashes the table whole, so the old build's fingerprint stopped reproducing | 5243 (`a3bbe2d86f`: narrowed-identity 2 failed) | delete the 11 lines; file now equals pre-train | narrowed-identity 6/6; the test plants the fingerprint the old build wrote |
| 2 | 5241's `marksUnderCacheMinimum: true` on the CLAUDE_FAMILY Messages row (`curated/anthropic.ts:206`) under 5243's content digest | integration of 5241 × 5243 (5243 tip alone green) | regenerated 178 digests | stripping that field from that row restores all 1417; moved set == ids that row matches; partition unchanged |
| 3 | 5240 `atBoundary` (`local-light/tasks.ts`) types library faults as server/non-retryable with the cause; tests pinned bare message | 5240 (`f9152ad98f`: 3 failed) | tests assert kind + `cause.message` | red with `atBoundary` rethrowing raw cause |
| 4 | 5240 `safeCause` (`fetch-json.ts`) rebuilt keyed causes as plain `Error`; `brokenBeforeTheWire` lost the TypeError | 5240 (2 failed) | `scrubbedError`/`scrubbedCause` in `http/sanitize.ts`, used by fetchJson, providerErrorFromHttp and all agent-sdk cause/record sites (lease `safeCause`) | new fetch-json-failure case + probe-health red with plain rebuild |
| F4 | raw insert omitted `created_at` after 0063 | integration (0063) | state it + distinct-original control | insert line red with CHECK(1) |
| F6 | `images.ts` bare `response.text()` | 5240 | `readSuccessBody` | new task-paths case red (kind unknown) with `.text()` |
| F7 | fold let a declaration override the wire's channel | 5243 + `6d0cf5bad7` | `verbosityField: base && stated` | preset-carriage declared cases red without |
| F8 | Google compat route defaulted to the field | 5243 | compat row `verbosityField: false` | generation-config route-choice case + preset google/chat-completions red without |
| F9 | merge revived `drainStream` barrel export | integration | removed | knip:prod red before |
| F10 | no 0063 replay test | integration | new replay test | each of 3 backfill arms broken → own assertion red |
| F11 | Google warm hand-built dial | 5243 | `modelsDialOf` | byte-identical dial: no behavioural red possible |
| F12 | copied 600_000 | 5240 | read `imageRequestTimeoutMs({})`, assert ≠ embed default | — |
| F13 | stale `requestTimeoutMs` doc | 5240 | doc names task requests | copy only |

## Checks

- `pnpm test tests/inference tests/server/domain/embeddings tests/server/domain/connection tests/server/domain/search tests/db tests/contracts/inference tests/server/primitives/embedding-generation tests/server/entry/boot/persistence/post-compose.int.test.ts`: 462 files passed, 13 skipped; 3929 tests passed.
- After the last sanitize.ts edit: `pnpm test tests/inference/backends/http tests/inference/backends/agent-sdk tests/server/domain/connection/verbs/probe-health.int.test.ts`: 32 files, 358 tests passed.
- `pnpm typecheck packages/contracts/tsconfig.json packages/inference/tsconfig.json tsconfig.node.json packages/client/tsconfig.json`: clean (inference re-run after the last edit).
- `pnpm lint:eslint <24 touched files>`: clean after replacing `Object.assign` (orb/principal-literal) with `Object.defineProperty`.
- `pnpm exec biome check <touched> --diagnostic-level=error`: 24 files clean.
- `pnpm knip:prod`: before, 1 unused export (drainStream); after, exit 0.
- Owed to the orchestrator: whole-tree `pnpm depcruise`, `lint:eslint:parts` and full `pnpm test`.

## Not done / flags

- Live probe of Google compat `verbosity` not run: acceptance of the field would not show it is honoured.
- F14's `PROVIDERS` literal ids in curated-id-rows test left as is (orchestrator accepted the regeneration).
- Reviewer suspicion: identity comparison with `NO_PROVIDER_SECRETS` stays (`scrubbedCause`), by design per `sanitize.ts` header.
