# Lane 5241: chat turn runners share one choreography and honour the planner's decisions

Base `d49ae4bcf3`, branch `wt/agent-a2e668d5f4f066138`. Sources: `reports/sweep/2026-12-11-dup-openai-compat*.md` (oc),
`reports/sweep/2026-12-11-dup-anthropic-google-lm*.md` (agl), `reports/sweep/2026-12-11-dup-plan-resolve*.md` (pr),
`reports/sweep/2026-12-11-dup-shared-homes*.md` (sh).

## New shared homes

| Home | Holds | Replaces |
| - | - | - |
| `packages/inference/src/backends/language-model/turn.ts` (`openHostedTurn`) | the hosted turn's choreography: idle window per attempt, commit on any reply part, header reads (rate limit, request ids, response cache gated on `cachePolicy.replay.supported`), `live.onResponse`, drain, pre-commit retry, typed-failure boundary, and the tail (`finishedTurn`, `emitTurnReceipts`, `emitTurnSpanEvents`, `live.settle`) | four hand copies in `anthropic-messages/chat.ts`, `google/chat.ts`, `openai-compat/chat.ts`, `openai-compat/responses.ts` |
| `wire/cache-control.ts` `placeExplicitCacheMarkers` | derives the system-block minimum (`marksUnderCacheMinimum` else `cacheMinTokensOf`) and returns the `CacheWriteReceipt` with tool and request blocks; `breakpointsOf` | the openai-compat-only `systemMinTokens` argument and two `placeCache` wrappers |
| `wire/user-body.ts` `userBodyOf` | extras merge, then the route's `includeBody`/`excludeBody` (D311) | `wire/openai-body.ts` (deleted) and the extras-only merge on Messages and Gemini |
| `wire/served-tier.ts` `servedTierWarnings` | one fallback rule (reply tier, else a stated asked tier that is not `auto`) | three fallback copies |
| `language-model/options.ts` `unsentVerbosity` | the one `verbosityDropped` spelling for wires with no verbosity field | two spellings (Anthropic, Google) |
| `language-model/prompt.ts` `priorReplyMediaWithheld` | the prior-reply media warning | Anthropic's inline copy; now also on `/responses` |
| `contract/wire-vocabulary.ts` `CHAT_WIRE_KEY`, `imageUrlPart` | chat body keys and the `image_url` part | literals and three local part builders |
| `google/extras.ts` | the Gemini extras schemas, built from the SDK's unions with `everyMember` | unchecked pass-through |
| `openai-compat/response-map.ts` (`responseMapTranslation`) | the response-map and reasoning-key reshaper, composed into openai-compat's `translateResponse` | the reshaper inside the shared `language-model/fetch.ts` and the two dead `WrapFetchArgs` fields |

## Findings

