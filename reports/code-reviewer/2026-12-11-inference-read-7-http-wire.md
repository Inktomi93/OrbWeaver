# Inference read 7: backends/http, backends/wire, providers, dispatch

Verdict: NOT YET. One P2: `fetchJson` lets a torn 2xx body escape as the raw transport error. The law row in
`docs/law/ai-sdk-surface.md:81` rules a torn 2xx a final `unknown` that keeps its status. Probed: the status is lost,
and with an `ECONNRESET` cause the failure reads `server`/retryable. Everything else in the chunk is P3 or lockstep.

Scope: main at `3be2b845b8`. Read in full: all 23 files under `packages/inference/src/backends/http/`, all 24 under
`packages/inference/src/backends/wire/`, and `backends/providers.ts`, `backends/dispatch.ts`, `backends/dispatch-copy.ts`
(5,161 lines). Law read: `.claude/rules/inference.md`, the Fetch row of `docs/law/ai-sdk-surface.md`, the prompt-caching
section of `docs/law/anthropic-api-surface.md`, the spend-code rows of `docs/law/openai-api-surface-replies.md` and
`docs/law/anthropic-api-surface-replies.md`, and `reports/code-reviewer/2026-12-11-hard-train.md`. I did not read
`docs/law/inference-model-facts-detail.md` or `docs/law/Tier-3b-Providers.md` end to end. I checked the §11 name
rule against the chunk directly: no model, provider, server, wire, api or dialect is compared by name. The wire-keyed
tables (`ANSWERS_AS_GOOGLE`, `WIRE_BUILDERS`, `CHAT_REQUEST_WITNESS`) are total `Record`s over the union.

## Survey

- `codegraph_callers fetchJson`: 30 hits, 15 production functions (listing, reachability, rerank, image-embed, tokens,
  router images, uploads, diagnostics, endpoint read, OpenRouter readers, `readPagedList`).
- `ast-grep run -l ts -p 'readCapped($$$)' packages`: 7 sites. `-l tsx`: 0. `-p 'readSuccessBody($$$)'`: 6 sites.
  `git ls-files` counts 4,319 `.ts` files under `packages/`.
- `rg` over `packages/inference/src`, `packages/contracts/src` and `tests/inference` (920 tracked files) for a breakpoint
  budget constant (`max.?breakpoint|BREAKPOINT_(LIMIT|BUDGET|CAP)|breakpoints per request`): 0 hits. An earlier
  `rg MAX_CACHE|maxBreakpoints` also found 0.
- `pnpm unwired hits` on 26 exported names from the chunk that are not forwarded by an index. Each one has a product
  reader, so I found no dead export.
- `rg` for SDK core calls with a built-in retry (`streamText|generateText|embedMany|generateObject|streamObject`): none.
  The backends call `doStream` directly, so no vendor-SDK retry loop runs beside `runWithPreCommitRetry`.
  `maxAttempts` is never set by a caller, so the ceiling is `DEFAULT_MAX_ATTEMPTS = 3`.

## Checks run

- `pnpm test tests/inference/backends/http tests/inference/backends/wire`: 20 files and 178 tests passed, exit 0.
- Probe `r7-probe-torn.mts` (scratch, deleted): `fetchJson` with a 200, 429 and 500 response whose body stream errors
  after its first chunk.
- Probe `r7-probe-markers.mts` (scratch, deleted): `placeExplicitCacheMarkers` over 40 alternating rows, then a
  tool exchange and a turn cue, with a 10k-token static system, depth 1 and `toolBlocks: 1`. Also
  `explicitCachePlan` and `automaticCachePlan` over each prefix action.
- Probe `r7-probe-cycle.mts` (scratch, deleted): `providerErrorFromHttp` on a two-link cyclic `cause` chain.

## Claims checked

