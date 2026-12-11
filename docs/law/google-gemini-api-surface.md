---
kind: law
status: active
updated: 2026-12-06
---

# Google Gemini API surface — vendor facts for every route

The mined vendor surface of the Gemini Developer API: routes, fields, values, limits, prices and error codes. This doc is the citation home so capability work stops re-guessing it. Per-model capability rulings live in `packages/inference/src/capability/sources/curated/google.ts`; transport behavior lives in the file headers of `packages/inference/src/backends/google/`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://aistudio.google.com/docs> and <https://aistudio.google.com/api-reference> (per-page path below) | What the vendor promises |
| Package | Published sources of `@ai-sdk/google`, pinned in `pnpm-workspace.yaml` | What our transport sends and reads |
| Probe | Live calls against `https://generativelanguage.googleapis.com/v1beta` with an operator key, run `2026-12-06` | What the vendor does |

`https://ai.google.dev/gemini-api/docs/<page>` redirects to `https://aistudio.google.com/docs/<page>`. Every `[/docs/...]` and `[/api-reference/...]` path below hangs off `https://aistudio.google.com`. A page has two variants: the plain path covers the Interactions API, and `?generate-content=true` covers `generateContent`. Cites below name the `generateContent` variant where one exists. The vendor publishes its full corpus at `https://aistudio.google.com/llms-full.txt`.

Probe outranks Docs. Where they disagree, the row says so. Where the docs and the package disagree, the row says so too.

## Routes and base paths

The base is `https://generativelanguage.googleapis.com`. Two versions serve: `v1` (stable) and `v1beta` (early features). Docs \[/api-reference/api-versions]

| Route | Path | Notes |
| - | - | - |
| Generate | `POST /v1beta/models/{model}:generateContent` | One JSON response. Docs \[/api-reference/generate-content/generate-content] |
| Stream | `POST /v1beta/models/{model}:streamGenerateContent?alt=sse` | Server-sent events, each a `GenerateContentResponse`. Same request body. Docs \[/api-reference/generate-content/stream-generate-content] |
| Count tokens | `POST /v1beta/models/{model}:countTokens` | Docs \[/api-reference/tokens/count-tokens] |
| Embed | `POST /v1beta/models/{model}:embedContent` | Docs \[/api-reference/embeddings/embed-content] |
| Batch embed | `POST /v1beta/models/{model}:batchEmbedContents` | Synchronous; `requests[]` must all name the same model. Docs \[/api-reference/embeddings/batch-embed-contents] |
| Models | `GET /v1beta/models`, `GET /v1beta/models/{model}` | Docs \[/api-reference/models/list-models, /api-reference/models/get-model] |
| Explicit cache | `/v1beta/cachedContents` (create, list, get, patch, delete) | `v1beta` only. Docs \[/api-reference/caching, /api-reference/api-versions] |
| Files | `POST /upload/v1beta/files` (resumable upload), `POST /v1beta/files`, `GET`/`DELETE /v1beta/files/{file}`, `POST /v1beta/files:register` | Docs \[/api-reference/files, /docs/files?generate-content=true] |
| Interactions | `POST /v1beta/interactions` and its get, cancel and delete | The vendor's recommended API. See "Endpoints not modelled". Docs \[/api-reference/interactions-api] |
| OpenAI compatibility | `https://generativelanguage.googleapis.com/v1beta/openai/` | See "OpenAI-compatible layer". Docs \[/docs/openai] |

- The docs label `generateContent` the legacy API and recommend the Interactions API as the default for new work. `generateContent` stays supported. Docs \[/docs/migrate-to-interactions, llms.txt header]
- `v1` lacks speech output config, audio transcription config, explicit caching, the Live API, agents and webhooks. Service tiers, tools, structured output and thinking serve on both. Docs \[/api-reference/api-versions]
- `models.list` validates only that the key exists. A `200` there does not prove `generateContent` will pass tier, billing or verification checks. Docs \[/docs/troubleshooting]

## Auth

- The key rides the `x-goog-api-key` header or the `key` query parameter. Docs \[/docs/api-key?generate-content=true, /api-reference/generate-content/stream-generate-content]
- Rate limits apply per project, not per key. Docs \[/docs/rate-limits]
- OAuth client credentials are an alternative for tuned models and enterprise setups. Docs \[/docs/oauth]

## Models

Ids the generate route serves, from the model cards. `Window` is input tokens unless the card states a unified window.

| Id | Inputs | Window | Max output | Thinking levels (default) | Source |
| - | - | - | - | - | - |
| `gemini-4-carbon` | text, image, video, audio, PDF | `1,048,576` unified input and output | `65,536` per request, up to `1,048,576` with long decode | `low`, `medium`, `high` (`medium`) | Docs \[/docs/models/gemini-4-carbon, /docs/thinking?generate-content=true] |
| `gemini-4-neon` | text, image, video, audio, PDF | `1,048,576` unified | as Carbon | `low`, `medium`, `high`, `xhigh` (`high`) | Docs \[/docs/models/gemini-4-neon] |
| `gemini-4-hydrogen` | text, image, video, audio, PDF | `1,048,576` unified | as Carbon | `low`, `medium`, `high`, `xhigh` (`high`) | Docs \[/docs/models/gemini-4-hydrogen] |
| `gemini-4-argon` | as Carbon | as Carbon | as Carbon | `low`, `medium`, `high` (`medium`) | Deprecated; routes to `gemini-4-carbon` at Carbon rates. Docs \[/docs/deprecations]. Probe: `404` for a new key (see below) |
| `gemini-3.8-flash` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `low`, `medium`, `high` (`medium`) | Docs \[/docs/models/gemini-3.8-flash] |
| `gemini-3.6-flash` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `minimal`, `low`, `medium`, `high` (`medium`) | Docs \[/docs/models/gemini-3.6-flash] |
| `gemini-3.5-flash-lite` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `minimal`, `low`, `medium`, `high` (`minimal`) | Docs \[/docs/models/gemini-3.5-flash-lite] |
| `gemini-3.1-pro-preview`, `-customtools` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `low`, `medium`, `high` (`high`) | Docs \[/docs/models/gemini-3.1-pro-preview] |
| `gemini-3.1-flash-lite` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `minimal`, `low`, `medium`, `high` (`minimal`) | Docs \[/docs/models/gemini-3.1-flash-lite] |
| `gemini-3-flash-preview` | text, image, video, audio, PDF | `1,048,576` | `65,536` | `minimal`, `low`, `medium`, `high` (`high`) | Docs \[/docs/models/gemini-3-flash-preview] |
| `gemini-2.5-flash-lite` | text, image, video, audio, PDF | `1,048,576` | `65,536` | budget `512` to `24576`, off by default | Docs \[/docs/models/gemini-2.5-flash-lite, /docs/thinking?generate-content=true] |

