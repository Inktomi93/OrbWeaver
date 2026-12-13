---
kind: law
status: active
updated: 2026-12-05
---

# Vercel AI SDK surface — installed packages, our use, and the hand-roll ledger

The mined surface of the Vercel AI SDK packages this repo installs: what each ships, what we import, where our code does by hand what the SDK offers, and what sits unused. The inventory reads the built modules' runtime keys with Node and the `.d.ts` export lists with the TypeScript checker, then diffs them against every import of the packages under `packages/`, `tests/` and `tooling/`. Dist citations point into `node_modules/.pnpm/<pkg>/...` at the pins in the inventory table. A pin bump moves the line numbers, so re-verify a citation's line before you act on it. Per-provider capability rulings live in the curated sources, and transport behavior lives in the backend file headers. This doc states what the SDKs do and the rulings about using them.

## Why the import footprint is small: the package works below `streamText`

The stack has three floors, and `packages/inference/` consumes the middle one directly:

- **The core (`ai`)** sits above the provider boundary: `streamText`/`generateText`, the agent loop, UI streams, the core message model and the telemetry dispatcher. A bare `doStream()` call never reaches the dispatcher, which `streamText` builds (`ai` dist `default-stop-condition-CBPwq4l6.js:3318`, `createTelemetryDispatcher`). We import only the middleware seam: `extractReasoningMiddleware`, `wrapLanguageModel` and the `LanguageModelMiddleware` type.
- **The provider specification (`@ai-sdk/provider`)** is the contract between floors. `specificationVersion: 'v4'` is a literal on every current interface (`@ai-sdk/provider/dist/index.d.ts`), and the same file still declares the V2 and V3 interfaces so older providers stay consumable. `packages/inference/src/backends/language-model/` folds the V4 stream and builds the result itself, so the core's helpers are inapplicable rather than overlooked.
- **`@ai-sdk/provider-utils`** sits inside the provider packages. No package declares it and nothing imports it; its helpers operate on requests the provider factories already own.

`ai/internal` exports the core's own usage combiners and prompt standardizer (`asLanguageModelUsage`, `addLanguageModelUsage`, `standardizePrompt`, `convertToLanguageModelPrompt`, `prepareTools`, `prepareToolChoice`). They are internal by name and serve the core's `ModelMessage` model one floor above ours, so the ledger treats them as unavailable.

Provider spec versions are not package versions: `@ai-sdk/provider@4.0.x` carries spec `v4` by coincidence. The whole stack pins as one unit, because every provider's own `@ai-sdk/provider` dependency must match the patched pin exactly (the catalog comment in `pnpm-workspace.yaml`).

## Installed inventory and import footprint

Runtime counts are the root entry's `Object.keys`. Type-only counts are the root `.d.ts` exports that have no runtime value. Subpath counts are runtime keys. Imported counts are distinct identifiers across `packages/`, `tests/` and `tooling/`.

| Package | Pin | Runtime | Type-only | Subpaths (runtime) | Imported (runtime + type) | Where |
| - | - | - | - | - | - | - |
| `ai` | 7.0.189 (patched) | 186 | 356 | `internal` 42, `test` 27 | 2 + 1 | `packages/inference/src/backends/openai-compat/think-tags.ts`, `packages/inference/src/backends/openai-compat/model.ts` |
| `@ai-sdk/provider` | 4.0.40 (patched) | 24 | 280 | none | 2 + 26 | `packages/inference/src/contract/`, `packages/inference/src/backends/` (language-model, openai-compat, anthropic-messages, google, http), `tests/inference/backends/http/error-classify.test.ts` |
| `@ai-sdk/provider-utils` | 5.0.88 (patched) | 133 | 105 | `test` 8, `experimental-decision` 1, `experimental-evaluation` 1, `experimental-extraction` 1 | 0 | transitive only |
| `@ai-sdk/openai` | 4.0.130 | 9 | 40 | `internal` 63 | 1 + 2 | `packages/inference/src/backends/openai-compat/model.ts`, `packages/inference/src/backends/wire/vendor-metadata-witness.ts` |
| `@ai-sdk/openai-compatible` | 3.0.100 | 6 | 15 | `internal` 5 | 1 + 1 | `packages/inference/src/backends/openai-compat/model.ts`, `packages/inference/src/backends/openai-compat/system-fingerprint.ts` |
| `@ai-sdk/anthropic` | 4.0.115 | 5 | 10 | `internal` 12 | 1 + 1 | `packages/inference/src/backends/anthropic-messages/model.ts`, `packages/inference/src/backends/wire/vendor-metadata-witness.ts` |
| `@ai-sdk/google` | 4.0.133 | 10 | 46 | `internal` 10 | 1 + 3 | `packages/inference/src/backends/google/model.ts`, `packages/inference/src/backends/google/embed.ts`, `packages/inference/src/backends/wire/vendor-metadata-witness.ts` |