| Area | Verdict | Evidence |
| - | - | - |
| Unbounded read | CONFIRMED bounded | Every body read goes through `readBounded`: error bodies at `overreadLimit`, 2xx at `SUCCESS_BODY_LIMIT` (or the image limit), probes at `PROBE_BODY_LIMIT`. The SSE reader refuses a line past `SSE_BUFFER_LIMIT`, and `decodeSseChunk` feeds at most limit+1 bytes per step. Exception: suspicion S2, the page count of `readPagedList`. |
| SSE CRLF | CONFIRMED | `sse.ts:61-65` splits on `\n` and trims, so CR is dropped. `frameBoundaryOf` takes whichever of `\r\n\r\n` or `\n\n` comes first. |
| SSE comment line | CONFIRMED | `parseSseLine` reads only `data:` lines. `sse.test.ts:48` pins comments, blanks and other fields. |
| SSE torn frame | CONFIRMED | An unterminated final line is flushed at EOF and a malformed one throws `invalid` (`sse.ts:82`). A frame split across chunks is buffered (`sse.test.ts:54`, `:87`). |
| Retry ceiling | CONFIRMED | `retry.ts:74` loops `maxAttempts` times (3). Each sleep is capped at `maxMs` (8 s). A near `resetsAt` is honored only within 30 s. The loop never retries after commit. `retry.test.ts` covers all of this. |
| Class and status kept | REFUTED for `fetchJson` | P2-1 below. On the SDK path, `wrapFetch`'s `cutOffReading` (`language-model/fetch.ts:288-300`) keeps the status. |
| Cache markers: static system half | CONFIRMED | `cache-control.ts:220-229` marks row 0 only when it is the system row, its text equals the trimmed static half, and it clears the floor. A dynamic join warns. In the probe, a mismatched static text gave no system patch. |
| Cache markers: history at N and N+2 | CONFIRMED | In the probe, depth 1 resolved to index 39 and depth 3 to index 37 (`historyDepths [1, 3]`). The tool exchange and cue rows stayed transparent. |
| Cache markers: tools | CONFIRMED | `anthropic-messages/chat.ts:140-144` places it only with an explicit plan and `explicitPromptCache`, with the same directive, so no 5m marker comes before a 1h one. |
| Cache markers: never more than 4 | CONFIRMED by construction | The probe gives 3 patches plus 1 tool marker, which is 4. The explicit and automatic actions are exclusive: the probe showed `markers` → explicit only, `automatic-request` → automatic only, `off` → neither. No constant or test pins the budget (L1). |
| Lookback of 20 | CONFIRMED | N and N+2 sit two role groups apart. Tool runs count as one position (`anthropic-api-surface.md:343`) and are transparent to depth. |
| Name comparison | none found | |
| Swallowed error | none found | `provider-log`, `live-events`, `capture-scope` and `providers.ts` rethrow or record their errors. The rollback in `providers.ts:139-154` raises a `SuppressedError` naming both failures. |
| Type escape | none found | The one cast is the `ProviderScrubSet` mint (`sanitize.ts:150`), with its reason on the line. `chat-request-witness.ts` is closed by `satisfies`. |
| Dead export | none found | `pnpm unwired hits`, as listed in the survey. |

## Findings

### P2-1: `fetchJson` turns a torn 2xx into the raw transport error, losing its status and its finality

- Where: `packages/inference/src/backends/http/fetch-json.ts:163` calls `readSuccessBody`. That calls `readCapped`
  (`packages/inference/src/backends/http/capped-body.ts:61-63`), which throws `read.tearDown.error` raw. The same holds
  for the probe read at `fetch-json.ts:158` and the error-body read at `fetch-json.ts:46`.
- Law: `docs/law/ai-sdk-surface.md:81`, Fetch row. It names `packages/inference/src/backends/http/fetch-json.ts` and
  rules "a non-JSON or torn 2xx body as a final `unknown` error that keeps its status (the server accepted the
  request, so a retry can resend a billed one)".
- Producer: undici rejects a body read with `TypeError: terminated`, with a `cause` that carries `UND_ERR_SOCKET` or
  `ECONNRESET`. Every `fetchJson` caller can receive this: router images (billed pictures), rerank, image-embed,
  tokens, uploads, lists and diagnostics.
- Probe, expected `ProviderError{kind: "unknown", retryable: false, apiErrorStatus: 200}`:

| Cause code | Thrown | After `providerErrorOf` |
| - | - | - |
| `UND_ERR_SOCKET`, status 200, 429 or 500 | raw `TypeError`, no `kind`, no `apiErrorStatus` | `unknown`/false, no status |
| `ECONNRESET`, status 200, 429 or 500 | raw `TypeError` | `server`/true, no status |

- Effect: a billed 2xx whose connection resets mid-body reads as a retryable server fault with no status. The client
  then offers Retry, and the key check (`credentialHealthOfList`) reports `unreachable` with no `httpStatus`, though the
  server answered. A torn 429 or 500 error body also loses its status.
- Shared cause: the torn-body mapping has one home on the SDK path (`cutOffReading`,
  `packages/inference/src/backends/language-model/fetch.ts:288-300`) and none on the plain-fetch path. That is a
  missing second branch, not a second copy. Fix: move `cutOffReading` beside `readSuccessBody` in `capped-body.ts`, so
  `readSuccessBody` takes the `Response` status. Have both `wrapFetch` and `fetchJson` (lines 46, 158 and 163) use it.
  A test case in `tests/inference/backends/http/fetch-json-failure.test.ts` with an erroring body stream proves it red
  first. No such case exists today: `rg tear|torn tests/inference/backends/http` finds 0.