Ids the docs say serve another model:

| Id | Served by (Docs) | Probe | Source |
| - | - | - | - |
| `gemini-4-argon` | `gemini-4-carbon`, from `2026-12-15` | `404 NOT_FOUND`: "no longer available to new users. Please update your code to use models/gemini-4-carbon" | Docs \[/docs/deprecations], Probe |
| `gemini-3.7-flash` | `gemini-3.8-flash` | `200`, `modelVersion: "gemini-3.8-flash"` | Docs \[/docs/deprecations], Probe |
| `gemini-3.5-flash` | `gemini-3.6-flash` | `200`, `modelVersion: "gemini-3.6-flash"`; a model-tail request answers `400` | Docs \[/docs/deprecations], Probe |
| `gemini-2.5-pro` | `gemini-3.8-flash`, from `2026-12-01` | `404`, names `gemini-3.8-flash` as the replacement | Docs \[/docs/deprecations], Probe |
| `gemini-2.5-flash` | `gemini-3.5-flash-lite`, from `2026-12-01` | `404`, names `gemini-3.5-flash-lite` | Docs \[/docs/deprecations], Probe |

- Probe outranks Docs: for a new key the deprecated `gemini-2.5-*` and `gemini-4-argon` ids do not redirect. They answer `404 NOT_FOUND` with the replacement id in the message and a pointer to the Interactions API. `gemini-2.5-flash-lite` answers the same `404`, naming `gemini-3.5-flash-lite`. Probe
- `models.list` still lists every one of those `404` ids, with `generateContent` in `supportedGenerationMethods`. A listed id is not proof the key can call it. Probe
- `modelVersion` names the model that served the request. It is the only field that shows a redirect. Probe

Shut down, earliest dates per the deprecations page: `gemini-3-pro-preview` (`2026-03-09`), `gemini-3.1-flash-lite-preview`, every `gemini-2.0-*`, `text-embedding-004`, `embedding-001`. Scheduled: `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts` and `gemini-2.5-pro-preview-tts` (`2026-12-18`), `gemini-2.5-flash-image` (`2027-03-15`), `gemini-3.1-flash-lite` (`2027-05-07`), `gemini-embedding-001` (`2028-05-14`). Docs \[/docs/deprecations]

Other model families on the same key:

| Family | Ids | Serves on |
| - | - | - |
| Image (Nano Banana) | `gemini-nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gemini-2.5-flash-image` | `generateContent` with `responseModalities` |
| Speech | `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-*-preview-tts` | `generateContent`, text in, audio out |
| Transcribe | `gemini-3.5-transcribe`, `gemini-3.5-transcribe-live` | `generateContent` with `audioTranscriptionConfig`; the live id on WebSockets |
| Live | `gemini-4-live`, `gemini-4-live-translate`, `gemini-3.8-live*`, `gemini-3.1-flash-live-preview` | WebSockets only |
| Embedding | `gemini-embedding-2`, `gemini-embedding-001` | `embedContent`, `batchEmbedContents` |
| Video, world, music | `gemini-omni-*`, `genie-4`, `veo-*`, `lyria-*` | Interactions or dedicated routes |
| Agents | `deep-research-*`, `antigravity-*` | Interactions only |
| Decision | `gemini-decision-1` | Decisions API |

Docs \[/docs/pricing, /docs/models, /docs/deprecations]

## Model list fields

`GET /v1beta/models` pages at `pageSize` (default `50`, at most `1000`) with `pageToken`; the response carries `models[]` and `nextPageToken`. Docs \[/api-reference/models/list-models]

| Field | Meaning |
| - | - |
| `name` | `models/{model}` |
| `baseModelId` | The base id to pass to a generation request |
| `version` | Model version string |
| `displayName`, `description` | Human labels |
| `inputTokenLimit`, `outputTokenLimit` | Token caps |
| `supportedGenerationMethods` | Pascal-case method names, for example `generateContent`, `countTokens`, `embedContent` |
| `temperature`, `topP`, `topK` | Server defaults. An absent `topK` means the model takes no `topK` on a request |
| `maxTemperature` | Upper bound for `temperature` |
| `thinking` | Whether the model supports thinking |

The list states no input or output modalities, no prices and no tool support.

- Probe: `gemini-4-carbon` and `gemini-4-argon` list `outputTokenLimit` `32768`; Neon and Hydrogen list `65536`. Carbon takes `maxOutputTokens: 65536` with `200`. Every Gemini 4 row lists `inputTokenLimit` `1048576` and no `createCachedContent` method.
- Probe: every Gemini 4 row lists `version` `3.0`. Gemini 4 and 3.x rows all list `topK` `64` and `thinking: true`.

## Request: `GenerateContentRequest`

Top-level fields. Docs \[/api-reference/generate-content/generate-content]

| Field | Values and rules |
| - | - |
| `contents[]` | Required. `Content{role: "user" \| "model", parts[]}` |
| `systemInstruction` | `Content`, text only |
| `tools[]` | See "Tools" |
| `toolConfig` | `functionCallingConfig{mode, allowedFunctionNames}`, `retrievalConfig{latLng, languageCode}`, `includeServerSideToolInvocations` |
| `safetySettings[]` | One per category. See "Safety" |
| `generationConfig` | See below |
| `cachedContent` | `cachedContents/{id}` |
| `serviceTier` | `standard` (default), `flex`, `priority` |
| `store` | Overrides the project logging setting for this request |
| `continuationToken` | Resumes a `CONTINUATION` finish; `contents` must repeat the original request exactly |
| `labels` | Metadata map; key `safety_identifier` names an end user for aggregators |

`generationConfig` fields:

| Field | Values and rules |
| - | - |
| `candidateCount` | Default `1`. Unsupported on Gemini 3 and Gemini 4. Docs \[/docs/troubleshooting] |
| `stopSequences` | Up to `5` |
| `maxOutputTokens` | Default per model (`outputTokenLimit`). Counts thinking tokens |
| `temperature` | `[0.0, 2.0]`. Ignored on Gemini 3.6 Flash and newer, including Gemini 4 |
| `topP`, `topK` | Ignored on Gemini 3.6 Flash and newer, including Gemini 4. A model with no listed `topK` refuses `topK` |
| `seed` | Integer; random when unset |
| `presencePenalty`, `frequencyPenalty` | Numbers; no range printed |
| `responseLogprobs`, `logprobs` | `logprobs` `[0, 20]`, only with `responseLogprobs: true` |
| `responseMimeType` | `text/plain` (default), `application/json`, `text/x.enum` |
| `responseJsonSchema` | JSON Schema for the reply. See "Structured output" |
| `responseFormat` | Per-modality output format: `text{mimeType, schema}`, `audio{mimeType, delivery, sampleRate, bitRate}`, `image{mimeType, delivery, aspectRatio, imageSize}` |
| `responseModalities` | `TEXT`, `IMAGE`, `AUDIO`. Must match a combination the model supports, else an error. Empty means text |
| `thinkingConfig` | `includeThoughts`, `thinkingBudget`, `thinkingLevel` (`MINIMAL`, `LOW`, `MEDIUM`, `HIGH`, `XHIGH`). Setting it on a model without thinking is an error |
| `imageConfig` | `aspectRatio` (`1:1`, `1:4`, `4:1`, `1:8`, `8:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9`), `imageSize` (`512`, `1K`, `2K`, `4K`; default `1K`) |
| `mediaResolution` | `MEDIA_RESOLUTION_LOW`, `_MEDIUM`, `_HIGH`. A per-part `mediaResolution` outranks it and adds `_ULTRA_HIGH` |
| `speechConfig` | `voiceConfig` or `multiSpeakerVoiceConfig`, `languageCode` |
| `audioTranscriptionConfig` | `languageCodes`, `customVocabulary`, `wordTimestamp`, `diarization`, `sourceText`, `mode` (`VERBATIM`, `SMART`) |
| `translationConfig`, `enableAffectiveDialog`, `enableEnhancedCivicAnswers` | Model-specific |

- Gemini 4 and Gemini 3.6 Flash and newer ignore custom `temperature`, `topP` and `topK`, return deprecation warning headers, and are slated to answer `400` in a future release. Earlier Gemini 3 models should keep the defaults. Docs \[/docs/troubleshooting]
- Probe: the samplers are ignored, not refused. `temperature: 0, topK: 1` on one creative prompt gave four different replies in four calls on `gemini-3.6-flash` and `gemini-4-hydrogen`, and one reply four times on `gemini-3.1-flash-lite`. Each call answered `200` with no warning header.
- Probe: `presencePenalty` or `frequencyPenalty` answers `400 INVALID_ARGUMENT` "Penalty is not enabled for this model" on `gemini-4-hydrogen`, `gemini-3.6-flash` and `gemini-3.1-flash-lite`.
- Probe: `serviceTier: "flex"` serves on Flex and reports `usageMetadata.serviceTier: "flex"`. `"priority"` on this key served Standard and reported `"standard"`. Upper-case `"FLEX"` answers `400` on `service_tier`.
- A request ending with a `model` turn answers `400 INVALID_ARGUMENT` "Requests ending with a model turn are not supported." on `gemini-3.5-flash` (served by `gemini-3.6-flash`). `gemini-4-hydrogen` answers the same `400`. `gemini-3.1-flash-lite` and `gemini-3-flash-preview` continue the model turn with `200`. Probe
- The troubleshooting table prints `temperature` and `topP` as `0.0` to `1.0`; the reference prints `temperature` as `[0.0, 2.0]`. The reference is the field definition.

`Part` kinds. Docs \[/api-reference/generate-content/generate-content]

| Part | Fields |
| - | - |
| `text` | With `thought: true` it is a thought summary |
| `inlineData` | `mimeType`, base64 `data`, `displayName` |
| `fileData` | `fileUri`, `mimeType`, `displayName` |
| `functionCall` | `name`, `id`, `args` |
| `functionResponse` | `name`, `id`, `response`, `parts[]` (multimodal), `willContinue`, `scheduling` |
| `executableCode`, `codeExecutionResult` | Code execution steps, with `id` |
| `toolCall`, `toolResponse` | Server-side tool steps. `toolType`: `GOOGLE_SEARCH_WEB`, `GOOGLE_SEARCH_IMAGE`, `URL_CONTEXT`, `GOOGLE_MAPS`, `FILE_SEARCH`, `MEDIA_PROCESSING`. The client echoes them back |

Every part may also carry `thoughtSignature`, `partMetadata`, `mediaResolution`, `mediaProcessing` (`STATIC`, `AGENTIC`; video only), `audioTranscription`, `speechMetadata`, and one of `videoMetadata{startOffset, endOffset, fps, contentLayers}`, `documentMetadata{startPage, endPage, contentLayers}`, `spreadsheetMetadata`, `audioMetadata`.

## Response and usage

`GenerateContentResponse`: `candidates[]`, `promptFeedback{blockReason, safetyRatings}`, `usageMetadata`, `modelVersion`, `responseId`, `modelStatus{modelStage, retirementTime, message}`. Docs \[/api-reference/generate-content/generate-content]

`Candidate`: `index`, `content`, `finishReason`, `finishMessage`, `safetyRatings`, `citationMetadata`, `tokenCount`, `groundingMetadata`, `urlContextMetadata`, `avgLogprobs`, `logprobsResult`, `continuationToken`.

`usageMetadata`, every field:

| Field | Meaning |
| - | - |
| `promptTokenCount` | Whole prompt. With `cachedContent` set it still includes the cached tokens |
| `cachedContentTokenCount` | Cached part of the prompt, implicit or explicit |
| `candidatesTokenCount` | All reply candidates |
| `toolUsePromptTokenCount` | Tokens of tool-use prompts |
| `thoughtsTokenCount` | Thinking tokens |
| `totalTokenCount` | Prompt + tool-use prompt + thoughts + candidates |
| `promptTokensDetails[]` | `{modality, tokenCount}` per input modality |
| `cacheTokensDetails[]` | Per modality of the cached content |
| `candidatesTokensDetails[]` | Per output modality |
| `toolUsePromptTokensDetails[]` | Per modality of tool-use input |
| `serviceTier` | The tier that served the request |

