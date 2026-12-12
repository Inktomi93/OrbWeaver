# Inference whole-package read, chunk 2: `packages/inference/src/backends/openai-compat/`

Reviewer: code-reviewer, fresh context. Tree: main at `3be2b845b8`; main moved to `d907c32e1e` during the read (a release merge that touches no file in this chunk or in `packages/kit/src/phrase-ban/`). Probes ran in a detached worktree at `d907c32e1e` under the session scratchpad. The worktree was removed, and main's `git status` was clean before and after.

## Verdict: NOT YET

Two P2 secret leaks hold this chunk back. Both were reproduced through the composed runtime root:

- F1: a `/responses` stream frame that the dialect refuses quotes up to 200 characters of the server's payload into the turn error. A key the server echoes there reaches the caller unscrubbed.
- F2: a credential the user puts in a connection header is shown in clear when the header's name falls outside the name regex. Examples are `X-Auth-Key`, `Ocp-Apim-Subscription-Key` and `X-Custom-Auth`. The "Test endpoint" inspector shows it in both the request headers and the echoed reply.

The native phrase ban is sound. I found no P1 and no P2 in the hold-back, the retry caps (`NATIVE_BAN_LIMITS`), the stop-string seam or the tools pass-through. The one defect there is a reporting gap (F3, P3). Everything else is P3 or a lockstep hazard.

## What I read

- Every file under `packages/inference/src/backends/openai-compat/`, all 27, in full, headers included. I also read `packages/kit/src/phrase-ban/index.ts` in full, because the native ban's behaviour depends on it.
- Law, in full:
  - `.claude/rules/inference.md`;
  - `docs/law/inference-model-facts-detail.md`;
  - `docs/law/inference-local-servers-detail.md`;
  - `docs/law/Tier-3b-Providers.md` (§10.14 and §11.14 included);
  - `docs/law/openai-api-surface.md`;
  - D358, D359 and D374.
- Partly read: I did not read `openai-api-surface-replies.md`, `openrouter-api-surface.md`, `nanogpt-api-surface.md`, `deepseek-api-surface.md`, `literouter-api-surface.md` or `ai-sdk-surface.md` end to end. I searched each one for every vendor field and string this chunk names: `dropped_sampler_parameters` and `effective_sampler_parameters`, the LiteRouter notice and its cap words, `Reasoning is mandatory`, `response.reasoning_text.*`, the Responses route's samplers and the `response.debug` frame. Those sections I read in context.
- Prior verdicts: `reports/code-reviewer/2026-12-10-inference-full-read-verdicts.md` and `2026-12-11-wl3-lt5-review.md`, to avoid re-raising settled drafts. Item B of the 12-10 read (the response map drops model, fingerprint and cache detail) is now fixed: `response-map.ts:124-139` carries all three.

## Checks run

| Command | Result |
| - | - |
| `pnpm test tests/inference/backends/openai-compat/ tests/kit/phrase-ban` (worktree, after probes deleted) | 49 files, 446 tests passed |
| Probe `zz-rv2-ban-probe.int.test.ts` (the full native-ban suite plus one case) | 20 shipped cases green; the probe case red, see F3 |
| Probe `zz-rv2-inspect-echo.int.test.ts`, round 1 (key echoed plain, `\u`-escaped, as raw text, and across the 4000-character preview bound) | The key never appears in the inspection: the scrub of the key holds in every spelling. Every case failed on the custom header, see F2 |
| Probe `zz-rv2-inspect-echo.int.test.ts`, round 2 (an echoing endpoint, one credential header per case) | `X-Api-Key` (control) is masked. `X-Auth-Key`, `Ocp-Apim-Subscription-Key` and `X-Custom-Auth` show in clear, see F2 |
| Probe `zz-rv2-frame-echo.int.test.ts` (a `/responses` stream whose frame echoes `RUNTIME_KEY`) | 2 of 3 cases leak the key in the `runChatTurn` rejection, see F1 |
| `pnpm doc search` for each finding (secret header, custom header, credential header, inspector echo, tokensOut reasoning, aborted attempt, phrase ban, native ban, imageEmbedApi, rerank request shape, reachability probe cache, Partial Record, word cuts, responses frame, chat template roles) | No existing item covers any finding |
| `codegraph_callers` on `withNativePhraseBan`, `responsesFrameStream` and `redactHeaders`; `rg` sweeps for the exports in `index.ts` and for name comparisons in the chunk; `ast-grep '$A === $B'` over the chunk (309 matches, each read) | The blast radius is noted under each finding |