- Board: `pnpm doc search torn` found 0 items, so this needs a new item.
- UX: the Retry offer and the key-health wording are user-visible, so route the effect to ux-reviewer.

### P3-1: the depth comment in `cache-control.ts` misquotes its producer

- Where: `packages/inference/src/backends/wire/cache-control.ts:53-58`. It says `computeHistoryBreakpoint` computes
  `stableCount = withTail.length - 1`, and that it "returns `undefined` below depth 1".
- Actual: `packages/server/src/domain/chat/assembly/shape.ts:631` reads
  `stableCount = withTail.length - (input.appendUserTurn === null && delivery.cue !== null ? 0 : 1)`.
  `shape.ts:412` says "Depth 0 is a legal pin".
- Law: `.claude/rules/comments.md` rule 5. A comment that contradicts the code is a defect.
- Fix: cite `computeHistoryBreakpoint` by name and drop the quoted expression and the depth-1 claim.

### P3-2: the SSE line-limit refusal is a plain `Error` beside its typed sibling

- Where: `packages/inference/src/backends/http/sse.ts:49` throws `new Error(...)`, while the not-JSON branch at `:42`
  throws a typed `ProviderError{invalid}`.
- Effect: it classifies through `classifyTransportName` as `unknown`/false (no transient word in the message). That is
  final, as intended, but it has the wrong kind for a protocol refusal, and its finality depends on the message
  wording.
- Fix: throw `ProviderError{kind: "invalid", retryable: false}`, as line 42 does.

### P3-3: an OpenAI spend code has no source in the law it cites

- Where: `packages/inference/src/backends/http/error-classify.ts:128` lists `"usage_limit_exceeded"`. Its comment at
  `:119` cites `docs/law/openai-api-surface-replies.md`, "Errors and rate limits". The table there
  (`openai-api-surface-replies.md:106`) lists five codes, and `:114` adds the `insufficient_quota` type.
- Effect: the bare `usage_limit_exceeded` (added in `35cff23276`) has no documented source. A 429 with that code is made
  final `billing`, and no curated or law line backs it.
- Fix: either add the code to the law row with its source, or remove it.

## Lockstep hazards