- Modalities: `TEXT`, `IMAGE`, `VIDEO`, `AUDIO`, `DOCUMENT`. `DOCUMENT` tokens bill at the image rate. Docs \[/api-reference/generate-content/generate-content, /docs/pricing]
- Output price includes thinking tokens. Thought signatures sent back raise billed input tokens. Docs \[/docs/thinking?generate-content=true]
- Priority requests that overflow are downgraded to Standard and billed at Standard; the `x-gemini-service-tier` response header says which tier served. Docs \[/docs/priority-inference?generate-content=true]
- No cache-write count exists: implicit caching has no write surcharge, and explicit cache storage bills on the cache resource. Docs \[/docs/caching?generate-content=true]
- Probe: absent counts are omitted, not zero. `thoughtsTokenCount` is absent when the model did not think; `candidatesTokenCount` and `candidatesTokensDetails` are absent on an empty `MAX_TOKENS` reply. Gemini 3.x replies omit `candidatesTokensDetails`; Gemini 4 replies carry it.
- Probe: `totalTokenCount` equals prompt plus candidates plus thoughts on every recorded reply.
- Probe: the same short prompt counts `50` tokens on `gemini-4-hydrogen` and `17` on `gemini-3.6-flash`; Gemini 4 adds prompt tokens the request does not show.
- Probe: an inline PDF reports its tokens under `IMAGE`, not `DOCUMENT` (`533` for one page on both `gemini-3.1-flash-lite` and `gemini-4-hydrogen`). Inline WAV reports under `AUDIO`.
- Probe: on `streamGenerateContent` every event carries `usageMetadata`, cumulative so far. The last event carries `finishReason` and the `thoughtSignature`, on its text part. With `includeThoughts: true` and level `LOW`, the stream sent no thought part while `thoughtsTokenCount` was `140`.
- Probe: the `x-gemini-service-tier` header is present on every `generateContent` reply, including `400` replies.

## Finish and block reasons

`finishReason` values: `STOP`, `MAX_TOKENS`, `SAFETY`, `RECITATION`, `LANGUAGE`, `OTHER`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `MALFORMED_FUNCTION_CALL`, `IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`, `IMAGE_OTHER`, `NO_IMAGE`, `IMAGE_RECITATION`, `UNEXPECTED_TOOL_CALL`, `TOO_MANY_TOOL_CALLS`, `MISSING_THOUGHT_SIGNATURE`, `MALFORMED_RESPONSE`, `ESCALATION`, `PUP_LIMITED_DISABLED`, `CONTINUATION`. Docs \[/api-reference/generate-content/generate-content]

`promptFeedback.blockReason` values: `SAFETY`, `OTHER`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `IMAGE_SAFETY`. A blocked prompt returns no candidates.

- `CONTINUATION`: the reply hit the per-request cap while `maxOutputTokens` budget remains. Resend the same request with the returned `continuationToken`. `maxOutputTokens` is cumulative across hops and must rise or be omitted. Docs \[/api-reference/generate-content/generate-content]
- `MAX_TOKENS` while reasoning returns truncated or empty output and still bills the thinking tokens. Docs \[/docs/thinking?generate-content=true]

## Thinking

- Gemini 4, 3 and 2.5 models think. Gemini 4 and 3 take `thinkingLevel`; Gemini 2.5 takes `thinkingBudget` and refuses `thinkingLevel`. Docs \[/docs/thinking?generate-content=true]
- `thinkingLevel` is required for Gemini 4 and recommended for Gemini 3. Per-model levels and defaults are in the "Models" table.
- Thinking cannot be turned off on Gemini 4. Gemini 3 Flash and Flash-Lite have no full off; `minimal` means the model likely does not think. `minimal` is unsupported on Gemini 4 and `gemini-3.8-flash`.
- On Gemini 4, `thinkingBudget` is deprecated. Sent alone it maps to the nearest level with a warning; sent with `thinkingLevel` it answers `400`.
- `thinkingBudget: 0` turns thinking off and `-1` makes it dynamic on 2.5 models. `gemini-2.5-flash-lite` takes `512` to `24576` and does not think by default.
- Changing `thinkingLevel` invalidates the whole implicit cache. Docs \[/docs/caching?generate-content=true]
- `includeThoughts: true` returns thought summaries as `text` parts with `thought: true`. Levels and budgets apply to the raw thoughts, not the summaries. Docs \[/docs/thinking?generate-content=true]
- Probe: `gemini-4-hydrogen` and `gemini-4-neon` take `XHIGH`. `gemini-4-carbon` answers `400` "Thinking level XHIGH is not supported for this model". `MINIMAL` answers the same `400` on Hydrogen and Neon.
- Probe: `thinkingBudget` with `thinkingLevel` answers `400` "You can only set only one of thinking budget and thinking level." `thinkingBudget: 0` alone on Hydrogen answers `200` and still thinks.
- Probe: Gemini 4 and `gemini-3.6-flash` think when `thinkingConfig` is absent. On a short arithmetic task Hydrogen spent about the same thought tokens at the default, `LOW`, `MEDIUM` and `HIGH`. `XHIGH` with `maxOutputTokens: 8192` spent all `8192` on thoughts and finished `MAX_TOKENS` with no text and no `CONTINUATION`.
- Probe: `includeThoughts: true` on a non-stream Hydrogen reply returns one `thought: true` part, then the answer part carrying the signature.

### Thought signatures and replay

- A signature is an opaque `thoughtSignature` on a response part. Return every part exactly as received, in its original part. Do not merge a signed part with another part, and do not concatenate signed parts. Docs \[/docs/thought-signatures?generate-content=true]
- Gemini 4 and 3 put a signature on the first `functionCall` part of each step. With parallel calls only the first call carries one. Without a function call, the signature sits on the last part.
- Validation covers the current turn: every model `functionCall` after the most recent user message with standard content. A missing signature on the first call of any step in that turn answers `400` (Gemini 3 wording: `Function call ... is missing a thought_signature`). Earlier turns are not validated. The `minimal` level is not exempt.
- Signatures on non-call parts are recommended, not enforced; omitting them may lower quality.
- Gemini 2.5 puts its signature on the first part of any type, and returning it is optional.
- Probe: a replayed `functionCall` with no signature answers `400 INVALID_ARGUMENT` "Function call is missing a thought_signature in functionCall parts" on `gemini-4-hydrogen` and on `gemini-3.1-flash-lite`.
- Function calls the API did not generate can carry `context_engineering_is_the_way_to_go` or `skip_thought_signature_validator` as the signature to skip validation.
- Parallel results must follow all calls: `FC1 + signature, FC2, FR1, FR2`. Interleaving `FC1, FR1, FC2, FR2` answers `400`.
- When streaming a reply with no function call, the signature may arrive on a part with empty text; read until `finishReason`.

## Tools and function calling

`Tool` members: `functionDeclarations[]`, `googleSearch{timeRangeFilter, searchTypes{webSearch, imageSearch}}`, `googleSearchRetrieval` (legacy dynamic retrieval), `codeExecution`, `urlContext`, `fileSearch{fileSearchStoreNames, topK, metadataFilter}`, `googleMaps{enableWidget}`, `computerUse`, `mcpServers[]`. Docs \[/api-reference/generate-content/generate-content]

