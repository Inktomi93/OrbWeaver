# ip12: inference P2s (A1-A6)

Outcome: all six items built, red-first, in one commit `3ba7400b7b` on `wt/agent-a85ede1656c9f3c44` (base `d907c32e1e`; main is 14 ahead, not merged).

## Survey

| Item | codegraph | ast-grep / scans |
| - | - | - |
| A1 | `codegraph_explore` drainStream attempt openHostedTurn idle dispose; blast radius: `openHostedTurn` 9 callers (4 runners), `drainStream` 17 call sites in turn.ts | `ast-grep '$R.releaseLock()'` `-l ts` over `packages/inference/src` (288 tracked .ts): 2 hits, `stream.ts:756`, `http/sse.ts:101`; `-l tsx`: 0 files, 0 hits. `rg turnAbortSignal\|IdleAbort`: runner.ts (agent-sdk), diagnostics.ts, turn.ts |
| A2 | `codegraph_explore` createScheduledCache embedClipTexts LocalLightModelCache embedTextSide; `LocalLightModelCache` 63 refs | `rg embedClipTexts` over packages, tests, tooling, scripts: 21 sites (6 production implementers/callers, 1 tooling fake, 11 test caches, all positional-compatible) |
| A3 | `rg joinedWarms\|.warm(` : 5 production warm sites in `roles/catalog-warms.ts`; `createMirror` 4 production mirrors | `rg mirror.warm(` in tests: 20 sites over 4 files |
| A4 | read `capped-body.ts`, `fetch-json.ts`, `language-model/fetch.ts` in full | `rg readCapped\|readSuccessBody\|cutOffReading`: 15 sites (listed under A4) |
| A5 | read `curated/openai.ts` o-series rows | `rg o4-mini` over tests, server, client: 2 files (fixtures + matrix test) |
| A6 | `rg providerDefinitionKey`: providers.ts, `provider-definitions.ts:16`, `grants.ts:154-155` | `rg stableStringify`: one home `packages/kit/src/stable-stringify/index.ts`, used by usage.ts, preset, automation, persona serde |

## A1, read 8 P2-1: a failed turn leaves its request open

