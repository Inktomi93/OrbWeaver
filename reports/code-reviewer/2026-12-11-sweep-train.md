# Sweep train review (5240, 5241, 5242, 5243 + integration)

Range `main..wt/sweep-train` (main `c67f7521b3`, tip `c2ffa9f6da`). Lane claims given no weight; every verdict below rests on a command run in this session against the tip, in throwaway worktrees made with `git worktree add --detach` from `wt/sweep-train` plus `pnpm worktree:bootstrap` (removed after).

## Verdict: BLOCKING

Two product defects block the merge, both reproduced and root-caused (F1, F2); F3, F4 and F14 are red or decorative suites that must be fixed in the same round:

1. P1: the frozen embedding-identity table was edited, so every library stored before the identity narrowing reads as a moved encoder and search refuses it with "re-indexing is required".
2. P2: `fetchJson` now replaces a transport failure's cause chain, so a credential probe that our own request broke reads `unreachable` instead of `unchecked`.

Plus suites that go red on the merged tip though each lane was green alone: the curated-id golden (5241's row edit under 5243's content digest) and two local-light suites (5240's message prefix); and a constraint case the migration made unable to fail.

## Runs (all on the train tip unless named)

| Command | Result |
| - | - |
| `pnpm test tests/server/primitives tests/contracts tests/db tests/server/domain/{chat,imagery,connection,embeddings} tests/server/foundation tests/support/node` | 693 files: 6 failed, 26 tests failed (562 s) |
| same failing suites on main (`pnpm test` in the main checkout) | `corpus-library-views`, `narrowed-identity`, `local-light-input-guards`, `probe-health`, `local-light-detached-load`: all green on main |
| `pnpm test tests/support/node/corpus-library-views.int.test.ts` alone on the tip | green: its red in the wide run was a 5 s timeout under load, no verdict, not the train |
| `pnpm test tests/server/primitives/embedding-generation/identity.int.test.ts` | 18 of 58 failed; green (58/58) after deleting the 11 `verbosityField: false` lines from `legacy-features.ts` |
| `pnpm test tests/server/domain/embeddings/persistence/narrowed-identity.int.test.ts` | 2 of 6 failed (`SearchError: the connection for your indexed library changed`); green after the same deletion |
| `pnpm test tests/server/domain/connection/verbs/probe-health.int.test.ts` | 2 failed; green after `fetch-json.ts:153` passes the raw `cause` to `transportError` |
| `pnpm --filter @orb/db exec drizzle-kit check --config=drizzle.config.ts` | "Everything's fine" |
| scratch replay test for 0063 (seeded rows under the 0062 chain, then `SHIPPED_MIGRATIONS`) | green: CASE outputs as intended, stamps kept, `created_at` default gone |
| scratch insert probe on the shipped chain | `NOT NULL constraint failed: message_variants.created_at` |
| plant baseline: `turn-seed`, `preset-carriage`, `chat-knob-folds`, `advertised-readers`, `advertised-reasoning-fold`, `task-paths` | 6 files, 74 tests green |
| A5 plants | see A5 |
| `pnpm test tests/inference tests/server/domain/search tests/server/domain/workloads tests/server/entry` | 432 files: 4 failed, 5 tests failed (F1 three suites, F14 golden) |
| `curated-id-rows.int.test.ts` with 5241's `marksUnderCacheMinimum: true` removed from `curated/anthropic.ts:206` | green |

## A1. Items, clause by clause

### 5240 task paths share one HTTP door: PARTIAL

| Clause | Verdict | Evidence |
| - | - | - |
| rerank, image embed, image generation, tokenize get a deadline | MET | `requestDeadline` at `openai-compat/rerank.ts:237`, `image-embed.ts:242`, `images.ts:256`, `google/images.ts:51`, `tokens.ts:109`, `embed.ts:179`, `google/embed.ts:128` (ast-grep 7 ts / 0 tsx over 4280 ts and 1116 tsx tracked files). Plant red (A5) |
| `fetchJson` classifies like the SDK path, records the request id | MET, with a regression | `fetch-json.ts:122-136` `failedAnswer`. The same change wraps every transport cause (`fetch-json.ts:153`): finding F2 |
| rerank clamps on `safeTokenWindow`, image embed clamps | MET (code read) | `clampEmbedInput` shared; lane reds not re-planted |
| every task path wraps with `providerErrorOf` | MET | `rg providerErrorOf\(` in `backends/`: rerank `:190`, image-embed `:292,:306`, embed `:194`, images `:260`, google embed `:178,:211`, google images `:80` |
| one home each for count refusal, clamp event, pool, usage schema, headers | MET | `taskHeadersOf` at `rerank.ts:243`, `image-embed.ts:223` |
| local-light logs cuts, wraps errors, fits with `fitToDim` | MET, with stale coupled tests | finding F3 |
| no task path keeps its own copy of a shared job | NOT MET | `openai-compat/images.ts:131` still reads the images-API 2xx with a bare `response.text()` beside the `readSuccessBody` home (ast-grep `$R.text()` over `packages/inference`: 1 hit, this one) |

Refusals: sound. `authHeaders` in SDK model factories (not task POSTs), local-light deadline (native call is not interruptible), the `deadlineSignal` choice for Google embed. The P3 sleep, hit ratio, NDJSON bound and no-image rule the lane first deferred were done in `f9152ad98f` (`timers.ts:6` one `abortableSleep`; `turn-span.ts:23` one ratio; `ollama-native.ts:435` bound; `task-paths` "no image ... never retried").

### 5241 one hosted-turn choreography: MET

| Clause | Verdict | Evidence |
| - | - | - |
| four runners share one choreography | MET | `openHostedTurn` called at `anthropic-messages/chat.ts:312`, `google/chat.ts:92`, `openai-compat/chat.ts:208`, `responses.ts:205`; `runWithPreCommitRetry` and `createLiveEvents` each 1 ts / 0 tsx call site, inside `language-model/turn.ts` |
| `systemMinTokens` on every cache-marking wire | MET | derived inside the placer, `wire/cache-control.ts:172-215`; no caller argument left (`rg systemMinTokens`: none) |
| Anthropic's ungated `disableParallelToolUse` gone | MET | only `anthropic-messages/chat.ts:179`, gated on `turn.tools.parallelOff` |
| one verbosity drop home | superseded | moved to the capability floor by 5243; the backend helper was deleted in `6d0cf5bad7`, which opened finding F7 |
| served tier one home | MET | `servedTierWarnings` callers `service-tier.ts:14`, `anthropic-messages/chat.ts:355`, `google/chat.ts:129` |
| Google validates extras | MET | `google/extras.ts`, schemas bound to the SDK's option types |
| `includeBody`/`excludeBody` on every wire | MET | `userBodyOf` callers `anthropic-messages/model.ts:66`, `google/model.ts:42`, `openai-compat/body.ts:347` (ast-grep 3/0) |
| Responses warns on withheld prior media | MET (code read, not planted) | `priorReplyMediaWithheld` |

Refusals: sound. `errorWords` (both other sweeps retracted it against the SDK dists), LiteRouter `errorSpellings` (live-probed, recorded in `docs/law/literouter-api-surface.md`), `RefusalEvent` constructor, base-URL normalisers, Google keyless (owner ruling).

### 5242 agent-sdk images and shared rules: MET

| Clause | Verdict | Evidence |
| - | - | - |
| a chat image reaches the runtime, red without the fix | MET | plant (A5) turns `turn-seed.int.test.ts` "an image in the last user row rides the prompt as an image block beside its text" red |
| P2-2..P2-7 fixed or refused | MET | `ANTHROPIC_STOP_WORDS` one table (`contract/chat.ts:773`, spread at `agent-sdk/verify.ts:101`); `addSpanEvent` wired (`roles/backends.ts:68,102`, `agent-sdk/runner.ts:294`) |
| refusal: `finishedTurn` routing | sound | the agent-sdk observes failed terminal frames and raises per-frame rate-limit events |
| refusal: `foldAbortInto` | sound | `agent-sdk/execution.ts:60,170`: the listener runs `cancel()`, which closes and releases |
| P3-17 reasoning provenance | MET | producers mark at `anthropic-messages/chat.ts:398`, `google/usage.ts:57`, `plan/media.ts:546` (measured) and `agent-sdk/turn-stream.ts:251` (estimated); leg sums combine via `combineTokenProvenance`, and a null leg nulls both count and mark (`usage.ts` `countSum`) |

### 5243 capability, catalog and planner facts: NOT MET (blocked by F1)

| Clause | Verdict | Evidence |
| - | - | - |
| one paged-list reader and dial builder; Google sends row headers | PARTIAL | `readPagedList` at `readers/anthropic.ts:105`, `readers/google.ts:73`; `modelsDialOf` at both backend `index.ts`, `catalog/listing.ts:187`, `catalog-warms.ts:292`. The Google warm at `roles/catalog-warms.ts:279-285` still builds its dial by hand (headers now passed, so no behaviour gap; a second builder) |
| OpenRouter price bound | MET (lane red, not re-planted) | `perMTokOrNull` |
| one `effortLevelsOf`; OpenRouter unreadable allowlist states nothing | MET | 5 ts / 0 tsx call sites; plant red (A5) |
| image usage through the shared reader | MET | `cacheAxesOf` at `plan/media.ts:533`, `openai-compat/usage.ts:82` |
| prefill drop, budget fit, forced-tool test, warning codes | MET (code read) | |
| verbosity folded into `verbosityField` | MET, with a frozen-table edit | F1, F7, F8 |
| every evidence cite resolves | MET on the letter | ids were copied from the cites into law docs without a re-run (lane report "I did not re-run the probes"). A cite now resolves to a doc row whose only source is the cite itself; suspicion, not a finding |

Refusals: sound. P3-5, P3-6, P3-8, P3-9 (ladder is ruled, `contracts/inference/evidence.ts:12`), P3-10, P3-15, P3-17, plan P3-3, P3-9.

## A2. Integration resolutions

| Resolution | Verdict | Evidence |
| - | - | - |
| `language-model/fetch.ts`: 5241's move, 5240's `readSuccessBody` re-applied | CONFIRMED | `git diff f62087067a wt/sweep-train -- language-model/fetch.ts` is empty; 5240's only fetch.ts change was that one read (`git diff c67f7521b3 f9152ad98f`), now at `openai-compat/response-map.ts:206`; 5242 and 5243 never touched fetch.ts |
| `images.ts`, `rerank.ts` imports | CONFIRMED | union of both sides; `CHAT_PART_TYPE` dropped from images.ts because `imageUrlPart` replaced its one use (`images.ts:81`) |
| `anthropic-messages/chat.ts` | CONFIRMED | 5242's `reasoningUsageOf` kept and used at `:398`; the header types 5241 moved into `turn.ts` dropped |
| `http/error-classify.ts` | CONFIRMED | `requestIdOf` (5240) and `scrubbedText` (5242) kept; no remaining `sanitizeApiError`/`redactSecretsFromText` call in the file |
| `language-model/index.ts` | REFUTED in part | the resolution took 5242's line `export { drainStream, ... } from "./stream.ts"` (`index.ts:17`). 5241 deleted that export on purpose ("its last backend caller moved inside turn.ts"); no file imports `drainStream` through the barrel (`rg drainStream`: `turn.ts:33` and tests import `./stream.ts` directly). F9 |
| `plan/media.ts` | CONFIRMED | `cacheAxesOf` (5243) and `reasoningUsageOf` (5242) both kept, `:533-546` |
| `fetch-json.ts` onto `scrubbedText` | CONFIRMED | `scrubbedText` is `sanitizeApiError(redactSecretsFromText(raw, secrets), maxLen)` with the same default cap (`sanitize.ts:74`) |
| Google `generation-config` verbosity case deleted | CONFIRMED as intended, effect named | restored on the tip, the case now fails with `google chat ... expected record, received undefined` thrown from `runOpenAiCompatChatTurn`: a row that states verbosity now moves a Google turn to the OpenAI-compatible route. The lane flagged the side effect; no test pins the new selection. F8 |
| `6d0cf5bad7` deleting `unsentVerbosity` | REFUTED premise | "could no longer fire" holds only for the default fold; a declared `verbosityField: true` reaches the backend. F7 |

## A3. Migration 0063

- Backfill CASEs: CONFIRMED by a scratch replay (0062 chain, seeded rows, then the shipped chain). `message_variants`: `claude-sub` and `claude-api` with a count read `estimated`, `openrouter` and a NULL provider with a count read `measured`, no count reads `unrecorded`. `chat_generation_observations`: `wire = 'agent-sdk'` and `route` JSON `$.wire = 'agent-sdk'` read `estimated`, an openai-compat route reads `measured`, no count reads `unrecorded`. `route` is `text(mode json)` over `routeKeySchema` (`contracts/inference/route-key.ts:28-30`), so `json_extract` reads a real key.
- `claude-sub` and `claude-api` are both agent-sdk only: `builtin-providers.ts:190-211` (`wire: "agent-sdk"`, `apis: ["agent-sdk"]`); `git log -G'wire: "agent-sdk"'` shows no other agent-sdk provider id ever existed.
- db.md rules: 1, 2, 4 (`drizzle-kit check` clean), 5, 6 (body and number in one commit), 7 (no row-returning statement), 8 (both INSERT...SELECTs state `created_at` / `observed_at`) and 9 CONFIRMED. Rule 9: `pragma_table_info('message_variants')` gives `dflt_value` NULL for `created_at` after the chain; schema `chat.ts:593` is `integer("created_at").notNull()`.
- Every production insert states `created_at`: CONFIRMED. `rg 'insert\(messageVariants|into message_variants' packages tooling scripts` finds `canon-write.ts:423,487` (`variantColumns`, `createdAt: args.now` at `:392`) and `fork.ts:415` (`copyVariantValues`, `createdAt` at `:292`); the column is now required by `$inferInsert`, so tsc holds the typed writers.
- REFUTED for tests: `tests/db/schema/chat-freeze-provenance.repo.int.test.ts:37` inserts into `message_variants` with no `created_at`. It expected `SQLITE_CONSTRAINT` from the raw-content-distinct CHECK; it now gets NOT NULL first, so the case cannot fail. F4.
- No replay test exists for 0063, where every other backfilling migration has one (`tests/db/migrations/*-replay.int.test.ts`). F10.

## A4. Shared homes

rg and ast-grep per job (ast-grep counts are ts / tsx over `packages`, 4280 ts and 1116 tsx tracked files):

| Home | Sites | Second copy left |
| - | - | - |
| `language-model/turn.ts` | `openHostedTurn` 4; `runWithPreCommitRetry` 1/0, `createLiveEvents` 1/0 (both in turn.ts) | none. `emitTurnReceipts`/`emitTurnSpanEvents` also at `agent-sdk/runner.ts:267,294`, the agent-sdk's own finish (refusal above) |
| `wire/list-dial.ts` | `modelsDialOf` 4/0; `readPagedList` 2; `listHeaders` 2 | `roles/catalog-warms.ts:279-285` hand-builds the Google dial (F11) |
| `cacheAxesOf` | 2/0 | none |
| `scrubbedText` | 13 call sites in 9 files | none: `sanitizeApiError(redactSecretsFromText($$$A), $$$B)` 1/0, its own body (`sanitize.ts:74`, the positive control) |
| `requestDeadline` | 7/0 | none |
| `readSuccessBody` | 4/0 | `openai-compat/images.ts:131` `response.text()` (F6) |
| `effortLevelsOf` | 5/0; `EFFORT_LEVELS.filter` 1/0, its own body | none |
| `modelsDialOf` | see list-dial | F11 |
| `userBodyOf` | 3/0; `mergeUserBody` private | none |

## A5. Planted breaks (throwaway worktree, each reverted with `git show HEAD:<path> >`)

| Plant | Production line | Result |
| - | - | - |
| `toAgentSdkChatRequest` drops `promptImages` | delete `...(promptImages.length > 0 ? { promptImages } : {})` at `agent-sdk/turn-input.ts:342` | RED: `turn-seed.int.test.ts` "an image in the last user row rides the prompt as an image block beside its text" (1 failed / 20) |
| floor stops gating verbosity | `capability/floor.ts:209` `{ verbosity }` | RED: `preset-carriage.int.test.ts` anthropic and google cases. `chat-knob-folds.test.ts` stays green: its verbosity case was removed in `a3bbe2d86f`, so preset-carriage is the only guard |
| OpenRouter unreadable allowlist offers every level | `advertised/openrouter.ts:83` `?? effortLevelsOf([every level])` | RED: `advertised-readers.test.ts` and `advertised-reasoning-fold.int.test.ts` "o3-pro ... three levels" |
| image default 600 s | `contract/roles.ts:31` to `120_000` | RED, by a 5 s Vitest timeout, not an assertion: the case waits for a timer of exactly 600 000 ms that never comes (F12) |
| image request has no deadline | `openai-compat/images.ts:258` sends `req` | RED: `task-paths` hung image generation and the image default case |

## Findings

### F1 (P1, blocking): frozen embedding-identity table edited; stored libraries refuse search
- `packages/server/src/primitives/embedding-generation/legacy-features.ts:33,79,111,149,191,228,265,306,347,383,416` add `verbosityField: false` to `NARROWING_BUILD_FEATURES` (commit `2e849e01d0`). The file header says the table is the minting build's own output and "never derived from the code under test"; `legacyFeatureSets` hashes it whole.
- Effect: `identity.int.test.ts` 18 failed, `narrowed-identity.int.test.ts` 2 failed with `SearchError: the connection for your indexed library changed — re-indexing is required` (`search/persistence/space.ts:84`). Every library stored by that build would be refused and re-indexed after upgrade. Boot agrees: `tests/server/entry/boot/persistence/post-compose.int.test.ts` "a root opened over an owner whose embed target carries the pre-narrowing fingerprint raises no re-index" fails, as do `room-document-search-fingerprint-rewrite.int.test.ts` (2) and `document-search-fingerprint-rewrite.int.test.ts` (1). All green on main; all green on the tip with the 11 lines deleted.
- Proof: deleting those 11 lines turns both suites green (58/58, 6/6). Class: the lane's "every reader of `outputCapRequired`" sweep added the new key to every table that lists features; this is the only frozen one (`rg verbosityField` hits 5 files).

### F2 (P2, blocking): a transport failure loses its cause chain; a broken request of ours reads `unreachable`
- `packages/inference/src/backends/http/fetch-json.ts:153` `throw transportError(args, safeCause(args.secrets, cause))`. `safeCause` (`:53-55`, also applied to `notJsonError` at `:108`) replaces the error with a plain `Error` whenever the scrub set is not the `NO_PROVIDER_SECRETS` instance. `brokenBeforeTheWire` (`wire/model-listing.ts:118-124`) walks the cause chain for a code-less `TypeError`; the chain now ends in a plain `Error`.
- Effect: `probe-health.int.test.ts` "a failure of our own request reads unchecked" and its Google twin get `unreachable`. Green on main; green on the tip once `:153` passes the raw cause.
- The same replacement also drops a transport `code` (`ECONNREFUSED`), which `UNREACHABLE_CODES` (`error-classify.ts:31`) reads on the SDK path. Scrub the message, keep the typed root.

### F3 (P2, blocking): local-light failures now carry a task prefix; two suites assert the bare message
- `local-light/tasks.ts:82` (`atBoundary`) builds `local-light ${task}: ...`. `tests/server/domain/connection/local-light-input-guards.int.test.ts` (2 failed) and `local-light-detached-load.int.test.ts` (1 failed) match `{ message: "<bare>" }`. Green on main. The guard suite reads the message to tell a guard refusal from a call that reached the worker, so the update must keep that distinction.

### F4 (P2): migration 0063 made a constraint case unable to fail
- `tests/db/schema/chat-freeze-provenance.repo.int.test.ts:37` raw insert omits `created_at`. Scratch probe with a coherent `raw_content`: `NOT NULL constraint failed: message_variants.created_at`. The case passes whether or not `message_variants_raw_content_distinct_check` exists. State `created_at` in the insert.

### F6 (P3): images-API reply body read unbounded
- `openai-compat/images.ts:131` `await response.text()` inside `translateResponse`, beside `readSuccessBody` (`http/capped-body.ts:82`, 64 Mi characters). The only `.text()` left in `packages/inference` (ast-grep).

### F7 (P3): a declared `verbosityField: true` drops the level silently
- `6d0cf5bad7` deleted `unsentVerbosity` as unreachable. `verbosityField` is a declarable leaf (`client/src/lib/endpoint-feature-leaves.ts:427`, `apiFeaturesSchema` `features.ts:635`), and `floor.ts:209` trusts it.
- Probe on the tip: a Google row declaring `verbosityField: true` with `verbosity: ["low","high"]` and `params: { verbosity: "low" }` sends `generationConfig` `{"thinkingConfig":{...}}`, raises no warning. Either the floor combines the declaration with `WIRE_HAS_VERBOSITY_FIELD[wire]`, or the backends keep a drop warning.

### F8 (P3): verbosity now moves a Google turn to the compatible route, and nothing pins it
- With the floor emptying verbosity on the native route, the selector prefers the route without the drop. The deleted Google case, restored on the tip, now runs `runOpenAiCompatChatTurn`. The lane named it; the owner has not ruled that a verbosity knob may move a Gemini turn off its native wire. Needs a ruling and a test either way.

### F9 (P3): the merge resurrected a deleted barrel export
- `backends/language-model/index.ts:17` exports `drainStream` again; no importer uses the barrel. `knip:prod` may flag it before push.

### F10 (P3): no replay test for 0063's backfill
- The CASE logic held under my scratch replay; nothing in the tree pins it. Every sibling backfill has a `tests/db/migrations/*-replay.int.test.ts`.

### F11 (P3): Google warm still hand-builds its dial
- `roles/catalog-warms.ts:279-285` passes `{ baseUrl, secret, secrets, label, signal, warn, headers }` where the Anthropic warm beside it calls `modelsDialOf`. The 5243 report's "`modelsDialOf` used by `roles/catalog-warms.ts`" is half true.

### F12 (P3): test copies a production constant and reds only by timeout
- `tests/inference/backends/openai-compat/task-paths.int.test.ts:21` `IMAGE_DEFAULT_MS = 600_000` restates `DEFAULT_IMAGE_REQUEST_TIMEOUT_MS` (`contract/roles.ts:31`). `imageRequestTimeoutMs({})` is exported; read the value from it. A changed default reds the case only through the 5 s test timeout.

### F13 (P3): `requestTimeoutMs` doc no longer says what it bounds
- `contracts/src/inference/features.ts:524-526` names the embed deadline and the chat idle ceiling; the train makes it the wall deadline of rerank, image embed, image generation and tokenize too. A row that sets a short chat idle window now also caps image generation at that wall time.

### F14 (P2, blocking): curated-id golden is red on the merged tip; it hashes row content, not membership
- `tests/inference/capability/sources/curated/curated-id-rows.int.test.ts:14-21` hashes each matched row's whole content. On the tip it fails for every Claude id (`anthropic/claude-api`, `anthropic/claude-fable-5`, ...): 5241 added `marksUnderCacheMinimum: true` to the `CLAUDE_FAMILY` Messages row (`curated/anthropic.ts:206`), a value edit, not an id move. Each lane was green alone; removing that one value turns the case green. Any later legitimate row edit (a price, a window) will do the same, while the name says it checks only id-to-row membership. Hash the matched rows' identities (their `match`), not their content, or regenerate per edit with a named command. `PROVIDERS` (`:11`) spells provider ids as literals instead of the contract constants.

## Suspicions (not findings)

- `attachment-fit.ts` "agent-runtime" says any image is `carried`; `turn-input.ts` `riddenImage` withholds a picture `anthImageBlockOf` cannot build (an AVIF), with an `image_withheld` warning. Warned, so not silent; the verdict and the projection disagree.
- 5243's law rows for `or-echo-opus5`, `wire-fixes-or-echo`, `ds-probe4`, `or-echo-gpt5` were copied from code cites with no re-run.
- `fetch-json.ts:55` and `error-classify.ts:586` compare a scrub set to `NO_PROVIDER_SECRETS` by identity; an empty set from `resolvedScrubSet` is another array.

## Checks not run

Whole-tree `pnpm test`, all-world typecheck, `pnpm lint:eslint:parts`, `pnpm depcruise`, `knip:prod` (the orchestrator's barrier). Client CTs were not run; the one client change is a feature-leaf row (`endpoint-feature-leaves.ts:427`), which is user-visible in the connection editor and goes to ux-reviewer if its wording matters.