- `FunctionDeclaration`: `name` (`a-z`, `A-Z`, `0-9`, `_`, `:`, `.`, `-`; at most `128` chars), `description`, `parameters` (OpenAPI subset `Schema`) or `parametersJsonSchema` (JSON Schema; the two are exclusive), `response` or `responseJsonSchema`, `behavior` (Live only).
- The docs print no cap on the declaration count. They advise an active set of `10` to `20` tools. Docs \[/docs/function-calling?generate-content=true]
- Probe: `gemini-3.1-flash-lite` takes `129` and `600` declarations in one request with `200`.
- `functionCallingConfig.mode`: `AUTO` (default with function tools only), `ANY` (always a call), `NONE` (no calls), `VALIDATED` (call or text, with schema-constrained calls; the default when built-in tools or structured output join function tools). `allowedFunctionNames` holds only with `ANY` or `VALIDATED`.
- The API returns an `id` on every `functionCall` for Gemini 3; echo it on the matching `functionResponse`.
- Parallel and compositional calling serve on every listed text model. The request has no switch to disable parallel calls.
- Multimodal function responses (images, PDF, Office files, audio, video in `functionResponse.parts`) serve on Gemini 3 and newer; `{"$ref": "<displayName>"}` in `response` points at a part.
- With built-in tools beside function tools, a turn may mix `functionCall`, `toolCall` and `toolResponse` parts in any order.
- Large or deep schemas with `ANY` mode can be refused with `400 INVALID_ARGUMENT` when the compiled grammar exceeds its state limits.

### Built-in tools

| Tool | Facts | Source |
| - | - | - |
| `googleSearch` | Returns `groundingMetadata` (`groundingChunks`, `groundingSupports`, `webSearchQueries`, `searchEntryPoint`). Gemini 3 and newer: `5,000` free search queries a month across those models, then `$14` per `1,000` queries, capped at `1,500` requests a day per project. Gemini 2.5: `1,500` RPD free, then `$35` per `1,000` grounded prompts. Billed queries can exceed `webSearchQueries` | Docs \[/docs/google-search?generate-content=true, /docs/pricing] |
| `codeExecution` | Python 3.10 or later with numpy available (`ExecutableCode.language` `PYTHON`); `30` s runtime; up to `5` regeneration retries. Code and results bill as output when created and as input when reused | Docs \[/docs/code-execution?generate-content=true] |
| `urlContext` | Up to `20` URLs per request, `34` MB per URL; fetched content bills as input tokens. `urlContextMetadata.urlMetadata[].urlRetrievalStatus`: `SUCCESS`, `ERROR`, `PAYWALL`, `UNSAFE` | Docs \[/docs/url-context?generate-content=true] |
| `googleMaps` | `5,000` free a month on Gemini 3 and newer, then `$14` per `1,000` | Docs \[/docs/pricing] |
| `fileSearch` | Embeddings bill at the embedding rates; retrieved chunks bill as input | Docs \[/docs/pricing] |

Gemini 4 and 3 combine built-in tools with function calling and with structured output. Docs \[/docs/tool-combination, /docs/structured-output?generate-content=true]

## Structured output

- Set `responseMimeType: "application/json"` and `responseJsonSchema`. The model emits keys in schema order. Docs \[/docs/structured-output?generate-content=true]
- Supported keywords: `type` (`string`, `number`, `integer`, `boolean`, `object`, `array`, `null`, or a type array with `"null"`), `title`, `description`, `properties`, `required`, `additionalProperties`, `enum`, `format` (`date-time`, `date`, `time`), `minimum`, `maximum`, `items`, `prefixItems`, `minItems`, `maxItems`, plus `anyOf`, `$defs` and `$ref`.
- Unsupported keywords are ignored, not refused. A schema whose compiled grammar exceeds its limits on states, branching or depth answers `400 INVALID_ARGUMENT`.
- Recursion is allowed when the recursive reference is optional or nullable.
- Streamed structured output arrives as partial JSON strings that concatenate to the final object.
- Structured output with tools serves on Gemini 4 and Gemini 3 only (preview).
- Gemini 2.0 needs an explicit `propertyOrdering`.
- The reference describes the legacy `responseSchema` (OpenAPI subset `Schema`: `type`, `format`, `nullable`, `enum`, `items`, `minItems`, `maxItems`, `properties`, `required`, `anyOf`, `propertyOrdering`, `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`, `default`). Docs \[/api-reference/generate-content/generate-content]
- The package sends `responseJsonSchema` and `parametersJsonSchema`, never the OpenAPI form. Package `@ai-sdk/google` (its language model and tool preparation sources)

## Safety

- Adjustable categories: `HARM_CATEGORY_HARASSMENT`, `_HATE_SPEECH`, `_SEXUALLY_EXPLICIT`, `_DANGEROUS_CONTENT`, `_JAILBREAK`. The request prose also names `_CIVIC_INTEGRITY`. Docs \[/api-reference/generate-content/generate-content]
- Thresholds: `OFF`, `BLOCK_NONE`, `BLOCK_ONLY_HIGH`, `BLOCK_MEDIUM_AND_ABOVE`, `BLOCK_LOW_AND_ABOVE`, `HARM_BLOCK_THRESHOLD_UNSPECIFIED`.
- The default threshold is `OFF` for Gemini 2.5 and later. Blocking keys on probability, not severity. Docs \[/docs/safety-settings?generate-content=true]
- Core harms such as child safety are always blocked and cannot be adjusted.
- `SafetyRating`: `category`, `probability` (`NEGLIGIBLE`, `LOW`, `MEDIUM`, `HIGH`), `blocked`.
- Less restrictive settings may draw a terms review. Docs \[/docs/terms]
- The package also accepts `HARM_CATEGORY_IMAGE_*` categories the Gemini API reference does not list. Package `@ai-sdk/google` (its language model options schema)

## Context caching

### Implicit

- On by default for Gemini 2.5 and newer. No setup, no storage fee, no write surcharge, no hit guarantee. Docs \[/docs/caching?generate-content=true]
- Discount: `95%` on Gemini 4 at every tier. `90%` on `gemini-3.8-flash` and `gemini-3.6-flash` at every tier. `gemini-3.1-pro-preview`: `90%` on Standard and Priority, `80%` on Flex and Batch.
- Minimum prefix: `4,096` tokens on Gemini 4, `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-3.1-pro-preview`. The page states no minimum for the other models.
- Entries live in memory, per project, with a best-effort TTL of up to `24` hours. Keep-alive requests do not guarantee retention.
- Gemini 4 always processes at least the last `2,050` tokens of a request at the full input rate. A follow-up turn reuses the whole previous request only when it adds at least `2,050` tokens.
- Gemini 4 serializes a request as: thinking config, structured-output instructions and server tools, function declarations, system instruction, then contents oldest first. A response schema lands just before the latest user turn. Changing `thinkingLevel` invalidates everything; changing tools invalidates the system instruction and the history.
- Hits report in `usageMetadata.cachedContentTokenCount`.
- Probe: a stable prefix of about `16,700` tokens, sent three times `8` s apart, hit from the second call on `gemini-3.1-flash-lite` (`14,310` cached) and on `gemini-4-hydrogen` (`14,721` cached). Hits add `cacheTokensDetails`.