What the unimported exports are:

| Class | Members |
| - | - |
| Irrelevant: a model family we do not run | realtime, speech, transcription, translation, video, batch, files, skills, decision, evaluation and extraction models, the gateway, sandbox and workflow serialization, the reranking spec (no installed provider implements `RerankingModelV4`), the `google`/`openai`/`anthropic` default instances and `VERSION` |
| Irrelevant: UI and agent execution | the UI message streams and chat transports, `streamText`/`generateText`/`streamObject`, `embed`/`rerank`, the agent loop and its stop conditions, tool runtime (`tool`, `dynamicTool`, `executeTool`, approvals, tool search, drift fingerprints), telemetry, the provider registry, `smoothStream` and the core timeout readers |
| Irrelevant: legacy spec versions | every `*V2*` and `*V3*` interface in `@ai-sdk/provider`; the package consumes V4 only |
| Deliberately not used | the helpers judged in the hand-roll ledger below, each with its reason |
| Unused, adoptable | the members listed under "Unused capability" below |

## Patches: required, port on every bump

All three patches exist for `exactOptionalPropertyTypes: true` (`tsconfig.base.json`) and the compiler worlds that check dependency declarations:

- `patches/@ai-sdk__provider@4.0.40.patch` adds `| undefined` to `ImageModelV4.supportsFileInputs` and `supportsMaskInputs`.
- `patches/@ai-sdk__provider-utils@5.0.88.patch` gives `NeverOptional` the all-undefined branch and stops the `tool()` overload from widening away `execute`.
- `patches/ai@7.0.189.patch` declares `FileList` and `MediaStream` as browser-host types, so the Node worlds compile `ai`'s declarations without the DOM library. It also adds `| undefined` to the optional `experimental_steeringMessages` setting.

`patch -R --dry-run` reverses all three cleanly against the installed trees. Rule: any bump of a patched pin ports its patch. Check the upstream line first, because the fix may have landed.

## The `compatibility` setting belongs to the OpenRouter provider

The `compatibility: "strict" | "compatible"` mode is not a feature of `@ai-sdk/openai` or `@ai-sdk/openai-compatible`. The compatible dist has no `compatibility` string, and `@ai-sdk/openai` keeps only an unrelated warning type (`@ai-sdk/openai/dist/index.js:3822`). It is a setting of the OpenRouter provider package, which this repository does not install. The OpenRouter route runs on the compatible package, whose `includeUsage` governs the same field. `packages/inference/src/backends/openai-compat/model.ts` leaves it off on the router transport, because OpenRouter documents `include_usage` as deprecated with no effect: usage rides every response, and passes it on every other compatible route.

## Hand-roll ledger

Verdicts: **necessary** (the SDK cannot do it at our floor, or the package direction forbids the import), **stricter** (the SDK can, and the swap loses a written law), **unused** (adopt it).

