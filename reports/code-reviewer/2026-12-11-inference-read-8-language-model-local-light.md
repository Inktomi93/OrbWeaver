# Inference read 8: `backends/language-model/` and `backends/local-light/`

Verdict: **NOT YET.** I found 2 P2s and no P1:

- On every hosted chat wire, a turn whose stream fold throws mid-stream leaves the provider request open, and the user can no longer cancel it.
- A person's image search runs its text query behind all queued indexing. The law says interactive query embeds take priority.

Both reproduced in probes at HEAD 3be2b845b8. The rest of the chunk is in good shape: the worker lifecycle, the close and settle drain, the transfer-only replies, the stream guards and the cost fold all held up when read and tested. The chunk suites pass: 25 files, 126 tests.

## Scope and method

- I read every file in full: the 8 files under `packages/inference/src/backends/language-model/` and the 14 under `packages/inference/src/backends/local-light/`.
- Law read in full: `.claude/rules/inference.md`, `.claude/rules/embeddings.md`, `docs/law/Knowledge-Cluster.md`, `docs/law/inference-local-servers-detail.md` and `docs/law/ai-sdk-surface.md`.
- From `docs/law/inference-model-facts-detail.md`, I read "What is inference, and what is not" (the goal, standards, boundary and shapes) in full. I outlined the rest.
- The chunk's files cite D39 and D45. Neither ruling is affected.
- Also read: today's lane reports `reports/lanes/2026-12-11-qprio.md` and `reports/lanes/2026-12-11-cn8-notices-and-seed.md`, the 0292 review, and items 5276 and 4230. Their known gaps are not re-reported.
- Survey:
  - `codegraph_callers drainStream`: one production caller, `attempt` in `turn.ts:149`.
  - `codegraph_callers openHostedTurn`: 4 runners. These are openai-compat chat, responses, google and anthropic-messages.
  - `codegraph_callers createScheduledCache`: one caller, `local-light/index.ts:77`.
  - `ast-grep '$R.releaseLock()'` over `packages/inference/src` (287 tracked `.ts` files): 2 hits, `stream.ts:756` and `http/sse.ts:101`. The same scan with `-l tsx` found 0.
- I ran the probes in a detached scratch worktree at HEAD, then deleted them and removed the worktree. Main was never touched.

## Findings

### P2-1: A mid-stream fold failure leaves the provider request open and uncancellable

**Where:**
- `packages/inference/src/backends/language-model/stream.ts:745-757`: `drainStream` releases the reader in `finally` and never cancels it.
- `packages/inference/src/backends/language-model/turn.ts:133-170`: `attempt` calls `idle.dispose()` in `finally`. That clears the timer and detaches the caller's signal (`http/idle-timeout.ts:56-61`). Nothing aborts the send's signal.

**Clause:** the brief's abort-propagation axis. `fetch.ts:193-196` already records that `drainStream` "releases without cancelling", but no ruling states that a failed turn may keep its request open.

**Producer:**
- `@ai-sdk/openai-compatible@3.0.100` emits an `error` part for a chunk that fails to parse. The same happens for an in-chunk `error` object (`dist/index.js` `!chunk.success` arm). It then returns and keeps the stream open.
- `applyControlPart` throws on that part (`stream.ts:583-587`).
- Any wire callback that throws (`onRaw`, `onDelta`) takes the same exit.

**Failure scenario:** a vendor sends one malformed SSE chunk partway through a reply.
- The turn fails.
- The HTTP body is never cancelled and the fetch signal never aborts.
- A later Stop from the user reaches nothing, because the caller's signal was detached.
- The vendor keeps generating into a stalled socket until it finishes. A vendor that stops billing on disconnect never sees one.
- If the error part comes before the first delta, it is a retryable `server` failure (`frameFailure`). `runWithPreCommitRetry` then dials a second request while the first is still open.