### Explicit (`cachedContents`)

- `v1beta` only, in beta. Served on Gemini 3 and 2.5. Not supported on Gemini 4. Docs \[/docs/caching?generate-content=true]
- Create body: `model` (required, immutable), `ttl` or `expireTime`, `displayName` (at most `128` chars), `systemInstruction`, `contents`, `tools`, `toolConfig`. Output adds `name`, `createTime`, `updateTime`, `usageMetadata.totalTokenCount`. Only the expiration can change after create. Docs \[/api-reference/caching/create-cached-content, /api-reference/caching/update-cached-content]
- TTL defaults to `1` hour, with no minimum or maximum.
- A request that names `cachedContent` gets no implicit caching; its extra input bills at the standard rate.
- Billing: cached tokens at the context-caching rate when read, plus storage per million tokens per hour (see "Pricing").

## Multimodal input

| Method | Limit | Source |
| - | - | - |
| Inline `inlineData` | `100` MB per request; `50` MB for PDFs | Docs \[/docs/file-input-methods?generate-content=true] |
| Files API | `2` GB per file, `20` GB per project, deleted after `48` hours | Docs \[/docs/files?generate-content=true] |
| GCS registration (`files:register`) | `2` GB per file, no project cap | Docs \[/docs/file-input-methods?generate-content=true] |
| Public or signed HTTPS URL | `15` MB per file; content-moderation check; failure shows `URL_RETRIEVAL_STATUS_UNSAFE` | Docs \[/docs/file-input-methods?generate-content=true] |
| YouTube URL | Public videos, preview; free tier `8` hours a day | Docs \[/docs/video-understanding?generate-content=true] |

- `File` fields: `name`, `displayName`, `mimeType`, `sizeBytes`, `createTime`, `updateTime`, `expirationTime`, `uri`, `downloadUri`, `state` (`PROCESSING`, `ACTIVE`, `FAILED`), `source` (`UPLOADED`, `GENERATED`, `REGISTERED`), `videoMetadata.videoDuration`, `error`. Docs \[/api-reference/files/get-file]
- Probe: inline PDF (`application/pdf`) and inline WAV (`audio/wav`) answer `200` on `gemini-3.1-flash-lite` and `gemini-4-hydrogen`; both models read the PDF text back.
- Images: up to `3,600` image files per request. Docs \[/docs/image-understanding?generate-content=true]
- Audio: up to `9.5` hours of audio per prompt. Docs \[/docs/audio?generate-content=true]
- Video: up to `10` videos per request on Gemini 2.5 and later. A `1M`-window model takes about `3` hours of video at low resolution, `1` hour at default. Docs \[/docs/video-understanding?generate-content=true]
- Documents: up to `1,000` PDF pages or `2,000` Office pages per document. Docs \[/docs/document-processing?generate-content=true]
- Token cost per item on Gemini 4 and 3: image `1120` at default and `HIGH`, `560` at `MEDIUM`, `280` at `LOW`, `2240` at `ULTRA_HIGH`; video `70` per frame (`280` at `HIGH`); audio `25` per second; PDF `560` per page at default. Gemini 2.5: image `258` per `768` px tile, audio `32` per second. Docs \[/docs/media-resolution?generate-content=true, /docs/tokens?generate-content=true]
- The URL method fetches `text/html`, `text/css`, `text/plain`, `text/xml`, `text/csv`, `text/rtf`, `text/javascript`, `application/json`, `application/pdf`, `image/bmp`, `image/jpeg`, `image/png`, `image/webp`, common audio types and common video types. Docs \[/docs/file-input-methods?generate-content=true]

## Image generation

- Request image output with `responseModalities: ["TEXT", "IMAGE"]` or `["IMAGE"]`, sized by `imageConfig`. Docs \[/docs/image-generation?generate-content=true]
- Up to `14` reference images. Nano Banana 2.1 and 3.1 Flash Image take up to `10` object and `4` character references; 3 Pro Image takes `6` object, `5` character and `3` style references.
- `512` size: `gemini-3.1-flash-image` only. The `1:4`, `4:1`, `1:8`, `8:1` ratios: Nano Banana 2.1 and 3.1 Flash Image. `gemini-3.1-flash-lite-image` takes `1K` only.
- Image output bills per token: `1120` tokens at `1K`, `1680` at `2K`, `2000` to `3780` at `4K` depending on model. Docs \[/docs/pricing]
- Every generated image carries a SynthID watermark.

## Embeddings

- Request: `model`, `content` (`Content`), `embedContentConfig{title, taskType, autoTruncate, outputDimensionality, documentOcr, audioTrackExtraction}`. Docs \[/api-reference/embeddings/embed-content]
- `taskType`: `RETRIEVAL_QUERY`, `RETRIEVAL_DOCUMENT`, `SEMANTIC_SIMILARITY`, `CLASSIFICATION`, `CLUSTERING`, `QUESTION_ANSWERING`, `FACT_VERIFICATION`, `CODE_RETRIEVAL_QUERY`, `TASK_TYPE_UNSPECIFIED`.
- Response: `embedding{values, shape}` (single) or `embeddings[]` in request order (batch), plus `usageMetadata{promptTokenCount, promptTokenDetails[]}` with per-modality counts.
- `outputDimensionality` truncates from the end. Recommended sizes `768`, `1536`, `3072`. `gemini-embedding-2` renormalizes truncated vectors; `gemini-embedding-001` needs manual normalization below `3072`. Docs \[/docs/embeddings]
- `gemini-embedding-2` refuses `taskType`; put the task in the text as `task: <name> | query: <content>` (queries) or the matching document form. `gemini-embedding-001` takes `taskType`.
- `gemini-embedding-2` limits: `8,192` input tokens across modalities, silently truncated past that; up to `6` images (PNG, JPEG); audio up to `180` s (MP3, WAV); video up to `120` s (MP4, MOV), at most `32` frames, audio track ignored; `1` PDF of up to `6` pages, `258` tokens per page plus its text. OCR on PDFs is always on in the Developer API.
- Several parts in one `Content` give one aggregated vector; several `Content` objects give one vector each.
- The docs print no per-call input count for `batchEmbedContents`. The package splits at `100` inputs per call. Package `@ai-sdk/google` (its embedding model source)
- The package sends `taskType` and `outputDimensionality` at the request top level, not inside `embedContentConfig`.
- Probe outranks Docs: the top-level spelling is the one the API honors. On `gemini-embedding-001`, top-level `outputDimensionality: 768` returns `768` values and top-level `taskType` changes the vector (query against document cosine `0.877`). The same fields inside `embedContentConfig` are ignored: `3072` values, identical for both task types. `batchEmbedContents` honors the top level the same way.
- Probe: `gemini-embedding-001` at `768` returns an unnormalized vector (norm about `0.587`); `gemini-embedding-2` returns unit vectors at every width.
- Probe: `gemini-embedding-2` takes a top-level `taskType` with `200`; it does not refuse it.
- Probe: `gemini-embedding-001` replies carry no `usageMetadata`. `gemini-embedding-2` replies carry `usageMetadata{promptTokenCount, promptTokenDetails[]}`.