| Area | Our site | SDK door | Verdict | Why |
| - | - | - | - | - |
| Stream folding | `packages/inference/src/backends/language-model/stream.ts` | the core fold lives in `streamText`; usage combiners only on `ai/internal` (`asLanguageModelUsage`, dist `default-stop-condition-CBPwq4l6.js:1903`) | necessary | the fold keeps `reasoningParts` provenance, `textSignatures`, per-part ordinals, `servedModel` and warnings, which the core result drops |
| Synthesized finish | `isSynthesizedFinish`, the `interrupted` finish guard and the stream-ended sentinel in `packages/inference/src/backends/language-model/stream.ts` | `NoContentGeneratedError` is exported but no `new NoContentGeneratedError` exists in the core dist; the Anthropic and OpenAI models end a cut stream with an `interrupted` finish (`@ai-sdk/anthropic/dist/index.js:6770`) | stricter | an empty or cut reply must fail closed, never commit as a successful turn |
| Usage | `packages/inference/src/backends/language-model/result.ts`, `packages/contracts/src/inference/usage.ts` | `asLanguageModelUsage`, `addLanguageModelUsage` (`ai/internal`, dist `default-stop-condition-CBPwq4l6.js:1903,:1937`) | necessary and stricter | theirs keeps the no-cache and text splits; ours keeps null-versus-zero, cost provenance and cap facts, and `contracts` cannot import the SDK |
| Google usage | `packages/inference/src/backends/google/usage.ts` | the normalized usage | necessary | the normalized shape coerces absence to 0, drops modalities and never surfaces `modelVersion` |
| Prompt conversion | `buildWirePlan` in `packages/inference/src/backends/language-model/prompt.ts` | `standardizePrompt`, `convertToLanguageModelPrompt` (`ai/internal`, dist `default-stop-condition-CBPwq4l6.js:1883,:1190`) | necessary | the history rows are `LanguageModelV4Message` (D45) and pass through untouched; the file adds only what no message can say: the system region, the row facts, the assistant `file` parts the compatible and Anthropic converters drop, and the row index the placer and shaper share |
| Tool definition and choice | `ChatTool` in `packages/inference/src/contract/chat.ts`, `packages/inference/src/plan/tools.ts`, `packages/inference/src/plan/structured.ts`, `packages/inference/src/backends/language-model/options.ts` | `tool`, `dynamicTool`, `prepareTools`, `prepareToolChoice` | necessary | `ChatTool` is `LanguageModelV4FunctionTool` and the choice is `LanguageModelV4ToolChoice`; the core helpers convert a core `ToolSet` into those same V4 shapes, a step we never take |
| `inputExamples` | `withExamplesInDescription` in `packages/inference/src/plan/structured.ts` | `addToolInputExamplesMiddleware` (`ai` dist `index.js:13588`) | stricter | the planner writes the examples into the description with the middleware's own default prefix, on every target without an `input_examples` slot (`StructuredTarget.toolExamples`); the middleware wraps a model, and the plan must be what is sent (`docs/law/inference-model-facts-detail.md`, "The axes and their planners") |
| JSON helpers | `packages/kit/src/json/index.ts`, `packages/kit/src/guards/` | `isJSONObject`, `isJSONValue` (`@ai-sdk/provider`), `secureJsonParse`, `safeParseJSON` (`@ai-sdk/provider-utils/dist/index.js:2212,:3382`) | necessary | `kit` imports no SDK, the client imports `kit`, and an own `__proto__` key stays data in `parseJsonText` where `secureJsonParse` throws |
| Reply JSON extraction | `extractJsonObject` in `packages/inference/src/plan/json.ts` | `extractJsonMiddleware` (`ai` dist `index.js:13171`) | stricter | ours scans to the first balanced object past prose and a thinking preamble and leaves the reply text alone; theirs strips only a leading and trailing code block marker and rewrites the text part |
| Schema conversion | `projectJsonSchema` in `packages/kit/src/json-schema/index.ts` | `zodSchema` (`@ai-sdk/provider-utils/dist/index.js:3269`, draft-07, `io: "input"`) | stricter | ours mints the `WireReady` brand (D79) and rewrites `type` arrays to the `anyOf` form the lift shares; it lives in `kit`, which imports no SDK |
| Error classes and predicates | `packages/inference/src/backends/http/error-classify.ts` | `APICallError`, `JSONParseError`, `TypeValidationError` (`@ai-sdk/provider`); no installed provider declares an error class | necessary, adopted for `APICallError` | the kind table is the only classifier: it feeds the key-strike rule and the 403 moderation discriminator. `statusCode`, `responseBody` and `responseHeaders` are read through `APICallError.isInstance` |
| Error message | `errorMessage` in `packages/kit/src/error-message/` | `getErrorMessage` (`@ai-sdk/provider`) | necessary | `kit` imports no SDK |
| Abort | `packages/inference/src/backends/http/abort-flatten.ts` | `isAbortError` (`@ai-sdk/provider-utils/dist/index.js:601`) | necessary | the helper counts `TimeoutError` as an abort, the conflation the file exists to prevent |
| Retries | `packages/inference/src/backends/http/retry.ts` | `retryWithExponentialBackoff` (`@ai-sdk/provider-utils/dist/index.js:3862`) | stricter | the SDK loop has no committed-output gate, so it would replay deltas that already reached the bus; no installed provider runs a retry loop on our call paths |
| Fetch | `wrapFetch` in `packages/inference/src/backends/language-model/fetch.ts`, `packages/inference/src/backends/http/fetch-json.ts` | `postJsonToApi` (`@ai-sdk/provider-utils/dist/index.js:3620`), `fetchWithValidatedRedirects` (:1498) | stricter | we refuse every redirect where theirs follows it with stripped headers; plus scrubbed capped error bodies, a non-JSON or torn 2xx body, a stream torn before its first delta included, as a final `unknown` error that keeps its status (the server accepted the request, so a retry can resend a billed one; `tests/inference/backends/language-model/reply-bad-json-final.int.test.ts` pins the stream case), and `ProviderError` classification |
| Capped reads | `readCappedStream`, `readCapped` | `readResponseWithSizeLimit` (`@ai-sdk/provider-utils/dist/index.js:1605`) | stricter | a code-unit cap with the secret-scrub over-read; theirs counts bytes and throws instead of keeping the prefix |
| SSE parsing | `packages/inference/src/backends/http/sse.ts` | `parseJsonEventStream` (`@ai-sdk/provider-utils/dist/index.js:3426`), `EventSourceParserStream` | stricter | a malformed result-bearing `data:` line must throw; theirs yields a failed parse result a call site can drop. Their `maxEventSize` buffer cap defaults to 64 MiB; ours is the line limit |
| Media and file parts | `sniffMime` in `packages/kit/src/image-sniff/`, the normalizer in `packages/inference/src/plan/media.ts`, `packages/inference/src/backends/wire/embedding-decode.ts` | `detectMediaType` (`@ai-sdk/provider-utils/dist/index.js:1095`), `convertBase64ToUint8Array` | necessary | the sniff lives in `kit` and serves the server's asset paths too; base64 is the Node `Buffer` builtin, and the embedding decode refuses a misaligned payload the conversion would not |
| Vector math | `packages/kit/src/vector-math/index.ts` | `cosineSimilarity` (`ai` dist `index.js:11204`) | necessary | `kit` imports no SDK; ours runs over `Float32Array` and batches the pairwise and one-to-many forms |
| Middleware | `thinkTagMiddleware` in `packages/inference/src/backends/openai-compat/think-tags.ts` | `extractReasoningMiddleware`, `wrapLanguageModel` | adopted | see "Adopted" |
| Reasoning extraction after the turn | `parseReasoningTags` in `packages/server/src/primitives/reasoning/index.ts` | `extractReasoningMiddleware` | necessary | the middleware needs a V4 model we wrap; the post-hoc split serves every wire and every tag pair the middleware refuses |
| Reasoning spelling | `packages/inference/src/plan/reasoning.ts` | the V4 `reasoning` call option; `mapReasoningToProviderEffort`, `mapReasoningToProviderBudget` (`@ai-sdk/provider-utils/dist/index.js:2089,:2134`) inside the Anthropic and Google converters | adopted on the OpenAI-dialect routes, stricter on Anthropic and Google | the compatible, OpenAI chat and `/responses` routes send the planner's effort word as the V4 `reasoning` option, and `@ai-sdk/openai` sends a word its model catalog does not list as the nearest listed one, with a warning; the Anthropic and Google wires spell thinking in provider options because the SDK budget is a fixed share of `maxOutputTokens` floored at 1024, which loses the planner's budget fit and mandatory clamp |
| Provider options | the option builders in `packages/inference/src/backends/openai-compat/chat.ts`, `packages/inference/src/backends/openai-compat/responses.ts`, `packages/inference/src/backends/openai-compat/embed.ts`, `packages/inference/src/backends/anthropic-messages/chat.ts`, `packages/inference/src/backends/anthropic-messages/extras.ts`, `packages/inference/src/backends/google/options.ts`, `packages/inference/src/backends/google/embed.ts`, `packages/inference/src/backends/google/images.ts` | `OpenAICompatibleLanguageModelChatOptions`, `OpenAICompatibleEmbeddingModelOptions`, `OpenAILanguageModelChatOptions`, `OpenAILanguageModelResponsesOptions`, `AnthropicLanguageModelOptions`, `AnthropicSystemMessageProviderOptions`, `GoogleLanguageModelOptions`, `GoogleEmbeddingModelOptions`, `OpenRouterProviderOptions` | adopted | each modelled bag `satisfies` its SDK type, and each conditional piece spread into a bag `satisfies` the SDK type's `Partial` where it is written, because `satisfies` on the whole bag never sees a key that arrives through a conditional spread. Each Anthropic extras schema outputs the SDK value type. A renamed key or a narrowed value therefore fails `tsc`. The Google thinking level and image ratio are typed from the SDK unions. Two parts stay outside the bound subset: the compatible row's own sampler and budget body keys, and the OpenRouter reasoning block, which sends a measured `max` the SDK type lacks (`openRouterBlock` in `packages/inference/src/plan/reasoning.ts`) |
| Provider metadata parsing | `packages/inference/src/backends/wire/provider-metadata.ts`, `packages/inference/src/backends/anthropic-messages/refusal.ts`, `packages/inference/src/backends/google/refusal.ts` | `AnthropicMessageMetadata`, `AnthropicUsageIteration`, `GoogleProviderMetadata` (types only) | necessary, adopted for the type binding | the SDK exports no runtime schema, so each reader parses with zod, and each shape's key set `satisfies` its SDK type so a renamed field fails `tsc`. Anthropic's `usage` is a loose `JSONObject` in the SDK, so its wire keys stay ours |
| Openai-compatible body shaping | `packages/inference/src/backends/openai-compat/body.ts` | flat pass-through of unknown `providerOptions` keys (`@ai-sdk/openai-compatible/dist/index.js:533-534`) | stricter | ordered extras merge with warnings, the SDK-owned key list, sampler-alias ownership, and the fold, prefill and template kwargs the SDK converters never emit |
| `cache_control` placement | `packages/inference/src/backends/wire/cache-control.ts` | the Anthropic SDK forwards what we stamp and places nothing; compatible has message-level only | necessary and stricter | row-index and part-level breakpoints have no SDK door on our transports |
| Unmodelled knobs | `parallel_tool_calls: false`, `top_k`/`min_p`, prefill, image detail on the compatible wire | untyped; the pass-through carries them | necessary | the pass-through is the SDK's extension seam |
| Id generation | an `inferenceTurn` TypeID each backend mints from its injected id source (`runChatTurn` in `packages/inference/src/backends/agent-sdk/runner.ts`), `mintToolCallId` in `packages/contracts/src/chat/messages.ts` | `generateId`, `createIdGenerator`; the `generateId` setting on `createGoogle` (`@ai-sdk/google/dist/index.d.ts`) and `createAnthropic` (`@ai-sdk/anthropic/dist/index.d.ts`) | necessary for our ids, adopted for the factory setting | our ids are TypeIDs and composed handles. The Google converter mints a tool-call id whenever Gemini sends none, and both factories now take the runtime's injected `IdSource` as `generateId` |
| Test doubles | the corpus responders under `tests/support/node/` | `ai/test` (`MockLanguageModelV4` and stream simulators) | stricter | tests run the product through the real door (`Spine-Testing.md` §9); a mock model skips the wire |