**Probe (end to end):** a scratch `*.int.test.ts` drove `root.app.runtime.executor.runChatTurn` on the custom openai-compatible row, using `createRuntimeRoot` from `tests/inference/roles/runtime.fixtures.ts`. The scripted `providerFetch` body streamed one good chunk, then `data: {this is not json}`, then more chunks, and never closed. Result:
- The turn rejected with a `ProviderError` (`kind: "invalid"`).
- `sends: 1`, body `cancel()` called: `false`, fetch `init.signal.aborted`: `false`.
- After that the test aborted the caller's controller; the fetch signal was still `false`.

A second scratch unit probe showed the same at the fold: `drainStream` rejected, the stream was unlocked, and the source's `cancel` never ran.

**Class:** `http/sse.ts:101` (`parseOpenAiSse`) has the same release-without-cancel shape on an early `return` or a throw. It is outside this chunk and I did not probe it.

**Fix shape:**
- `drainStream` cancels the reader when the fold throws (`reader.cancel(error)` before release).
- Or `attempt` aborts the send's controller on any failure before it disposes.

The second covers the callback paths too. Red test: the probe above, asserting the request is aborted.

### P2-2: A person's image search runs its text query behind all queued indexing

**Where:**
- `packages/inference/src/backends/local-light/scheduled-cache.ts:223`: `embedClipTexts` hard-codes `isQuery: false`.
- `packages/inference/src/contract/runtime.ts:110`: `LocalLightModelCache.embedClipTexts` takes no `inputType`, so no caller can mark a query.
- `packages/inference/src/backends/local-light/tasks.ts:275-293`: `embedTextSide` cannot pass one either.

**Clause:** `docs/law/Knowledge-Cluster.md:81`: "Interactive query embeds take priority over indexing embeds … so a query never waits for an indexing call."

**Producer:**
- `packages/server/src/domain/search/verbs/images.ts:101-107` embeds the person's query with `imageEmbed({ kind: "text", input: query, instruction })` when `space.via === "imageEmbed"`.
- `packages/server/src/domain/search/persistence/space.ts:96-114` calls that "the ordinary arm".

**Failure scenario:** while image or card indexing is queued, a person searches images by text.
- The query embed is queued on the shared worker's background queue, behind every indexing batch already queued, not just the active call.
- It never uses the dedicated query worker, although that worker holds the same jina-clip encoder.
- The lane's measurements for the shared worker put a single query behind active indexing at 8-23 s. Here every queued batch adds to that.

**Probe:** a scratch unit test drove `createScheduledCache` over a scripted inner cache whose calls hold until released. It queued `embedTexts` document ×3, then `embedClipTexts(["image query"])`, then `embedTexts(["text query"], "query")`. Execution order:

`index-1, text query, index-2, index-3, image query`

The text query jumped the queue and the image query ran last.

**Not 5276:** that item covers only crash recovery, F1-F7. This is a separate gap.