## Token counting

- Request: `contents[]`, or `generateContentRequest` (a full request; `contents` is then ignored). Docs \[/api-reference/tokens/count-tokens]
- Response: `totalTokens`, `cachedContentTokenCount`, `promptTokensDetails[]`, `cacheTokensDetails[]`.
- Text runs about `4` characters per token. Docs \[/docs/tokens?generate-content=true]

## Pricing

Per 1M tokens in USD, paid tier. Batch and Flex are half of Standard; Priority is the column shown. Output includes thinking tokens. Docs \[/docs/pricing]

| Model | Input | Output | Cache read | Storage per 1M tokens per hour | Priority input / output |
| - | - | - | - | - | - |
| `gemini-4-carbon`, `gemini-4-argon` | 4.00 | 20.00 | 0.20 | none, implicit only | 7.20 / 36.00 |
| `gemini-4-neon` | 3.00 | 15.00 | 0.15 | none, implicit only | 5.40 / 27.00 |
| `gemini-4-hydrogen` | 1.50 | 7.50 | 0.075 | none, implicit only | 2.70 / 13.50 |
| `gemini-3.8-flash`, `gemini-3.6-flash` | 0.75, then 1.50 | 3.75, then 7.50 | 0.075, then 0.15 | 0.50, then 1.00 | 1.35 / 6.75, then double |
| `gemini-3.5-flash-lite` | 0.30 | 2.50 | 0.03 | 1.00 | 0.54 / 4.50 |
| `gemini-3.1-pro-preview` | 2.00; 4.00 above `200k` | 12.00; 18.00 above `200k` | 0.20; 0.40 above `200k` | 4.50 | 3.60 / 21.60; 7.20 / 32.40 above `200k` |
| `gemini-3.1-flash-lite` | 0.25; audio 0.50 | 1.50 | 0.025; audio 0.05 | 1.00 | 0.45 / 2.70 |
| `gemini-3-flash-preview` | 0.50; audio 1.00 | 3.00 | 0.05; audio 0.10 | 1.00 | 0.90 / 5.40 |
| `gemini-2.5-flash-lite` | 0.10; audio 0.30 | 0.40 | 0.01; audio 0.03 | 1.00 | 0.18 / 0.72 |
| `gemini-embedding-2` | text 0.20, image 0.45, audio 6.50, video 12.00 | none | none | none | none |
| `gemini-embedding-001` | 0.15 | none | none | none | none |

- "then" means the rate stepping up on `2027-01-01`.
- The `200k` step on `gemini-3.1-pro-preview` keys on prompt length. On Batch and Flex the cached rate stays at the Standard cached rate.
- Gemini 4 Carbon, Neon and Argon have no free tier. Gemini 4 bills every token it processes, including the tool system instructions and function declarations that grounding adds.
- Image models: `gemini-nano-banana-2.1` input 1.50, text output 7.50, image output 30.00; `gemini-3.1-flash-image` input 0.50, text output 3.00, image output 60.00; `gemini-3.1-flash-lite-image` input 0.25, text output 1.50, image output 30.00; `gemini-3-pro-image` input 2.00, text output 12.00, image output 120.00; `gemini-2.5-flash-image` input 0.30, about 0.039 per image.
- Speech models: `gemini-3.8-flash-tts` input 0.50, audio output 9.00, both doubling on `2027-01-01`; `gemini-3.8-flash-lite-tts` input 0.50, audio output 6.00, same step. Audio runs `25` tokens per second.
- Batch API is `50%` off. Flex is `50%` off with best-effort latency and no fallback to Standard. Priority is `75%` to `100%` above Standard. Docs \[/docs/flex-inference?generate-content=true, /docs/priority-inference?generate-content=true]
- Gemini 2.5 Flash, 2.5 Pro, 3.5 Flash and 3.7 Flash have no price row. The table in "Ids the docs say serve another model" shows which still serve and on what.

## Rate limits

- Limits measure RPM, input TPM and RPD per project, per model; image models add IPM. RPD resets at midnight Pacific time. Preview models have tighter limits. Docs \[/docs/rate-limits]
- Spend limits over a rolling `10`-minute window: Tier 1 `$10`, Tier 2 and Tier 3 `$200`. Cached input counts at the cached rate toward spend and at full count toward TPM.
- Tiers: Free; Tier 1 needs a linked billing account; Tier 2 needs `$100` paid plus `3` days; Tier 3 needs `$1,000` paid plus `30` days.
- Per-model numbers live in AI Studio, not in the docs.
- Priority has its own limit, `0.3x` the Standard limit, and counts toward the interactive total. Flex counts toward the general limits. Batch has separate limits, with `100` concurrent batch requests. Docs \[/docs/priority-inference?generate-content=true, /docs/flex-inference?generate-content=true]
- The docs name no rate-limit response headers. Flex suggests the `X-Server-Timeout` request header (seconds, default `600`) and client timeouts of `10` minutes or more.

## Errors

`generateContent` errors carry `{error: {code, message, status, details[]}}` with the gRPC status name in `status`. Docs \[/docs/api-errors?generate-content=true]