| Id | Grade | Side A | Side B | What drifts, what breaks | Mechanical fix |
| - | - | - | - | - | - |
| L1 | P3 | `cache-control.ts:150` places two history depths; `anthropic-messages/chat.ts:316-323` adds tool and request blocks | `docs/law/anthropic-api-surface.md:342`: at most 4 breakpoints | Nothing ties the count to 4. A third depth, a marker on a second system block, or a converter that keeps a row's own `providerOptions.cacheControl` pushes past 4. Every Anthropic turn then answers 400. | Type `CacheWriteReceipt` counts as `0 \| 1` and `historyDepths` as `readonly [] \| [number] \| [number, number]`. Add an `ANTHROPIC_MAX_BREAKPOINTS` constant beside the placer, and a test that sums `breakpointsOf` over a full Anthropic body against it. |
| L2 | P3 | `cache-control.ts:53-58` quotes `shape.ts` code | `shape.ts:412`, `:631` | Already drifted (P3-1). | Cite symbols only (`{@link}` across packages is not possible, so use a backticked name). Never quote an expression. |
| L3 | P3 | `abort-flatten.ts:6` restates `/timeout\|connection\|network\|overload/` | `error-classify.ts:25` `TRANSIENT_TRANSPORT_RE` | A regex change leaves the header describing the old trap. | Name `TRANSIENT_TRANSPORT_RE` instead of copying its source. |
| L4 | P3 | `retry.ts:28-29` comments "±20%" and "[0.8, 1.2)" | `JITTER_SPREAD`, `JITTER_CENTER` on the same lines | A constant change leaves the band comment wrong. | Drop the numbers from the comment (`.claude/rules/comments.md`: put a numeric constraint in a constant). The jitter test already pins the band. |
| L5 | P3 | SDK versions in prose: `chat-request-witness.ts:109,153,160,162,204,221`; `vendor-metadata-witness.ts:34,38,43` | the pnpm catalog. Today: `@ai-sdk/openai` 4.0.130, `openai-compatible` 3.0.100, `anthropic` 4.0.115, `claude-agent-sdk` 0.3.306, all matching | A bump leaves verdicts citing a dist that no longer exists. The hand tuples `ANTHROPIC_REASONING_FIELDS`, `OPENAI_COMPATIBLE_CHAT_FIELDS` and `OPENAI_CHAT_FIELDS` are matched to that dist by hand; only the runtime witness catches a new field. | A repo test that resolves each `@scope/pkg@x.y.z` cite under `packages/inference/src` against the installed `package.json` version, in the style of the comment-path cite test. |
| L6 | P3 | `error-classify.ts:121-137` spend codes | `docs/law/openai-api-surface-replies.md:106`, `anthropic-api-surface-replies.md:114` | The law restates the code values, and they have already diverged by one (P3-3). | Make the law row point at `OPENAI_SPEND_CODES` / `ANTHROPIC_SPEND_CODES` as the truth (writing rule: "a list that grows with the code names its tuple"). Keep the sources there. |
| L7 | P3 | `rate-limit-headers.ts:21-22` unit regexes and `:60` guard | `MS_PER` at `:23` | The unit list is spelled three times. Adding `us` to the regex without `MS_PER` makes the guard silently drop the header. | Guard with `Object.hasOwn(MS_PER, unit)` as a type predicate, and build the unit alternation from `Object.keys(MS_PER)`. |
| L8 | P3 | `response-cache.ts:141` `API_BREAKPOINT_TTL` keyed by the literals `"chat-completions" \| "responses"` | `ChatApi` in `@orb/contracts/inference` | A new openai-compat api does not fail `tsc` here. | Key it by the openai-compat api tuple (`Extract<ChatApi, ...>` derived from the wire's api list) with `satisfies Record`. |
| L9 | P3 | `tests/inference/backends/http/retry.test.ts:64-89` asserts 500, 1000 and 8000 | `retry.ts:24-25` `DEFAULT_BASE_MS`, `DEFAULT_MAX_MS` (not exported) | A copied product constant: retuning the backoff fails the test for a reason that is not a defect. | Assert against exported defaults, or pass `baseMs`/`maxMs` explicitly in every case. |

Not hazards (checked): `ANSWERS_AS_GOOGLE`, `WIRE_BUILDERS`, `READERS` in `logprobs.ts`, `SCAFFOLDS`,
`CHAT_REQUEST_WITNESS`, `HISTORY_MESSAGE_WITNESS`, `OWN_DROP_CODES`, `STATES` and `STICKY_KEYS` are all total over
their union through `satisfies` or a mapped type. `cacheDepthCovering` and `rowIndexAtCacheDepth` are imported by
`shape.ts`, `buddy/substrate/context.ts`, `wire-history.ts` and `agent-sdk/turn-input.ts`, so the depth counter has
one home.

## Suspicions (not findings)

- S1: three unbounded `cause` walks. The siblings bound a cycle: `causedProviderError` uses `CAUSE_CHAIN_LIMIT`
  (`error-classify.ts:534`) and `isIdleTrip` uses a seen set. These three do not:
  - `classifyUnreachable` (`error-classify.ts:218`);
  - `rootCauseOf` (`wire/model-listing.ts:107`);
  - the `scrubbedError` recursion (`sanitize.ts:134`).
  Effect proven on a planted input: `providerErrorFromHttp` on a two-link cyclic chain never returned (`timeout 8`,
  exit 124). I found no producer of a cyclic chain, so this stays a suspicion (finding discipline 2).
- S2: `readPagedList` (`wire/list-dial.ts:59-78`) refuses a repeated cursor but has no page ceiling. A server that
  issues fresh cursors forever is bounded only by `dial.signal`. No producer was measured.
- S3: `parseOpenAiSse` parses each `data:` line alone. SSE allows a multi-line `data` event joined by `\n`, and that
  would throw `invalid`. No OpenAI-compatible producer that splits a payload is known.
- S4: `placeExplicitCacheMarkers` keys its patches by `plan.rows` index, and `withMessageOptions` applies them to
  `plan.prompt`. I did not verify the index alignment, which lives outside the chunk (`language-model/prompt.ts`).

## Could not verify

- The `wrapFetch` half of the Fetch row (`language-model/fetch.ts`, `response-map.ts`). It is outside the chunk; I read
  only `cutOffReading`, which is correct.
- `detect.ts:110` and `ollama-native.ts:476` share P2-1's raw throw. `detect.ts` documents the throw as intended. I did
  not trace `ollama-native.ts` to confirm it runs after `boundedSuccess`.
- `docs/law/inference-model-facts-detail.md` and `docs/law/Tier-3b-Providers.md` were not read in full.
- No mutation run (`pnpm test:mutation`): box contention.