**Fix shape:** carry `inputType` on `embedClipTexts` through `LocalLightModelCache`, `tasks.ts` (`ImageEmbedRequest` already carries the person's intent through `images.ts`) and the scheduler's `isQuery`. Then route clip-text queries to the query lane, since it holds the same encoder.

### P3-1: The citation span keys are spelled twice

- **Writer:** `packages/inference/src/backends/openai-compat/router-frames.ts:165-167` writes the literal keys `startIndex`, `endIndex` and `content`.
- **Reader:** `packages/inference/src/backends/language-model/stream.ts:64-66` declares its own copies of the same strings.
- **Clause:** `docs/law/inference-model-facts-detail.md` standard 8, "A key is spelled once … every writer and reader imports it."
- **Failure:** renaming either side drops every OpenRouter citation span to `arrival` placement, and nothing fails. The fix is in the lockstep table below.

### P3-2: An SDK error is matched by its `name` string

- **Where:** `stream.ts:55-59` reads `error.name === "AI_InvalidResponseDataError"`. `@ai-sdk/provider` exports `InvalidResponseDataError.isInstance`.
- **Clause:** ai-sdk-surface adoptions 7 and 10 use the SDK's `isInstance` predicates. Standard 8 forbids narrowing by `name` for the package's own errors, and the same reasoning applies here.
- **Note:** the message-text match stays, because it is pinned by `tests/inference/conformance/streaming-completion.suite.int.test.ts`. That is documented intent.

### P3-3: Stale comments

- **`model-cache.ts:326-329`** says the `cause` "stays attached so an err-serializing logger further up loses nothing either".
  - This module now runs only in the worker.
  - `toWorkerFailure` (`worker-cache.ts:46-51`) sends `carried()` plus the message and drops `cause`.
  - `fromWorkerFailure` (`worker-cache.ts:53-55`) rebuilds the error without one.
  - Above the worker, the cause is gone. The worker-side log line is still the operator's evidence.
- **`model-cache.ts:4-6`** says "This module runs inside the local-light worker". But `tasks.ts:23` imports `throwIfAborted` from it on the server thread, so the host evaluates the module too. Only the transformers import stays dynamic.
- **`language-model/contract.ts:85-87`** says "the anthropic wire forwards `clearAt`/`effort`". `rowOptionsFor` (`anthropic-messages/chat.ts:91-108`) forwards `clearAt` only.

### P3-4: `throwIfAborted` duplicates an existing abort check

- **Where:** `model-cache.ts:76-86` (`throwIfAborted`, `abortedError`) re-spells `requireActiveSignal` (`packages/inference/src/contract/abort-wait.ts`). Both are an "already aborted, throw a typed `aborted` error" check; only the message differs.
- **Placement:** it also sits in the worker module, which only the host uses.
- **Clause:** AGENTS.md "One home per concept".
- **Fix:** let `requireActiveSignal` take the message, as `abortableWait` already does, and delete the copy.

## Lockstep hazards

Each row lists both sides, what drifts and what breaks, and the fix class:

- **(a)** a type change: `tsc` refuses the drift.
- **(b)** an existing lint or depcruise rule, extended.
- **(c)** a new rule.
- **(d)** only a test can hold it.

Each is graded by its harm.

| # | Grade | Side A | Side B | What drifts, what breaks | Class | The fix |
| - | - | - | - | - | - | - |
| H1 | P3 | `packages/inference/src/backends/openai-compat/router-frames.ts:165-167` writes the literal keys `startIndex`, `endIndex`, `content` | `packages/inference/src/backends/language-model/stream.ts:64-66` declares its own copies | A rename on one side silently drops every OpenRouter citation span to arrival placement | (a) | Add one `ROUTER_CITATION_KEY` member map in `packages/inference/src/contract/wire-vocabulary.ts`, beside `PART_PROVENANCE_KEY`. Both files import it, and the writer's bag is `satisfies Partial<Record<RouterCitationKey, string \| number>>`. Not (b): `orb/vocabulary-literal` (`tooling/src/eslint/vocabulary-literal.ts:5-9`) lets object-literal property keys pass, so it cannot see the writer side |
| H2 | P3 | `packages/inference/src/backends/language-model/result.ts:158` `adjustedKnobOf(warning.feature)` matches by name | SDK warning `feature` strings, e.g. `@ai-sdk/openai@4.0.99` Responses warns `"stopSequences"` while our knob is `stop` (`packages/contracts/src/chat/adjusted-knobs.ts:48`) | A setting the SDK drops keeps its knob in `log.sampling` `applied`, and its warning carries no `knob`. Latent today: the funnel drops `stop` before Responses (`packages/contracts/src/inference/features.ts:248-256`) | (a) + (d) | (a) A total `SDK_SETTING_KNOB` table `as const satisfies Record<SdkSamplerOption, AdjustedKnob>`. `SdkSamplerOption` is `keyof Pick<LanguageModelV4CallOptions, "temperature" \| "topP" \| "topK" \| "frequencyPenalty" \| "presencePenalty" \| "seed" \| "stopSequences" \| "maxOutputTokens">`, and `adjustedKnobOf` gives way to a lookup in it. (d) A feature string outside the call options stays open text: add one case to `tests/inference/conformance/stated-asks-never-silent.int.test.ts` per SDK that emits a setting warning |
| H3 | P3 | `packages/inference/src/backends/language-model/result.ts:221` `DROPPED_SAMPLING_CODES` | `result.ts:234` `appliedSampling` re-lists two of its codes inline | A new drop code that carries a knob lands in `dropped` and stays in `applied` | (a) | Read from the one home: `DROPPED_SAMPLING_CODES.has(warning.code)` in `appliedSampling` |
| H4 | P3 | `packages/inference/src/backends/language-model/result.ts:137` `TOOL_FEATURE_PREFIXES` | `@ai-sdk/anthropic@4.0.115` warning strings `tool ${name}`, `provider-defined tool ${id}`, `strict` | An SDK rewording turns a tool warning into `sdk_unsupported_setting`. Only `stated-asks-never-silent.int.test.ts:102-106` observes the code, and only on the routes it drives | (d) | The SDK types `feature` as `string`, so no type can hold it. Add one case per prefix in `tests/inference/conformance/stated-asks-never-silent.int.test.ts`, each driving the real Anthropic SDK to emit that warning and asserting `sdk_unsupported_tool` |
| H5 | P3 | `packages/inference/src/backends/language-model/stream.ts:55-58` `error.name === "AI_InvalidResponseDataError"` | `@ai-sdk/provider` `InvalidResponseDataError` | A renamed or re-prefixed error class leaves the cut floored to `unknown`. The message half is already pinned by `tests/inference/conformance/streaming-completion.suite.int.test.ts` | (a) | Import the class from its one home and use `InvalidResponseDataError.isInstance(error)`. The same pattern repeats elsewhere: see "Repeated hazards", R1 |
| H6 | P3 | `packages/inference/src/backends/local-light/model-cache.ts:168` `TRANSFORMERS_LOADER_FRAMES` | the `@huggingface/transformers@4.3.1` function names (all three present today in `dist/transformers.node.mjs`), and `tests/server/domain/connection/local-light-detached-load.int.test.ts:24`, which copies `getModelFile` into its fixture stack | An upstream rename makes the escape guard miss, so the load hangs or the worker crashes. The test stays green because it scripts the old name | (a) + (d) | (a) Export `TRANSFORMERS_LOADER_FRAMES` from `packages/inference/src/backends/local-light/local-light-copy.ts` (zero-import, already a test reach) and build the fixture stack from it. (d) A unit test that reads the resolved transformers dist and asserts each name is still a declared function, so a bump fails there |
| H7 | P3 | `packages/inference/src/backends/local-light/index.ts:26` `LOADED_MARKER_PREFIX` | `scripts/measure-local-light-query.ts:40` `LOADED_RECORD_PREFIX` | A rename makes the measurement harness see every cache as cold. Dev tooling only | (a) | Move the prefix to `local-light-copy.ts`, export it, and import it in both `index.ts` and the script |
| H8 | P3 | `docs/law/Knowledge-Cluster.md:81` "a query never waits for an indexing call" | `packages/inference/src/backends/local-light/scheduled-cache.ts:196,223` | The law promises more than the code does (P2-2; 5276 F2) | (a) + (d) | (a) Give `LocalLightModelCache.embedClipTexts` the `inputType` parameter `embedTexts` has (`packages/inference/src/contract/runtime.ts:104`), so the scheduler cannot leave the slot unfilled. (d) The P2-2 order probe becomes a case in `tests/inference/backends/local-light/model-cache-kernel.int.test.ts` |

## Repeated hazards: rule candidates

- **R1: an error matched by its `name` string.** Three sites in `packages/inference/src`:
  - `packages/inference/src/backends/language-model/stream.ts:58`
  - `packages/inference/src/backends/agent-sdk/wire-read.ts:275` (`error.name === "AbortError"` beside an `instanceof`)
  - `packages/inference/src/backends/http/error-classify.ts:423` (passes `error.name` into `classifyTransportName`). The syntax selector below would miss this site, because it never compares `.name` directly. Catching it needs a type-aware rule that follows an `Error.name` read into a string comparison.

  Standard 8 in `docs/law/inference-model-facts-detail.md` states the rule and names no checker. Candidate **(c)**: a `no-restricted-syntax` entry for `packages/inference/src/**`, matching `BinaryExpression[operator=/^[!=]==?$/] > MemberExpression.left[property.name="name"]`, with the reason "use `instanceof` or the SDK's `isInstance`". It would join the existing composed inference block. A site whose name check is real, such as a `DOMException` abort, keeps it with a line reason. I did not adjudicate the two sites outside my chunk.
- **R2: a vendor or library string matched by its literal text.** H2, H4, H5 and H6, plus the sentinel message at `stream.ts:50`, are the same kind: our code matches a string an installed dependency emits. No type reaches it, so the class needs **(d)** dist pin tests. Candidate convention:
  - Each such literal lives in a constant whose comment names its package (the `@pkg@version` stamp that `docs/law/ai-sdk-surface.md` "How code cites the SDK dists" already asks for).
  - One `tests/inference/` suite reads the resolved dist of each package and asserts every pinned literal is still emitted there.

  A rule (c) can then refuse an inline string compared with `error.message`, a `feature` or a `stack`.
- **R3: a test or script copies a production literal instead of importing it.** H6 (`getModelFile`), H7 (`.orb-loaded-`), and 5276 F7 from today's 0292 review (a copied log message). Checklist step 10 in `.claude/rules/test-authoring.md` states the rule and names no checker. The (a) fix is the same each time: export from the zero-import copy module and import it.

## Enforce now

The (a) and (b) fixes, in build order:

1. H1: one `ROUTER_CITATION_KEY` home, imported by `router-frames.ts` and `stream.ts`, with the writer bag `satisfies`.
2. H3: `appliedSampling` reads `DROPPED_SAMPLING_CODES`.
3. H5: `InvalidResponseDataError.isInstance` in `stream.ts`.
4. H2(a): the total `SDK_SETTING_KNOB` table over the SDK sampler call options, which replaces `adjustedKnobOf` on the warning path.
5. H6(a): `TRANSFORMERS_LOADER_FRAMES` exported from `local-light-copy.ts` and imported by the detached-load fixture.
6. H7: `LOADED_MARKER_PREFIX` exported from `local-light-copy.ts`, imported by `index.ts` and the measurement script.
7. H8(a): `inputType` on `LocalLightModelCache.embedClipTexts`, the P2-2 fix.

No hazard here is a (b): the one candidate, `orb/vocabulary-literal`, cannot see object-literal keys (H1). New-rule candidates: R1 (c), and R2's dist-pin suite plus its literal-compare rule. Test-only: H4, and the (d) halves of H2, H6 and H8.

Checked and not hazards: `PART_ROLE` (`satisfies Record`), `trackChannel`/`applyContentPart`/`applyControlPart`/`foldPart` (all `assertNever`), `TASK_REPLY_LIMIT` (`satisfies Record<Task, number>`), the worker options copy (`Required<LocalLightWorkerOptions>`, `worker-cache.ts:102-110`), `run` in `model-worker.ts` (a `never` default), `everyMember<DeviceType>()(LOCAL_LIGHT_DEVICES)`, `LOCAL_LIGHT_MAX_PENDING` (one home, two readers), and the local-light copy constants (each imported by its suite, as the depcruise note at `.dependency-cruiser.ts:992-993` claims; I verified each import).

## What held

- **Worker lifecycle:**
  - Each role starts on its first call.
  - `lose` settles pending calls once (the `ended` flag).
  - `close` posts `close`, waits a bounded time and never calls `terminate()`. `onnxruntime-node@1.30.0` `run` and session creation are synchronous inside `setImmediate` (`dist/backend.js:113-144`), so the worker reads the close message only between native calls. The comment at `model-worker.ts:95` holds.
  - `settle` refs and joins every worker ever started.
  - The kernel suite covers worker loss, settle and the close deadline.
- **Memory accounting:**
  - Replies transfer whole buffers only.
  - The idle GC timer arms only at zero in flight.
  - The memo cap is 4 per slot per worker.
  - The query worker's cost is stated in the header with the owner ruling.
- **Stream assembly:**
  - The missing or synthesized finish, an unfinished channel and an unfinished tool input each fail closed.
  - A `length` finish is exempt by design and documented.
  - `@ai-sdk/openai-compatible` reuses the ids `txt-0` and `reasoning-0` across interleaved blocks. That merges blocks in the fold, but no consumer reads a signature, citation or provenance from that SDK, so it is harmless today.
- **Type escapes:** the only three casts are the `UNSAFE_CAST_HOMES` worker-message casts, each documented.
- **Dead exports:** none. Every export has an outside importer, or is a registered test-only export (`.dependency-cruiser.ts:1010-1011`).

## Suspicions (not findings)

- **Aborted local-light calls still run (code read, effect unproven).** `abortableWait` stops the wait only. A queued call keeps its `pending` slot and still runs when its turn comes (`scheduled-cache.ts:103-128`), so a burst of abandoned searches occupies the queue. Related: 4230, "ready takes no abort signal".
- **A full queue can be recorded as a failed load (unprobed).** A first load refused by `admit` with a full queue (`scheduled-cache.ts:180-181`) is recorded by readiness as a `failed` load (`readiness.ts:35-41`). The next search would answer `failed` until a model call meets that error.
- **Rerank has no priority.** A person's search with rerank runs `scorePairs` on the shared background queue, behind indexing (`scheduled-cache.ts:225`). The law names only query embeds, so this is a question for the owner.
- **Late loader escapes are dropped silently.** The escape guard (`model-cache.ts:185-191`) ignores an escape that arrives with no load in flight. Per-lane serialization makes it hard to reach.
- **Tool calls hide the finish reason.** `toChatResult` reports `finishReason: "tool"` whenever calls exist (`result.ts:375`), even under a `length` or content-filter finish. Its comment documents this as intent.

## Could not verify

- **Billing effect of P2-1 is unmeasured.** I did not check whether a live vendor keeps generating, or keeps billing, when a stalled socket is left open. The probe shows the request is never cancelled; the cost to the user is inferred.
- **P2-2 wall-clock delay is unmeasured.** The probe proves the queue order only. The 8-23 s figure is the lane's shared-worker measurement, not a measurement of this path.
- **`http/sse.ts:101` is unprobed.** It is outside this chunk.
- **The full model-facts law and the ADRs the chunk cites were not read end to end.** Of `docs/law/inference-model-facts-detail.md`, I read only the "What is inference" section in full and outlined the rest. I did not open D39 or D45.

## Commands

- `pnpm test tests/inference/backends/language-model tests/inference/backends/local-light` (scratch worktree at HEAD): 25 files, 126 tests passed.
- The 4 scratch probe files were deleted before the suite run, and the worktree was removed afterwards. The scratch-worktree runs and the expected results:
  - Probe 1, the fold leaves the source uncancelled: passed as expected.
  - Probe 2, `dispose` detaches the caller's abort: passed as expected.
  - Probe 3, the end-to-end dangling request: the asserted kind was `unknown`, actual `invalid`. The cancel and abort state matched as expected.
  - Probe 4, the clip-query order: passed as expected.
- `pnpm doc search`: no item for "cancel stream", "drainStream", "releaseLock", "embedClipTexts", "image search query worker", "clip text query", "dangling request", "stopSequences" or "InvalidResponseDataError". "rerank priority" returned 4230 and 5276; neither covers these findings.