| Finding | Verdict | Evidence or red |
| - | - | - |
| oc P2-4, agl P2-3: `systemMinTokens` read on one wire | FIXED | `responses-turn.int.test.ts` "a breakpoint route leaves a system prefix under the model's cache minimum unmarked" red with the minimum zeroed. Native Claude Messages keeps marking: the row gained `marksUnderCacheMinimum: true` (`docs/law/anthropic-api-surface.md` prompt caching: a shorter prefix is processed uncached with no error) |
| oc P2-5, agl P2-4: four hand-copied runners | FIXED | `language-model/turn.ts`. ast-grep over `packages/inference/src/backends` (138 ts files): `runWithPreCommitRetry(`, `createLiveEvents(`, `emitTurnSpanEvents(` each have one call site, in `turn.ts`. Existing suites pin the unified behaviour. Behaviour change: a reply picture now commits the attempt on every wire (`reply-part-commits.int.test.ts`, red with `onImage` not committing: the turn asked for a retry window) |
| oc P2-5a: `errorWords` | REFUSED | agl and sh both retract it: the Anthropic and Google SDKs raise typed errors (anthropic dist `index.js:6733`, google `4479`), so only the compatible SDK emits plain-payload error parts. Kept as an openai-compat drain callback |
| agl P2-2, pr P2-3: Anthropic `disableParallelToolUse` ungated | FIXED | backend arm deleted; the planner's `tools.parallelOff` (`plan/compose.ts`, gated on `carriesParallelOff`) is the one source. `chat-wire.int.test.ts` "a structured payload riding a tool sends the parallel switch only where the route's switch reaches" red with the arm restored |
| agl P2-7: Google extras unchecked | FIXED | `google/extras.ts`. `user-body.int.test.ts` "a modelled extras key with a value the SDK refuses drops with a warning" red without validation (`invalid google provider options`). `cachedContent` keeps its throw, pinned by `cached-content.int.test.ts` |
| agl P2-8: LiteRouter `errorSpellings` on Messages and Gemini | REFUSED (probed) | Live probe 2026-12-11, key via `operatorKey()`, never printed. `claude-haiku-4.5:metered` on `/v1/messages` (stream, reply id `msg_011ChukhSW3ij4MaRwHsWCEC`) and `gemini-3.5-flash-lite:metered` on `streamGenerateContent` (`responseId` `kssba5X0EKupytMP2ry-wA4`) both answered a real reply with real usage. Control: the same ids on `/v1/chat/completions` drew the setup notice (`chatcmpl-6wnlu2kueds`, `chatcmpl-twk27gucx7q`). No request-id headers on any reply. The notice is chat-completions only, so the openai-compat reader is the right and only home. Recorded in `docs/law/literouter-api-surface.md` (chat memory section and Probe log). The `literouter-reasoning-cap` 502 on those routes stays unprobed |
| agl P2-9: `/responses` drops a prior reply picture silently | FIXED | `@ai-sdk/openai@4.0.130` responses converter: the assistant arm has no file case. `responses-turn.int.test.ts` "a prior reply's picture is withheld ... with the prior-reply warning" red without the push |
| sh P2-3: `includeBody`/`excludeBody` missing on Messages and Gemini | FIXED | `userBodyOf`. Reds: `chat-wire.int.test.ts` "the route's includeBody merges over the Messages body" and `google/user-body.int.test.ts` "the route's includeBody merges over the Gemini body", both red with the transport withheld |
| pr P2-4: verbosity (backend side) | FIXED | `unsentVerbosity`; the funnel move is 5243's per the orchestrator. `generation-config.int.test.ts` lost its copy-string assertion |
| agl P3-10: served-tier readers | FIXED | one fallback; Google reads `providerMetadata.google.serviceTier`, which folds the `x-gemini-service-tier` header (google dist `index.js:4274`). `service-tier.int.test.ts` header case red with the usage-only read. Witness verdict and `google-gemini-api-surface.md` updated. Anthropic reads the reply only: its request `service_tier` (`auto`, `standard_only`, `anthropic-api-surface.md`) names no serving tier; pinned by "a request's service_tier policy names no serving tier" |
| agl P3-11: applied effort placement | FIXED | Google's moved to `google/options.ts` (`googleAppliedEffort`); both read `EFFORT_OFF` |
| agl P3-12: verbosity spellings | FIXED | see pr P2-4 |
| agl P3-13: thinking-type literal | FIXED | reads the plan's typed `enabled`; the interleaved beta stays a wire fact in the backend |
| agl P3-14: wire literal | FIXED | `ANTHROPIC_WIRE` in `anthropic-messages/contract.ts` |
| agl P3-15: media-type tests | FIXED | `mediaKindOfType(...) === "image"` in `prompt.ts` and `stream.ts` |
| agl P3-16: base-URL normalisers | REFUSED | each spells its vendor's path (`/v1` for Messages, `/v1beta` for Gemini); the report's own "legitimately different" list calls them vendor-forced. The `dialUrl` copies sit in `catalog/readers/`, 5243's area |
| agl P3-17: reshaper home | FIXED | moved to `openai-compat/response-map.ts`; applied on a 2xx only, as before. `reply-body-guard.test.ts`, `reply-reshape-carry.test.ts`, `reply-reshape.int.test.ts`, `reply-bad-json-retry.int.test.ts` pin it unchanged |
| agl P3-18: Google keyless | REFUSED (orchestrator ruled: keep) | the Gemini API answers no request without a key; the reason now sits beside the check in `google/model.ts`. Pinned by `tests/inference/backends/google/single-route-server.int.test.ts` |
| agl P3-20: `mediaResolution` vs `image.detail` | REFUSED | wire-forced: `mediaResolution` is a `generationConfig` field on every Gemini model (`google-gemini-api-surface.md` generationConfig table); `image.detail` is curated because OpenAI-compatible servers differ |
| agl P3-21: Google `reportedCostOf` | REFUSED | a Gemini-shaped relay route exists (`literouter-api-surface.md`) with an unprobed usage shape; `reportedCostOf` is the one generic reported-cost reader |
| oc #15: image-url part builder | FIXED | `imageUrlPart` |
| oc #16: body-key literals | FIXED | `CHAT_WIRE_KEY` |
| oc #17: `RefusalEvent` constructor | REFUSED | each site fills the typed union member `RefusalEvent` (`contract/events.ts`) from its own vendor fields and `tsc` checks each; a constructor restates the type |
| agl P2-1: dial | CANCELLED | orchestrator: 5243 builds `modelsDialOf` |

## Hunks outside my area

- 5240: `openai-compat/images.ts`, `image-embed.ts`, `rerank.ts` (`imageUrlPart`), `google/images.ts` (`googleExtras` import).
- 5243: `capability/sources/curated/anthropic.ts` (`marksUnderCacheMinimum` on the Claude Messages row).
- `packages/client/src/features/credentials/components/connection-transport-editor.tsx`: header cite repointed to `wire/user-body.ts`.
- `docs/law/google-gemini-api-surface.md`: the serviceTier sentence.
- `tooling/src/biome-config/policy.config.ts` and generated `biome.json`: the wire-key naming include moves from `language-model/fetch.ts` to `openai-compat/response-map.ts`.
- `.dependency-cruiser.ts` `TEST_CONSTANT_HOMES`: a reach entry for `openai-compat/response-map.ts`, the moved half of the existing `language-model/fetch.ts` reach that the body-guard and carry suites use.
- `language-model/index.ts` no longer forwards `drainStream`: its last backend caller moved inside `turn.ts`.

## ADRs

None amended. No change departs from a ruling.

## Owed

- 5243: delete `unsentVerbosity` once the funnel decides verbosity drops.

## Floor

- `pnpm test` over `tests/inference/backends`, `plan`, `capability`, `conformance`, `roles`, `resolve`: 251 files, 2274 passed. The one red was an assertion I clobbered in `chat-wire.int.test.ts`; restored, and the touched directories rerun green (anthropic-messages and google 229, language-model and openai-compat 456).
- `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json packages/client/tsconfig.json`: clean.
- `pnpm lint:eslint` on every touched file: clean. Biome: clean.
- `pnpm depcruise`: no violations. `pnpm knip:prod`: clean.
- Reds were planted by restoring each old behaviour in the source, running the named case, and copying the file back.

## Leg 2 (probe and keyless comment)

- Probe scripts: `/tmp/claude-1000/s/543703579903/scratchpad/lane5241-literouter-probe.ts` and `lane5241-literouter-control.ts` beside it; four live requests plus two model-list reads.
- Biome and ESLint on `google/model.ts`: clean. `pnpm test tests/inference/backends/google/single-route-server.int.test.ts`: 2 passed. `pnpm format:docs` on the law doc: clean.