## Adopted from the SDK

1. `convertUsage` on both compatible factories (`packages/inference/src/backends/openai-compat/model.ts`). The default mapper coerces absent axes to zero and reads no Anthropic-style top-level cache count, so `packages/inference/src/backends/openai-compat/usage.ts` states the reading and the null-versus-zero rule.
2. `extractReasoningMiddleware` through `wrapLanguageModel` (`packages/inference/src/backends/openai-compat/think-tags.ts`), in both forms: the bare tag name for an XML pair and `{ opening, closing }` for a literal pair such as `[thinking]`/`[/thinking]`. A pair with an empty side or two identical delimiters gets no middleware and falls to the post-hoc split. The `reasoningKeys` guard stays.
3. The V4 `reasoning` call option on the compatible chat, OpenAI chat and `/responses` routes (`packages/inference/src/backends/openai-compat/chat.ts`, `packages/inference/src/backends/openai-compat/responses.ts`), carrying the effort word the reasoning planner chose.
4. `promptCacheKey`, `promptCacheOptions` and `promptCacheRetention` on the OpenAI chat and `/responses` routes, under the capability gates the plan resolved.
5. `supportsMultiPartToolContent` and `supportsStructuredOutputs` on the compatible factories (`packages/inference/src/backends/openai-compat/model.ts`), `metadataExtractor` for `system_fingerprint` (`packages/inference/src/backends/openai-compat/system-fingerprint.ts`; its readers are the `provider.finish` span attribute `systemFingerprint` and the persisted `message_variants.metadata.system_fingerprint`), and per-part `imageDetail` on the shaped body (`packages/inference/src/backends/openai-compat/body.ts`).
6. The SDK prompt model (D45): `ChatHistoryMessage`, `ChatTool`, the tool choice and the part types in `packages/inference/src/contract/chat.ts` are the `LanguageModelV4*` types plus the row facts no converter models.
7. `JSONParseError.isInstance` and `TypeValidationError.isInstance`, read by `classifyHttpError` in `packages/inference/src/backends/http/error-classify.ts`: a body that does not parse or validate is malformed before any word match can call it transient.
8. The SDKs' exported metadata types as the key sets of the vendor metadata witness (`packages/inference/src/backends/wire/vendor-metadata-witness.ts`): `GoogleProviderMetadata`, `AnthropicMessageMetadata`, `OpenaiResponsesProviderMetadata`, `OpenaiResponsesReasoningProviderMetadata` and the OpenRouter chat model's `providerMetadata`, so a field an SDK bump adds fails `tsc` until it has a verdict.
9. The SDKs' exported provider-option types on every modelled option bag; see the "Provider options" row.
10. `APICallError.isInstance`, read by `classifyHttpError` in `packages/inference/src/backends/http/error-classify.ts`: the status, the body and the headers are read only off the SDK's own failure, so a `statusCode` field on another error never classifies.
11. The factory `generateId` setting on `createGoogle` and `createAnthropic`: both mint from the runtime's injected `IdSource`, so a Gemini tool call with no id and an Anthropic citation source get a deterministic id. `@ai-sdk/openai` and `@ai-sdk/openai-compatible` take no such setting.
12. The SDKs' metadata types as the key sets of every provider-metadata reader; see the "Provider metadata parsing" row.