## Findings

### F1 (P2): a refused `/responses` frame carries an echoed key into the turn error, unscrubbed

- **Where:**
  - `packages/inference/src/backends/openai-compat/responses-dialect.ts:164-166` (`truncatePayload`).
  - `:186-192` (`refuseFrame`).
  - `:239` and `:243` quote the payload.
  - `server-refusals.ts:188-190`: `turnFailureClassifier` passes a `ProviderError` through as it is, so the classifier's scrub never sees this message.
- **Law:**
  - `docs/law/Tier-3b-Providers.md` §10.14: "Secret text is scrubbed in every spelling".
  - `.claude/rules/inference.md`: scrub a response from a user-controlled endpoint.
- **Producer:**
  - `responsesFrameStream` is installed on every `/responses` route (`model.ts:367`).
  - The thrown `ProviderError` comes from inside `wrapFetch`'s `translateResponse`, where no scrub set is in reach.
- **Repro:** a DeepSeek `api: "responses"` connection; the server answers `data: "upstream echo Bearer synthetic-runtime-fixture-key"`. `root.app.runtime.executor.runChatTurn` rejects with the message `the openai-compat /responses wire received a data frame that is not a JSON object ("upstream echo Bearer synthetic-runtime-fixture-key"), …`. The `data: {"echo":"key=…"}` case (no string `type`) leaks the same way. The third case, a raw-reasoning frame on a guard row, quotes no payload and stays clean.
- **Failure scenario:** a misbehaving or debugging proxy in front of a Responses server (a Custom row, or vLLM's `/responses`) echoes the request headers in a malformed frame. The user's key is then in the chat error and in every log line that records the error.
- **Class:** I swept every `ProviderError` the chunk builds from server bytes. `ollama-native.ts` `failedResponse` hands the error body to the SDK's error path, which the classifier scrubs. Its `parseLine` messages quote nothing. `response-map.ts` throws `notJsonReply`, which quotes nothing. `refuseFrame` is the only instance in this chunk.
- **Fix:** do one of the following:
  - drop the payload preview from `refuseFrame`; the wire capture already keeps the bytes;
  - or pass the call's scrub set into `responsesFrameStream(mode, secrets)` and run the preview through `scrubbedText`.
- **Test:** the second option needs an echoing-frame case in `responses-turn.int.test.ts`.

### F2 (P2): a credential header named outside `SECRET_HEADER_RE` is shown and echoed in clear

- **Where:**
  - The display door: `diagnostics.ts:115-121` (`inspectionRequest` → `redactHeaders`) and `:215-227` (`bodyPreview`).
  - The cause is one regex in the transport floor, another chunk's file: `packages/inference/src/backends/http/secret-scrub.ts:7` `/authorization|api[-_]?key|token|secret/i`. Both `redactHeaders` (`:22-29`) and `secretHeaderValues` (`:34-45`) use it, and `secretHeaderValues` feeds `resolvedScrubSet` (`http/sanitize.ts:159`).
- **Law:**
  - `.claude/rules/inference.md`, the `diagnostics.ts` line.
  - Tier-3b §10.14.
  - The file's own stated rule: a header "whose NAME hints at a key/token/secret" (`secret-scrub.ts:31-33`), and "A custom auth header defines the value's secret semantics" (`:53`).
- **Why this is not documented intent:** the regex misses names that clearly hint at a key: bare `auth`, any `*-key` without `api`, and `subscription-key`. So it falls short of the documented rule.
- **Producer:** `transport.headers` on any `auth: endpoint` row (Tier-3b §10.10: the user supplies the connection's headers). Azure API Management's `Ocp-Apim-Subscription-Key` and Cloudflare's `X-Auth-Key` are real credential headers a user would declare.
- **Repro:** a Custom row with `transport.headers: { "X-Auth-Key": "hdr-secret-value-987654321" }` and an endpoint that echoes the request headers. The inspection shows `"x-auth-key":"hdr-secret-value-987654321"` in `request.headers` and the value again in `response.bodyPreview`. The `X-Api-Key` control is masked in both places.
- **Scope of the effect:**
  - Proven: the inspector, which the connection owner reads. Its output is what users paste into bug reports.
  - Code confirmed, effect unproven: the same scrub set guards every provider error message and the wire capture, so an echoing endpoint's error text carries the value too.
- **Fix:**
  - Treat every value in the user-authored `transport.headers` as credential material for the scrub set and for display masking. The header set is the user's own declaration, and `Content-Type`-style values do not collide with anything worth showing.
  - Or widen the name signal to `auth|key|token|secret|password|credential|cookie`.
  - Either fix needs an echoing-endpoint case per name in `endpoint-inspection.int.test.ts`.
- **Missing test:** no test drives the inspector against an endpoint that echoes its input, which the inference rule asks for. `endpoint-inspection.int.test.ts` has 4 cases and none echoes. The escaped-key coverage lives in `tests/inference/backends/http/escaped-key-echo.int.test.ts`, not through this door.

### F3 (P3): a cut first attempt's reasoning is missing from `tokensOut`

- **Where:**
  - `phrase-ban.ts:436-445`: `#countCut` counts `seen.generated`, which is text only.
  - `:412` adds that count.
  - `:389-394`: the reasoning deltas are kept in `firstShown`, never counted.
- **Law:** the file's own header ruling (`phrase-ban.ts:17-18`): "The turn's `tokensOut` reports every token the server generated, an aborted attempt's counted on the tokenizer too". D358 consequences agree: "the reported output counts every generated token".
- **Repro:**
  - Setup: the native-ban suite's `runTurn` with `reasons: true`. The first attempt streams 9 toy tokens of reasoning, then "She smiled. A testament to love." and is cut. The step answers 1 token, the rest 2.
  - Expected `tokensOut`: 18, which is the cut text, plus 1, plus 2, plus 9.
  - Actual: 9 (the log line `PROBE tokensOut 9 textOnly 9 reasoningTokens 9`).
- **Failure scenario:** on a thinking model with the native ban on, every turn whose first attempt is cut under-reports its output by the whole first reasoning block. Stats and the per-message token readout are wrong. Spend is not affected, because the ban runs only on unmetered rows.
- **Fix:** count `firstShown.reasoning` with the cut text in `#countCut` for the first attempt. Add a red-first case beside "the cap counts the reply the reader gets…" in `native-phrase-ban.int.test.ts`.

### F4 (P3): an unknown rerank server is given vLLM's request shape

- **Where:** `rerank.ts:219`, `connection.features.rerankRequest ?? RERANK_REQUEST.scoreParams`.
- **Law:**
  - `inference-model-facts-detail.md` standard 3: "An unknown server gets the protocol standard, never one server's defaults".
  - Standard 9: "No silent default".
  - `packages/contracts/src/inference/features.ts:441-443` names `score-params` as "vLLM's".
- **Producer:** any row that states a `rerankPath` and no `rerankRequest`. The Custom row is one. So are three built-in rows at `builtin-providers.ts:295`, `:492` and `:692`; I did not check which providers those lines belong to.
- **Effect:**
  - For a text-only pass, the shape equals the common `{query, documents}` form.
  - For a row that declares image input, or `instructionAware`, the request carries vLLM's ScoreParam content arrays or its `instruction` field, with no warning.
- **Fix:** make `rerankRequest` required wherever `rerankPath` is stated, so the feature schema refuses a path with no shape. Otherwise refuse a turn whose row states no shape, as `image-embed.ts:216-218` already does for `imageEmbedApi`.

### F5 (P3): the reachability probe shares one verdict across every credential for a URL

- **Where:**
  - `reachability.ts:149-171`: `cache` and `inFlight` are keyed by `target.baseUrl` alone.
  - `probeOnce` reads with the first caller's key and headers, and a 401 reads `down` (`:92-99`).
- **Producer:** two connections to one server with different keys, or one with a stale key.
- **Effect:** for `PROBE_TTL_MS`, a connection with a wrong key marks the server `down` (`endpoint-unreachable`) for every other connection to that URL. A good key's `up` likewise hides a refused one.
- **Status:** code confirmed, effect unproven. The reachability read is advisory and never authorizes a request, so this is P3.
- **Fix:** key the cache by base URL plus credential identity. Or read the model list unauthenticated for `up | down` and leave key judgement to the probe.

## Lockstep hazards

Each one is something `tsc`, lint or depcruise cannot see today, with the place it drifts and a mechanical fix. Each is graded by harm.

| # | Sides | What drifts, and what breaks | Mechanical fix | Grade |
| - | - | - | - | - |
| L1 | `phrase-ban.ts:178` `CAP_REASONS: Partial<Record<PhraseKeepReason, …>>` ↔ `packages/kit/src/phrase-ban/index.ts:43` `PHRASE_KEEP_REASONS` | A new keep reason (say a third cap) keeps a phrase with no `sampling_knob_dropped` and no room notice. It also breaches standard 1 ("A `Partial<Record>` is not a total table") | `as const satisfies Record<PhraseKeepReason, { cause; why } \| null>`, with `released` and `soft-once` set to `null` | P3 |
| L2 | `phrase-ban.ts:389` `if (delta.kind !== "text")` ↔ `packages/contracts/src/inference/model-delta.ts:7` `MODEL_DELTA_KINDS` | A third delta kind is read as reasoning: streamed to the reader on the first attempt, folded into `result.reasoning` and counted against the cap | A `switch (delta.kind)` ending in `assertNever` | P3 |
| L3 | `image-embed.ts:221` and `:239` (`route === "embedding-items"`, `route === "vllm-messages"`) ↔ `packages/contracts/src/inference/features.ts:453` `IMAGE_EMBED_APIS` | A third image-embed route falls into whichever `else` the ternary leaves and is sent the wrong body. This is standard 1's "an `else` that absorbs the next member" | A total `Record<ImageEmbedApi, (…) => Body>` like `RERANK_BODIES` (`rerank.ts:180`) | P3 |
| L4 | `responses-dialect.ts:59-97` `RESPONSES_FRAME_KINDS` (the "forwarded" members) ↔ `@ai-sdk/openai` 4.0.130 `dist/index.js:6415` `openaiResponsesModeledChunkTypes` | Today the two sets match exactly. After an SDK bump: a type the SDK stops modelling is marked `forwarded` and dropped by the catch-all with no witness; a type it starts modelling is witnessed as unmodelled on every turn | The SDK does not export the set from its types. Add a repo test that loads the pinned dist set and asserts equality with the forwarded members, so a version bump goes red | P3 |
| L5 | `raw-tap.ts:156-178` `RESPONSES_ITEM_KINDS` ↔ the same dist `:6445` `openaiResponsesModeledOutputItemTypes` | Same as L4 for output item types. The two sets match today | The same pinned-dist equality test | P3 |
| L6 | `raw-tap.ts:110-152` delta-handling tables (`forwarded` and `witnessed` verdicts per SDK package) ↔ the chunk schemas of `@ai-sdk/openai` and `@ai-sdk/openai-compatible` | A key the SDK stops reading stays `forwarded` and its content is lost with no witness | A per-package test that streams each `forwarded` key through the real SDK model and asserts it surfaces | P3 |
| L7 | `embed.ts:191` writes `providerOptions[providerId]` (raw) ↔ `model.ts:119-125` writes chat options under the camel key; SDK `@ai-sdk/openai-compatible` 3.0.100 `dist/index.js:1395-1416` reads the embedding options under the raw name only and warns `deprecated` for a hyphenated id | Two spellings of one key, each matched to the SDK by hand. Every embed on `custom-openai` or `lm-studio` already gets an SDK `deprecated` warning, which is discarded. If the SDK moves the embedding model to camel only, `dimensions` stops riding. An MRL model then returns its native width, which `fitToDim` cuts | Pass the width as the V4 call option `doEmbed({ dimensions })`, which the SDK reads as the fallback, and drop the `providerOptions` key | P3 |
| L8 | `router-frames.ts:40-43` `SIGNING_FORMATS` and the default format ↔ OpenRouter's `reasoning_details` format vocabulary (`docs/law/openrouter-api-surface.md`) | A new signing format replays an unsigned text detail, which the upstream refuses | Move the format list to a contracts tuple with a total `Record<Format, "signs" \| "unsigned">`, so a format the router reports that is not in the tuple is witnessed | P3 |
| L9 | `server-refusals.ts:92` `literouter-reasoning-cap` words ↔ no law doc. The string is recorded only in `docs/law/model-matrix-open-families-2.md` and a test literal (`server-refusals.int.test.ts:104`) | A vendor fact with no home in `docs/law/literouter-api-surface.md`, so a re-probe of that doc cannot see it changed | Record the 502 body in the LiteRouter surface doc's probe log and cite it from the comment, as `:25-28` does for the notice | P3 |
| L10 | `ollama-native.ts:40-50` `DROPPED_KEYS` ↔ the body keys `@ai-sdk/openai-compatible` writes | A new SDK body key reaches `/api/chat` as an unknown top-level key. Ollama ignores unknown keys, so the effect is cosmetic | Derive the list from a tuple of the compatible body keys the shaper knows, and witness any other key | P3 (cosmetic) |
| L11 | `diagnostics.ts:39-41` and `:149-164` (`PING_MAX_TOKENS = 16`) ↔ `docs/law/openai-api-surface.md:103` and `:161` (the probe facts that 16 answers a ping, and that Responses' minimum is 16) | A number pinned by a probe; a vendor change moves it | A test already covers the 400-on-small-cap shape (`endpoint-inspection.int.test.ts:110-134`); nothing more needed | none |

I checked and found no hazard in:

- `CONTINUING_PREFILLS` (`phrase-ban.ts:60`), `TOKENIZE_SPECS`, `PHRASE_VERDICTS` and `SEQUENCE_REASONS` (total by keys), `TRANSPORTS`, `NATIVE_CHAT_TRANSPORTS`, `CHAT_RUNNERS`, `SPELLED_REFUSALS`, `CREDITS_READERS`, `RERANK_BODIES` and `RESPONSES_FRAME_HANDLING`: each is a total `Record` checked by `tsc`.
- `NATIVE_BAN_LIMITS`: it has one home (`packages/contracts/src/word-lists/index.ts:32`), and the client copy and both tests import it.

## Claims I tried to break and could not

- **The ban's hold-back never takes back released text.** The kit floors every cut at `released` (`kit/phrase-ban/index.ts:184-191`, `:246-248`), and `stepAfter`'s `at: cut.match.start` is ≥ `released` because a match that starts in released text is kept. `release` holds back an extra stop-string length less one (`phrase-ban.ts:355-357`). Every shipped case asserts `streamed === result.reply`.
- **The retries are bounded.** Every `cut` verdict comes from the kit's `nextCut`, which counts against `maxCuts` (16). A `stepped` verdict needs a preceding cut. So one reply makes at most 1 + 2 × 16 chat requests, plus one tokenize call for each. A cap past `maxCuts` or `maxCutsPerPosition` yields a named keep with cause `reply-out-of-retries` or `kept-after-retries`.
- **The output cap.** `remaining` counts the first attempt's reasoning plus the accepted text on the row's tokenizer. The only way past a spent cap is the single step of a turn whose only attempt was cut, and the code states this at `:517`.
- **Gating.** `nativeBanRowQualifies` (`:82-97`) checks every condition D359 names: the opt-in, no antislop proxy, a continuing prefill, token-id logit bias, a prefill the model accepts, a tokenize endpoint, and none of the prefill keys user-owned. The metered drop is upstream in `behavedFeatures`, and the suite covers it.
- **The unknown-server default.** I found no server-specific default in `body.ts`, `chat-shapes.ts`, `tokens.ts` or `ollama-native.ts`: each reads a folded feature. F4 is the one exception.
- **Name comparisons.** No provider, model, wire, api or dialect is compared by name in this chunk. `chat-shapes.ts:183`, `:213` and `:217` and `chat.ts:287` compare internal two-member discriminants that `tsc` narrows. The remaining name comparisons are L3.
- **Unbounded reads.** Every reply read goes through `readCapped`, `readSuccessBody`, `fetchJson` or the SSE buffer limit (`ollama-native.ts:435-438`).
- **Dead exports.** Every symbol `index.ts` forwards has a production reader (`route/select.ts`, `roles/runtime-reads.ts`, `roles/catalog-warms.ts` and `roles/attachment-fit.ts`). `CHAT_TEMPLATE_ROLES_REFUSAL` is imported by a test from its production home, as the test checklist requires.

## Suspicions (not reported as findings)

- **S1:** `stepAfter` (`phrase-ban.ts:155-159`) asks the persistent token lexicon for the reply's own spelling of a matched phrase. `tokens.ts:129-130` rules that chat text must never be retained there. The retained text differs from a listed phrase only in case, quotes and whitespace, so I saw no harm.
- **S2:** the `chat-template-roles` spelling matches its words anywhere in body, cause and message (`server-refusals.ts:75`, `:139`), not as a prefix. A server that echoes the prompt in a 400 for another reason could be read as a roles refusal. The fix it offers only tightens the role floor, and the spelling rides only on rows that state it.
- **S3:** under F2, a provider error from an echoing endpoint may reach a room member who triggered the turn. I did not trace the chat engine's error path.

## Could not verify

- I did not read `openai-api-surface-replies.md` or the OpenRouter, NanoGPT, DeepSeek, LiteRouter and AI SDK surface docs end to end; I read them by search, as listed above.
- I did not drive F2's effect past the inspector: the wire capture and a turn error on the chat bus.
- I did not run a live server. Every probe scripts the provider fetch.
- I did not run whole-tree checks (depcruise, typecheck or lint), because the brief asked for targeted runs only. This was a review, and I edited no product code.

## Board drafts

1. **A refused `/responses` frame never quotes an echoed key.**
   - **What:** F1.
   - **Done:** an echoing-frame case in `tests/inference/backends/openai-compat/responses-turn.int.test.ts` is red against the current tree and green after the fix.
2. **A connection's credential header is masked whatever its name.**
   - **What:** F2.
   - **Done:** inspector cases with `X-Auth-Key` and `Ocp-Apim-Subscription-Key` against an echoing endpoint are red first, and an `X-Api-Key` control stays masked.
3. **The native ban counts a cut first attempt's reasoning in `tokensOut`.**
   - **What:** F3.
   - **Done:** a red-first case in `native-phrase-ban.int.test.ts`.
4. **Close the openai-compat lockstep tables, and refuse a rerank row with no request shape.**
   - **What:** F4, L1 to L3 and L7, plus pinned-dist equality tests for L4 and L5.
   - **Done:** each fix lands with a `tsc` error or a red test that it removes.
5. **The reachability verdict is per credential.**
   - **What:** F5.
   - **Done:** two connections to one URL with a good and a refused key read `up` and refused independently.
