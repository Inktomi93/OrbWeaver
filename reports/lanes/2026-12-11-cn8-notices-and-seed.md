# cn8: notices and the sign-up seed (5279, 5278, 5268)

Outcome: all three items met. A2's CT found a production defect (a Continue with tools on raised no notice) and A3 found the live seed calls (every shipped card's text). Both are fixed in this lane with red-first tests.

## Survey

Index: `bash scripts/worktree-codegraph-index.sh` (exit 0). ast-grep scan population: 7727 `.ts` and 2402 `.tsx` files under `packages/` and `tests/`, both languages run per pattern.

| Item | codegraph | ast-grep (ts / tsx hits) |
| - | - | - |
| 5279 | `codegraph_explore` nameInRoomDrop, EntryRanking, settingsAdjustedOf, nameInRoomNotice, createWarningSurface, ChatSettingsAdjustedWarning, resolvedWarningSchema; callers settingsAdjustedNotice (1 production: `warningNotice`), warningNotice (15), turnDropsNotice (4); impact settingsAdjustedOf (817 symbols) | `createWarningSurface($$$)` 0 / 1; `settingsAdjustedNotice($$$)` 1 / 0; `warningNotice($$$)` 42 / 45 |
| 5278 | `codegraph_explore` on the turn and continue path; source reads of `prefillVerdictOf`, `prefillFitFor`, the continue verb in `verbs/turn.ts` | `prefillFitFor($$$)` 5 / 0; `prefillVerdictOf($$$)` 1 / 0 |
| 5268 | `codegraph_explore` createSearchModelWarmup, createLocalLightUserSeed, detachEmbedReindex, seed-embedding | `createPrecomputedSeedEmbedding($$$)` 1 / 0; `createSearchModelWarmup($$$)` 1 / 0 |

## 5279: the name-in-room notice names its list

Design: the bus carries the list's id (`wordListId`), never its name or a phrase. The host's client names the list from its own Word lists library; a member's client names nothing and gets no edit advice. A list name is the host's free text, so carrying it would break the closed-union rule for bus text in `.claude/rules/contracts-and-kit.md`.

Changes:

- `packages/contracts/src/inference/warnings.ts`, `packages/contracts/src/chat/settings-adjusted.ts`, `packages/contracts/src/chat/bus.ts`: `wordListId` on the knob-drop warning and the `settings_adjusted` arm.
- `packages/inference/src/plan/words.ts`: the list source carries `{ id, name }`; the drop carries the id.
- `packages/client/src/lib/adjustment-notice.ts`: `NoticeReader` (host flag plus the host's list names). F11: the title names the list, a word list, or the preset's own phrases; only the host reads where to remove it; the self-contradicting "to keep the ban, reword the phrase" is gone. F4: the plain-send notice names the "response prefill" (`RESPONSE_PREFILL_NAME` in `packages/client/src/lib/injection-copy.ts`), says no tool ran, names no Continue, tells only the host how to fix it, and never says "your prompt" to a member. The preview line for the same code uses the same name.
- `packages/client/src/features/chat/lib/turn-warning-surface.ts`, `warning-notice.ts`, `components/chat-content.tsx`: the surface builds the reader; it reads `wordLists.list` only when the host's warning carries a list id.

Tests:

| Test | Production entry | Layer | Red |
| - | - | - | - |
| `tests/server/domain/chat/engine/banned-phrase-warning.int.test.ts` (rewritten case) | `chat.send` on the composed root | integration | dropping `wordListId` in `words.ts`: "the wordLists drop lacked wordListId" |
| `tests/client/features/chat/components/name-in-room-notice.ct.tsx` (3 cases: host list, host extras, member) | real host turn on the composed root, live bus relayed to the mounted room | CT | host-always in `turn-warning-surface.ts` plus a dropped `wordListId` in `settings-adjusted.ts`: host and member cases fail, the extras control stays green |

The member case seats the corpus's shared member in a new room through `invites.createInvite`/`redeemInvite` and serves the shell from that member's own caller.

## 5278: a CT drives a real tool-carrying turn

Built, not refused. The testkit path: `createCorpusHarness` with `providerFetch` to an own openai-compat server that takes tools and a response prefill (`prefix-flag` routes), a folded RPG lite game on the tools vehicle, a depth-0 assistant chat injection, then `chat.send` and `chat.continueTurn` on the composed root, with the live bus relayed through `routeOrbSocket` (`tests/client/features/chat/components/live-room.fixtures.ts`).

Defect found: a Continue with tools on, on a route that refuses a prefill stamp beside tools, raised no notice. `prefillVerdictOf` in `packages/server/src/domain/chat/engine/pipeline.ts` unstamps the row before compose, so compose's `prefill-stamp-with-tools` row never raised `prefill_suppressed_by_tools`. With an authored depth-0 prefill the Continue raised the plain-send notice instead. Fix: a `continue` turn raises the route's own drop; other turns keep the tail-prefill drop.

| Test | Production entry | Layer | Red |
| - | - | - | - |
| `tests/server/domain/chat/verbs/turn-teaching.suite.int.test.ts` "a folded Continue that carries tools stands its row down and raises the Continue's notice" | `chat.send` then `chat.continueTurn` on the composed root | integration | HEAD's `pipeline.ts`: "expected [] to include 'prefill_suppressed_by_tools'" |
| `tests/client/features/chat/components/tools-on-prefill-notices.ct.tsx` | the same two turns, rendered | CT | HEAD's `pipeline.ts`: the Continue toast is absent; Continue wording planted in the plain-send copy: `not toContainText` fails (read from the trace, see Flags) |

The suite's identical prefill-route binding now lives in one helper, `bindPrefillRefusedBesideTools`.

## 5268: what the sign-up seed embeds live on local-light

Method: a temporary per-call trace in `packages/inference/src/backends/local-light/scheduled-cache.ts` (method, query flag, worker, input size, timing) and seed-window marks in `scripts/measure-local-light-query.ts`, run as `taskset -c 2 pnpm measure:local-light-query --cache=<cache> --only=signup --repeats=1`. Both edits were reverted.

Finding: the sign-up seed's only live encoder calls are the shipped cards' text, all of them, in both worker modes, from the index sweep on the shared worker. There is no width probe, image embed, caption or warm-up embed. Cause: `seedFor` in `packages/server/src/domain/embeddings/verbs/store.ts` refused every packaged card-text vector on an encoder that declares `localTextEncoding`. The packaged card vectors predated the native text windows and carried no recipe stamp. With the query worker off, a query queues behind one of these 5-10 s calls. That accounts for the lead's shared-worker CPU.

Fix:

- `packages/default-content/src/contract/index.ts`, `src/embeddings.ts`: a seed carries `textEncodingVersion` (`null` for an image).
- `packages/server/src/domain/embeddings/contract/service.ts`, `verbs/store.ts`: a card-text seed is served only when its version equals the encoder's `localTextEncoding` version.
- `scripts/generate-seed-vectors.ts` stamps the version; `packages/default-content/embeddings.json` regenerated with the cached q8 encoder. Hashes and spaces are unchanged; image vectors are identical (cosine 1.0); card vectors moved to cosine 0.962-0.981 against the old recipe.

| Test | Production entry | Layer | Red |
| - | - | - | - |
| `tests/server/domain/embeddings/verbs/seed-card-text.int.test.ts` | `contentSeeder.ensureSeeded` plus the indexer on the composed root, over a scripted local-light model edge | integration | HEAD's `store.ts` with the new data, and the new `store.ts` with the old data: every shipped card's text reached the model (plan overdrawn by 9) |

The edited-card step is the positive control: changed text reaches the model once.

Measurement, `taskset -c 2 pnpm measure:local-light-query --cache=<cache> --only=signup` (box load 8.5 to 23; not quiet):

| Run | Query worker | Seed ms | Query embeds during the seed, ms | Shared worker CPU, ms | First search ok at, ms |
| - | - | - | - | - | - |
| before, 1 | off | 7014 | 134, 215, 6232 | 5350 | after the seed |
| before, 1 | on | 4346 | 266 to 674 | 980 | after the seed |
| after, 1 | off | 2494 | 165 to 283 | 750 | 2509 |
| after, 2 | off | 7288 | 435 to 1175 (load 17) | 2060 | 7309 |
| after, 1 | on | 3589 | 129 to 646 | 930 | 3590 |
| after, 2 | on | 3027 | 162 to 360 | 740 | 3031 |

With the query worker off, no query waits on a multi-second native call any more. The second off run's sub-second waits track the box load, not a long call; a quiet-box rerun is the orchestrator's call. Reports: `/tmp/claude-1000/s/543703579903/scratchpad/cn8-measure-out/` and `cn8-measure-after/` (scratch; not committed). The search-reindexing window (the first search answering only at the seed's end) remains as qprio recorded it; it was out of this item's done line.

## Checks

| Command | Result |
| - | - |
| `pnpm typecheck packages/contracts/tsconfig.json packages/inference/tsconfig.json packages/client/tsconfig.json packages/server/tsconfig.json packages/default-content/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json` | one error in the new seed test (missing `signal`), fixed; `pnpm typecheck tsconfig.node.json` then exit 0 |
| `pnpm test` on seed-card-text, encoder-route-snapshot, turn-teaching.suite, warning-notice, core-rpg, banned-phrase-warning, native-phrase-ban, warnings.contract, adjusted-knobs.contract, compose.int | 10 files, 108 tests passed |
| `pnpm test:ct` (CT_PORT 47391), one at a time: name-in-room-notice 3, tools-on-prefill-notices 1, turn-drops-notice 17, staged-turn-notices 2, regex-not-applied-notice 9, image-drop-notices 2, turn-terminal-cursor 2, preset-readout-turn-warnings 5 | all passed |
| `pnpm exec biome check <23 changed files> --diagnostic-level=error` | exit 0 |
| `pnpm lint:eslint:changed` | exit 0, 23 files |
| `pnpm test:mutation` on the id lines | refused across two worlds (exit 3); single-file runs made 0 mutants ("not a verdict"); hand plants used instead |

Not run: whole-tree `pnpm depcruise` (the brief excluded it; no import edges changed), whole-tree typecheck and CI. Owed by the orchestrator at the barrier.

## Flags and draft items

Decisions made in-lane:

- The Continue fix and the seed fix touch files outside the brief's list (`pipeline.ts`, embeddings `store.ts` and contract, default-content, the generator, `embeddings.json`). Both were sent to the orchestrator before the build.
- A member's bus event still carries the opaque `wordListId`. It names nothing a member can resolve, so stripping it per member adds a delivery split for no privacy gain.
- The version-mismatch arm of `seedFor` has no failing control: every packaged row is version 1 and `localTextEncoding.version` is the literal 1. A version 2 must regenerate `embeddings.json`, and the arm then refuses old rows.
- Coupled risk: `embeddings.json` changed for every card-text row. A user already indexed keeps their rows (same hash, `noop`); only a fresh store reads the new seed.

Draft board items:

1. Title: A failed CT that also leaves a finite reply plan unspent reports only the disposal error.
   - What: Playwright prints `SuppressedError: An error was suppressed during disposal` and points at the last line; the failing assertion is visible only in the trace. Seen in `tests/client/features/chat/components/tools-on-prefill-notices.ct.tsx` and `name-in-room-notice.ct.tsx` reds.
   - Why: every red proof in a CT with an `openAiServer` plan costs a trace dig.
   - Done: the CT report names the primary assertion when disposal also fails.
2. Title: The tools-on prefill notice offers a door to the response prefill.
   - What: UX F4 suggested a door; the notice now says what to change but links nowhere. The prefill can be a preset row or a chat injection, so the door must pick its home.
   - Why: the host reads "remove the response prefill" with no place to click.
   - Done: a CT shows the host's notice opening the editor that holds the depth-0 assistant row.

## Review round (2026-12-11-tl7-ux9-cn8-review)

- Merged main (`git merge main`, clean).
- F1 (P2): `seed-card-text.int.test.ts` no longer imports `@orb/server/domain/character`. It reads the seeded cards through `root.services.character.list` and asserts no encoded text names one. Re-proven red on the base commit's `store.ts` (plan overdrawn by 9, every shipped card encoded); green on the fix.
- C12/F4: the host's advice is now "To use the response prefill, turn this chat's tools off. To stop this notice, remove the response prefill." Each sentence is true. `tools-on-prefill-notices.ct.tsx` passes with the new copy.
- F3 refused with evidence: no composed-root setup can produce a version mismatch. `embeddingExecution` (`packages/inference/src/resolve/operation-capabilities.ts:22`) gives `seedVectors` only to an in-process wire; every local-light model gets `localTextEncoding: LOCAL_TEXT_ENCODING` from the `.*` row in `packages/inference/src/capability/sources/curated/local-light.ts`; `version` is `z.literal(1)` (`packages/contracts/src/inference/capability/embedding.ts`); the override schema omits the field (`override.ts:129`); every packaged card row is version 1 and the lookup is fixed at the composition root (`packages/server/src/entry/compose/search-discovery.ts:180`). A failing case needs a test-only lookup door, which the brief forbids. The arm was proven by a planted data break (the pre-regeneration `embeddings.json` rows, version absent, are refused: the first red of this item). Draft item: when the recipe moves to version 2, the regeneration commit adds the case, since old version-1 rows are then the mismatch.

Checks: `pnpm depcruise` exit 11, 11 errors, all outside this lane (agent-sdk `contract/wire.ts` x6, `word-risk.ts` x4, word-lists seed json x1); none from this lane. `pnpm typecheck packages/client/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json` exit 0. `pnpm test` seed-card-text, warning-notice, turn-teaching.suite: 51 passed. `pnpm test:ct tools-on-prefill-notices.ct.tsx`: 1 passed. Biome clean; `lint:eslint:changed` exit 0, 23 files.