## Unused capability

- **`startWithReasoning`** on `extractReasoningMiddleware` (`ai` dist `index.js:13314`) treats the reply as reasoning until the closing tag, for a template that puts the opening tag in the prompt. No preset field reaches it.
- **Google `continuationToken`, Google server-side tools and Anthropic safeguards** are covered by rulings 3, 4 and 5 below.

## Footguns

- **The factory `name` setting re-keys everything.** `providerOptionsName = provider.split(".")[0]` (`@ai-sdk/anthropic/dist/index.js:7162`; default `"anthropic"` at :2240) keys both providerOptions and providerMetadata. Setting `name:` on any factory would empty our `providerMetadata.anthropic` readers: the thinking-drop alarm and the refusal taxonomy. No call site sets it; treat it as forbidden.
- **`providerMetadata` is filed under the providerOptions key, not the registry id.** The compatible SDK resolves `metadataKey = resolveProviderOptionsKey(providerOptionsName, providerOptions)` (dist `index.js:86-90`, resolved at :505) and files its own writes at `providerMetadata[metadataKey]` (:616, and :889 on the stream). That is the camel form of the provider name, because we always write `providerOptions[providerOptionsKey(id)]` (`packages/inference/src/backends/openai-compat/chat.ts`). The write side, the extractor's bag key and the fold read share `providerOptionsKey` (`packages/inference/src/backends/openai-compat/model.ts`) through `ResultContext.providerMetadataKey`.
- **`metadataExtractor`'s bag is spread at the top level of `providerMetadata`, not under the provider's key.** `extractMetadata({ parsedBody })` (call site dist `index.js:617`) and the stream extractor's `processChunk`/`buildMetadata` (:765, :891) receive no headers and no key, and the returned bag sits beside the SDK's own writes. The extractor chooses its own key; ours is the same `providerOptionsKey` the fold reads. Only the chat model receives it (:1653); embedding and image models never call it.
- **`parseProviderOptions` throws on a bag that fails the provider's schema.** Each SDK model parses `providerOptions[<key>]` with its provider's zod schema inside `getArgs` and throws `InvalidArgumentError` ("invalid <key> provider options") before any request leaves. The compatible chat model parses under four keys (`openai-compatible`, `openaiCompatible`, the provider name and its camel form). Build a bag only under the key and shape the schema accepts.
- **The compatible chat converter degrades silently.** `getArgs` writes `json_object` in place of `json_schema` unless `supportsStructuredOutputs === true`, and only an `unsupported` `responseFormat` warning says so. It never writes a V4 `topK` to the body, again with only an `unsupported` warning. Both compatible factories set `supportsStructuredOutputs: true` in `packages/inference/src/backends/openai-compat/model.ts`, because the structured plan decides whether a response format rides. `topK` rides the body, spelled by `packages/inference/src/plan/sampling.ts`.
- **`openai-compatible`'s `languageModel(id)` takes no per-model config.** `createLanguageModel` forwards the id alone (dist `index.js:1645`), whatever a caller passes beside it. Build nothing on a second argument.
- **`zodSchema` projects the input side.** It calls `toJSONSchema` with `io: "input"`, while `projectJsonSchema` uses zod's default output side. A field with a `.default()` is optional on the input side and required on the output side, so the two projections of one schema can differ in `required`.