| HTTP | Status | Meaning | Retry |
| - | - | - | - |
| 400 | `INVALID_ARGUMENT` | Malformed body, unknown field, bad key (`ErrorInfo.reason` `API_KEY_INVALID`), schema over grammar limits, missing thought signature | No |
| 400 | `FAILED_PRECONDITION` | Free tier unavailable in the region and billing not enabled | No |
| 402 | `RESOURCE_EXHAUSTED` | Prepay credit balance depleted | No |
| 403 | `PERMISSION_DENIED` | Key lacks permission, leaked or blocked key, project needs verification (`FREE_TIER_VERIFICATION_REQUIRED`), project restricted, unpaid balance, tuned model needs OAuth | No |
| 404 | `NOT_FOUND` | Referenced file or resource not found | No |
| 429 | `RESOURCE_EXHAUSTED` | RPM, TPM, RPD or spend limit | Yes, with backoff |
| 499 | `CANCELLED` | Client closed the connection | No |
| 500 | `INTERNAL` | Server error, also an over-long context | Yes |
| 503 | `UNAVAILABLE` | Overloaded; also Flex at capacity | Yes |
| 504 | `DEADLINE_EXCEEDED` | Prompt too large to finish in time | Yes, with a longer timeout |

- Probe: a wrong or malformed key answers `400 INVALID_ARGUMENT` with `details[]` holding `ErrorInfo{reason: "API_KEY_INVALID", domain: "googleapis.com"}` and a `LocalizedMessage`, on `generateContent` and on `models.list`.
- Probe: a `403 PERMISSION_DENIED` that is not about the key carries no `details[]`. A missing `cachedContents/{id}` answers "CachedContent not found (or permission denied)"; a missing `files/{id}` answers "You do not have permission to access the File ... or it may not exist." Only the `ErrorInfo.reason` tells a key fault from a resource fault.
- Probe: an unknown id answers `404 NOT_FOUND` "is not found for API version v1beta". A deprecated id answers `404 NOT_FOUND` naming its replacement. `GET /v1beta/tunedModels/{id}` answers `501 UNIMPLEMENTED`.
- Retry `429`, `408` and `5xx` with exponential backoff and jitter. Do not retry `400`, `402` or `403`. Docs \[/docs/troubleshooting]
- `BlockedReason.OTHER` may mean a terms violation.
- The Interactions API uses a different error body (`{code, message}` with `snake_case` codes such as `rate_limit_exceeded`, `quota_exceeded`, `model_not_found`, `payment_required`). Docs \[/docs/api-errors]

## OpenAI-compatible layer

- Base `https://generativelanguage.googleapis.com/v1beta/openai/`, serving chat completions, embeddings, images, videos and the model list. Docs \[/docs/openai]
- `reasoning_effort` maps to `thinking_level` on Gemini 4 and 3 and to a budget on Gemini 2.5. `xhigh` maps to `xhigh` on `gemini-4-neon` and `gemini-4-hydrogen` only. `none` disables thinking on 2.5 only. Gemini fields ride `extra_body.google` (for example `thinking_config`, `cached_content`).
- The shipped `google` provider row uses this layer through its compat route (`path: /v1beta/openai`, second entry in `packages/contracts/src/inference/builtin-providers.ts`). The layer is reached two ways — that route and a user's `custom-openai` row pointed at it; curated rows in `packages/inference/src/capability/sources/curated/google.ts` describe both scopes, and each compat fact holds on both.

## Endpoints not modelled

These share the key and the base. No route or capability row reads them.

| Endpoint | Path |
| - | - |
| Interactions | `/v1beta/interactions` |
| Live and Live Music | WebSocket `BidiGenerateContent`, `BidiGenerateMusic` |
| Ephemeral tokens | `POST /v1beta/auth_tokens` (`createToken`) |
| Batch generate and batch embed | `models/{model}:batchGenerateContent`, `models/{model}:asyncBatchEmbedContent`, `/v1beta/batches` |
| Explicit cache CRUD | `/v1beta/cachedContents` |
| Files | `/upload/v1beta/files`, `/v1beta/files` |
| File Search | `/v1beta/fileSearchStores` and its documents |
| Count tokens | `models/{model}:countTokens` |
| Agents, environments, triggers, webhooks, credentials | `/v1beta/agents` and siblings |
| Voices | `/v1beta/voices` |
| Decisions | Decisions API (`gemini-decision-1`) |

## Shared SDK transport (`@ai-sdk/google`, pinned in `pnpm-workspace.yaml`)

These are the package's standing behaviors on the generate route. They decide what the vendor ever sees.

- The package holds a per-model capability matrix. For an id outside it, cells read as unknown.
- Penalties: the matrix marks `presencePenalty` and `frequencyPenalty` Vertex-only for every current Gemini model. The package drops them on the Gemini API with an `unsupported` warning.
- `thinkingLevel` accepts `minimal`, `low`, `medium`, `high` and `xhigh`. A caller's explicit `thinkingConfig` wins over the package's own reasoning mapping.
- Structured output rides `responseJsonSchema` after `sanitizeResponseJsonSchema`. A JSON schema beside function tools becomes a synthetic `json` function tool when the matrix says the model cannot combine them, or when the tool choice is forced. Gemini 3 combines them only under `AUTO`.
- Long decode: a `CONTINUATION` finish is resent with its token automatically, in streaming and non-streaming calls. Usage of all hops is summed, `promptTokenCount` included. A `MAX_TOKENS` finish exposes `continuationToken` in provider metadata for a manual resume.
- Finish mapping: `CONTINUATION` and `MAX_TOKENS` to `length`; `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `IMAGE_SAFETY` to `content-filter`; `MALFORMED_FUNCTION_CALL` to `error`; everything else to `other`.
- Usage: input is `promptTokenCount + toolUsePromptTokenCount`, cache read is `cachedContentTokenCount`, output is `candidatesTokenCount + thoughtsTokenCount`; cache write is undefined. The raw object stays on `usage.raw`.
- A part carrying a key outside the package's cascade is skipped with no stream part. `packages/inference/src/backends/google/frames.ts` witnesses those parts.
- Provider options it exposes and our transport does not place: `serviceTier`, `continuationToken`, `labels`, `retrievalConfig`, `structuredOutputs`, `responseModalities` beyond images. `packages/inference/src/backends/google/options.ts` holds the placed list.
- `serviceTier` is sent as a body field; the package reads the `x-gemini-service-tier` reply header only as a fallback where the reply body states no tier, and files the result as `providerMetadata.google.serviceTier`. Our transport does not place the option: `serviceTier` rides verbatim in the connection's body extras. The runner reads the served tier from that metadata field, and reads the extras value only when neither the body nor the header names one.
- Embedding: `maxEmbeddingsPerCall` is `100`; one input calls `embedContent`, several call `batchEmbedContents`; `taskType` and `outputDimensionality` ride the top level.