- Fix: `drainStream` (`packages/inference/src/backends/language-model/stream.ts`) reads with `for await`; the stream iterator's return on a throwing fold cancels the stream, which reaches the body through the SDK pipe. `attempt` (`turn.ts`) aborts the send's signal on any failure before `dispose` detaches the caller, through a new `IdleAbort.abort` (`contract/http.ts`, `http/idle-timeout.ts`). Both halves are needed: the tap's `tee` branch keeps the source alive when only the SDK branch cancels, and a scripted fetch ignores the signal.
- Class: `parseOpenAiSse` (`http/sse.ts`) reproduced (refused line, `[DONE]` return, and the consumer's `return()` from `reshapedStream.cancel` all released without cancel). Same `for await` fix.
- Left: `openai-compat/diagnostics.ts` endpoint inspection, a non-streaming `doGenerate` whose failure path then reads the reply body for the inspection; aborting there would break the inspection.
- Tests: `tests/inference/backends/language-model/failed-turn-ends-request.int.test.ts` (entry: `root.app.runtime.executor.runChatTurn`, OpenRouter chat route, scripted body that never closes). Case 1: malformed frame after a delta, asserts body cancel and fetch signal aborted, caller signal not (control). Case 2: router error frame before any part, asserts the first request is ended by the time the retry window is asked for. Red at HEAD: both, `expected false to be true` on the cancel line. `tests/inference/backends/http/sse.test.ts` new case: red with HEAD's `sse.ts` (`sse.test.ts:105`), green after.

## A2, read 8 P2-2: image query waits behind indexing

- Decision: the `imageEmbed` text arm is already the query side everywhere else (`google/embed.ts` passes `inputType: "query"`, `openai-compat/image-embed.ts` sends `words.query` for text). So `ImageEmbedInput` and `images.ts` stay; the gap is local-light's contract.
- Fix: `LocalLightModelCache.embedClipTexts` takes `inputType` in the position `embedTexts` does (`contract/runtime.ts`); the scheduler maps `isQuery` the same way (`scheduled-cache.ts`), so query priority and the query worker; `tasks.ts` passes `"query"` for the text arm and the sole path, `"document"` for the caption fallback (indexing). Worker, model cache and worker view take `_inputType` as for `embedTexts`.
- Test: `tests/inference/backends/local-light/query-priority.int.test.ts` (entry: executor `embed`/`imageEmbed` over the harness `localLightCache` seam). Order with the fix: `index a, clip <query>, index b, index c…, clip <caption>`. Red with HEAD's `scheduled-cache.ts` + `tasks.ts`: query ran last. The caption control fails if the multimodal fallback were marked a query.
- Suspicion (not fixed): a cold model's first preload is queued as background on the shared lane, so a first-ever image query still waits behind indexing for its load. The test warms both encoders first for that reason.

## A3, read 6 P2-1: cancelled warm held as a failure

- Fix: `Mirror.warm(signal, fetch, secrets, current?)` (`contract/catalog.ts`); `warmOnce` never holds a failure when the warm's own signal aborted, so the mirror stays cold (`catalog/mirror.ts`). All 5 call sites in `roles/catalog-warms.ts` pass `warmSignal`. Mirror tests pass an uncancelled signal.
- Test: new case in `tests/inference/catalog/http-warm-abort.int.test.ts` (entry: `root.app.runtime.resolve` on a deepseek connection): after the only waiter cancels the held `/models` warm, the next resolve dials the healthy server at once (no clock advance). Red with the `!signal.aborted` guard removed: `expected +0 to be 1`. The existing held-failure case in `mirror-races.int.test.ts` stays green (a real failure is still held).

## A4, read 7 P2-1: torn 2xx escapes fetchJson raw

- Fix: `cutOffReading(cut, res, { label, secrets }, sendAborted)` moves to `http/capped-body.ts` beside `readSuccessBody`, exported through `#backends/http`. `fetchJson` uses it on the error-body, probe and success reads; `wrapFetch` on `boundedSuccess` and on `failedResponse`'s error-body read.
- Reading: a torn 2xx is `unknown`, final, with its status, whatever the reset kind. A torn 429/500 keeps its status and that status's class (`rate_limit`/`server`, retryable as the status says): the request was refused, nothing was billed.
- Changed recorded test: `reply-body-guard.test.ts` "a failed reply torn down mid-body …" asserted the raw tear; it now asserts the typed `server` failure with status 500 and no key fragment in the chain. The intent (never hand the SDK a partial error body) holds.
- Tests: `tests/inference/backends/http/fetch-json-failure.test.ts` 200/RESET, 200/UND_ERR_SOCKET, 429, 500 and the `answerAnyStatus` probe. Red with HEAD's `fetch-json.ts` + `language-model/fetch.ts`: all 6 new/changed cases fail.
- Left (class instances): `translateResponse` readers `openai-compat/images.ts:143`, `response-map.ts:193`, `ollama-native.ts:462,476` read a body `boundedSuccess` already read whole when the reply declares JSON, so a raw tear reaches them only for a non-JSON-typed 2xx. `catalog/detect.ts:107,110` throws raw by documented intent (a tear leaves the cache cold). `diagnostics.ts:215` catches it by design. Draft item below.

## A5, read 1 F2: o4-mini missing from the family rows

- Fix: `O_SERIES_FAMILY = "o[134]"` in `curated/openai.ts`, read by the three family-prefix rows (generation family, OpenAI tool ceiling, reasoning family). L1 not taken: a typed per-vendor id table changes prefix-versus-exact matching across about a dozen rows. Draft item below.
- Coupled fixture: `curated-id-rows.fixtures.ts` digests moved for exactly the 8 o4-mini ids, which is the intended change; no other id moved.
- Test: `openai-matrix-cells.int.test.ts` new case, offline root, OpenRouter `openai/o3`, `o3-mini`, `o4-mini`: kind generation, tools `{ parallel: true }`, structured `["schema"]`. Red with HEAD's `openai.ts`: o4-mini tools and structured `undefined`.

## A6, item 5321, read 10 F1: provider key depends on record key order

- Fix: `providerDefinitionKey` uses `stableStringify` from `@orb/kit/stable-stringify` (its one home). Arrays keep order.
- Boot rehash: `rehashProviderDefinitions` (`provider-rows.ts`) recomputes each stored row's hash from its read-back parse and moves the row and every claim on it, so existing claims stay valid; `tests/server/entry/boot/persistence/rehash-provider-definitions.int.test.ts` and `forged-boot-grant.int.test.ts` pass.
- Test: `tests/contracts/inference/provider-definition-key.contract.test.ts`. Case 1 reorders route `samplerKeys` (control: the parse keeps author order). Red with HEAD's `providers.ts`. Case 2 is the control that a changed spelling and a reordered `apis` list are different keys.

## Commands

| Command | Result |
| - | - |
| `pnpm typecheck packages/inference/tsconfig.json packages/contracts/tsconfig.json packages/server/tsconfig.json tooling/tsconfig.json tsconfig.node.json` (also runs the router config) | pass after the last edit |
| `pnpm lint:eslint:changed` | 33 files, exit 0 |
| `pnpm exec biome check <33 changed files> --diagnostic-level=error` | clean |
| `pnpm test tests/inference tests/contracts/inference` + server provider-claim, search, embeddings suites (414 files) | 394 passed, 9 failed, all timeouts at about 6 s while a typecheck ran beside it |
| rerun of the 6 timed-out files + A3/A4/A2 suites alone | 18/19 files pass; `current-document-scope.int.test.ts` fails |
| `current-document-scope.int.test.ts` alone | 1 pass, 1 fail with this change; 3 of 3 fail on the base source (`git show HEAD~1` of every changed package file); same line `:117` poll. Inherited, not this change |
| red runs | listed per item above |
| `pnpm depcruise` | no violations, 11458 modules |

## Draft board items

1. Title: torn 2xx reads under `translateResponse` keep their status. What: `images.ts:143`, `response-map.ts:193`, `ollama-native.ts:462,476` throw a raw tear for a 2xx that does not declare JSON. Why: same class as A4; a billed image reply can read as a retryable transport fault. Done: each maps through `cutOffReading`, with a torn non-JSON-typed reply case.
2. Title: o-series and GPT id sets come from one typed table (read 1 L1). What: per-vendor `as const` table keyed by model key, rows derive `match.ids`. Why: F2 drifted; `O_SERIES_FAMILY` closes only the family prefix. Done: every OpenAI id set derives from the table, curated-id digests unchanged.
3. Title: a first local-light load does not queue behind indexing. What: the readiness preload of an unloaded model is a background call on the shared lane. Why: a first image or text query waits behind every queued indexing batch for its model's load. Done: a query's preload takes query priority, with a queue-order case.
4. Title: `current-document-scope.int.test.ts` poll at `:117` times out. What: fails 3 of 3 on base source, 1 of 2 with ip12. Done: the case passes 3 sequential runs.