## How code cites the SDK dists: intent, not coordinates

A code comment names the fact the trap rests on: the behaviour in present tense, the identifier a re-measurer searches for (the function, string literal or field name), and the provenance stamp `@pkg@version`. A code comment carries no line numbers into dist files: a shipped `index.js` reflows on every patch release, and a drifted line number is a worse citation than none. The line-number inventory lives here and in plan docs, where the re-mine at each bump refreshes it. Bad: a line range into the provider's shipped bundle, quoted as if it were a fact. Good: "the stream flush enqueues an `InvalidResponseDataError` when no chunk carried a `finish_reason` (`@ai-sdk/openai-compatible@3.0.100`)".

## Rulings on the open questions

1. `/responses` prompt-cache options: **adopted**. `promptCacheKey`, `promptCacheOptions` and `promptCacheRetention` go to the OpenAI `/responses` route under the same capability gates the chat route uses.
2. Web-search `source` parts: the app runs no web-search feature, but the parts are **stored, not dropped**. `ChatResult` carries the field and the fold keeps them; no UI is promised.
3. Google `continuationToken`: the domain path wins. A truncated reply continues through the existing `continue` turn intent (`autoContinueRounds` / `runAutoContinue`, gated on `finishReason === "length"`), not a new backend leg loop. The owner ruled the leg loop over-engineered: its resume fidelity and invisibility do not pay for a capability cell, a funnel policy and a ledger row, and its billing is a wash against the continue's canon re-send. The leg-loop design stays parked under `docs/plans/` until resume quality is shown to be a problem.
4. Google server-side retrieval tools: **not supported** by owner decision. Nothing in the architecture needs re-reading, because nothing reaches the rule.
5. Anthropic safeguards: **declined**. The owner's users are roleplaying catgirls, not paying for a compliance classifier. No feature, no inventory, no code; the betas stay unreachable by omission.
6. Anthropic `fallbacks` and `context_management`: **ride the user's own body** (D311). `iterations.ts` folds the per-iteration rows into the turn's tokens and cost, which was the condition this ruling set.
7. `metadataExtractor`: **adopted** on the openai-compatible chat model for `system_fingerprint` only. The compatible SDK's response schema strips the field before our drain sees it, and no hook on `@ai-sdk/openai` models it. The router frames that schema strips are read by `packages/inference/src/backends/openai-compat/router-frames.ts`. The extractor's bag key and the fold read share `providerOptionsKey`.

## Per-endpoint per-call options, and what a route can be told

Read off the installed packages at the pins in the inventory table:

| package | per-call options it already accepts |
| - | - |
| `@ai-sdk/openai` | `reasoningEffort`, `reasoningSummary`, `textVerbosity`, `promptCacheKey`, `parallelToolCalls`, `logprobs`, `topLogprobs`, `store`, `serviceTier`, `structuredOutputs`, `metadata`, with **separate option types per endpoint** (`OpenAILanguageModelChatOptions`, `…CompletionOptions`, `…ResponsesOptions`, plus the Responses-only system-message and tool-result option types) |
| `@ai-sdk/anthropic` | `cacheControl` per content part, `thinking`, `serviceTier`, `metadata`, and a batch API |
| `@ai-sdk/google` | `cachedContent`, `safetySettings`, `structuredOutputs`, `serviceTier`, `thinkingConfig`, `mediaResolution`, `responseModalities` |
| `@ai-sdk/openai-compatible` | `reasoningEffort`, `textVerbosity`, `strictJsonSchema`, and every unknown key spread into the body |
| `ai` | `wrapLanguageModel`, `extractReasoningMiddleware` and the middleware types the openai-compat backend uses |

Consequences:

1. **The SDK splits options per endpoint.** `OpenAILanguageModelChatOptions` and `OpenAILanguageModelResponsesOptions` are different types, which confirms that the api is a real axis and that a wire-keyed table cannot answer a carriage question.
2. **`cacheControl` (Anthropic) and `promptCacheKey` (OpenAI) are SDK spellings.** A cache planner produces those, and the request builder places content parts rather than invent keys. Google's `cachedContent` is a provider option too, and the SDK does not create the resource, which is the ruling against owning that lifecycle restated by the vendor.
3. **`reasoningEffort`, `reasoningSummary` and `textVerbosity` are provider options.** The reasoning planner chooses among spellings the SDK already types.
4. **`structuredOutputs` is a per-provider option** on OpenAI chat and Google, beside our `strictJson` feature; reconcile the two rather than join them with a third switch.
5. **Responses has its own system-message and tool-result option types.** The turns planner has an SDK door for a mid-conversation system row on the Responses api.

What the surface read settled:

- **The factory is a route fact.** The OpenAI row's chat route on the compatible dialect is built by the compatible factory, which types none of `promptCacheKey`, `serviceTier`, `logitBias`, `user`, `prediction` or `safetyIdentifier`; the `openai` dialect's chat route and the `/responses` route are built by `@ai-sdk/openai` and receive the cache options. Which factory builds a route belongs with the wire and dialect in the route's data, not in a branch inside `packages/inference/src/backends/openai-compat/model.ts`.
- **The error taxonomy is necessary.** No installed provider declares an error class, and the one generic predicate, `isAbortError`, counts a `TimeoutError` as an abort, which would re-bill a cancelled turn.
- **Rerank is a plain POST.** The spec defines `RerankingModelV4`, and no installed provider implements it.
- **`inputExamples` reach every wire.** Anthropic forwards them natively, and the structured planner writes them into the description for every target without an `input_examples` slot.

**The request side stays ours.** `OpenAiCompatChatRequest`, `AnthropicChatRequest` and `GoogleChatRequest` (`packages/inference/src/contract/chat.ts`) exist because the route's spelling is ours and the SDK is the transport. Transport provenance rides the parts' `providerOptions`, written only by the part constructors in `packages/inference/src/contract/chat.ts`, so the server builds the SDK shape and the wires send it as built.

**What a vendor gives you when a turn goes wrong.** The vendors are not equivalent here, and most of the useful tooling is ours:

| vendor | what it gives you |
| - | - |
| **OpenRouter** | the only one that echoes anything: `debug.echo_upstream_body` returns the forwarded body as the stream's first frame, and we parse it and strip the api key (`tests/inference/backends/language-model/wire-capture-echo.test.ts`). `reasoning_details` replays through `providerMetadata.openrouter` |
| **OpenAI** | no echo. `/responses` takes `include` and `store` (server-side state) and `metadata` for tagging; reasoning replay needs `include` with the encrypted content |
| **Anthropic** | no echo. `anthropicBeta` opts into previews; the metadata carries `signature`, `redactedData`, `safeguardResults`, `iterations` and `contextManagement` |
| **Google** | no echo. `promptFeedback.blockReason`, `safetyRatings`, `groundingMetadata` and `continuationToken` are the answer when it refuses |
| **compatible / local** | no echo. `transformRequestBody` and `metadataExtractor` are the two hooks a row can use to see or shape a body, and we use both |

## Re-mining

Re-mine after any SDK bump: these facts are pins. List each package's runtime exports with Node (`Object.keys` of the built entry and each subpath), list the `.d.ts` exports with the TypeScript checker, find every import with `ast-grep` over both TS and TSX, and re-read each ledger row's dist citation.
