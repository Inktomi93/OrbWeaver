---
kind: law
status: active
updated: 2026-12-07
---

# OpenRouter API surface — vendor facts for every route

The mined vendor surface of the OpenRouter API: routes, fields, values, limits, usage, prices, error codes and documented interactions.
This doc is the citation home so capability work stops re-guessing it. The provider row lives in
`packages/contracts/src/inference/builtin-providers.ts`, the catalog reader in `packages/inference/src/catalog/readers/openrouter.ts`,
and the capability tiers in `packages/inference/src/capability/sources/`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://openrouter.ai/docs> (per-page path below) | What the vendor promises |
| Spec | The published OpenAPI document `https://openrouter.ai/docs/openapi/openapi.yaml`, read schema by schema | The exact field list and enums |
| Probe | The public `GET https://openrouter.ai/api/v1/models`, and live calls with an operator inference key recorded under "Probe log" | What the vendor does |
| Package | Published sources of `@ai-sdk/openai-compatible`, the package the chat route runs on | Cross-check only |

Probe outranks Docs, and Spec outranks a guide page's prose. Where they disagree, the row says so.
Every `Docs` path below hangs off `https://openrouter.ai/docs`. Every route path hangs off the base `https://openrouter.ai/api/v1`.
The API changelog (Docs \[/changelog]) is generated from Spec diffs; a field change shows there first.

## Routes and base paths

| Route | Path | Shape | Source |
| - | - | - | - |
| Chat completions | `POST /chat/completions` | OpenAI Chat Completions plus OpenRouter fields | Spec, Docs \[/api/api-reference/chat/create-a-chat-completion] |
| Responses | `POST /responses` | OpenAI Responses, stateless | Spec, Docs \[/api_reference/responses/overview] |
| Messages | `POST /messages` | Anthropic Messages plus OpenRouter fields | Spec, Docs \[/api/api-reference/anthropic-messages/create-a-message] |
| Completions | `POST /completions` | Listed in model rows; no reference page and no Spec path | Probe, Docs \[/api_reference/models] |
| Embeddings | `POST /embeddings` | OpenAI embeddings plus multimodal and contextual input | Spec, Docs \[/api_reference/embeddings] |
| Rerank | `POST /rerank` | Cohere-style rerank | Spec, Docs \[/api/api-reference/rerank/submit-a-rerank-request] |
| Images | `POST /images` | Unified image generation | Spec, Docs \[/guides/overview/multimodal/image-generation] |
| Speech, transcription | `POST /audio/speech`, `POST /audio/transcriptions` | Unified TTS and STT | Spec |
| Video | `POST /videos`, `GET /videos/{jobId}` | Asynchronous job | Spec |
| Batches | `/batches` and its children | Asynchronous batch of the three inference shapes | Spec, Docs \[/batch-quickstart] |
| Presets | `POST /presets/{slug}/chat/completions`, `/messages`, `/responses` | A saved request body | Spec |

- Regional bases `https://eu.openrouter.ai/api/v1` and `https://us.openrouter.ai/api/v1` keep inference in a region. Docs \[/guides/features/in-region-routing]
- Every inference route takes the same `provider` routing object, the `models` fallback list, `plugins`, `session_id`, `user`, `trace` and `metadata`. Spec
- Each catalog row's `endpoints` array names the request paths that serve the model. Probe: text models list chat completions, completions, messages and responses; a `:batch` row lists only `/api/v1/batches`.

## Authentication and keys

- Inference keys go in `Authorization: Bearer <key>`. Docs \[/api_reference/authentication]
- Management keys serve administrative routes only and cannot call completion endpoints. Docs \[/guides/overview/auth/management-api-keys]
- The docs say `GET /credits` requires a management key. Spec (`/credits` description), Docs \[/api/api-reference/credits/get-remaining-credits]
- Probe outranks Docs: an inference key (`GET /key` reports `is_management_key: false`) reads `GET /credits` with `200` and `{data: {total_credits, total_usage}}`.
- `GET /key` answers for the key that calls it: limit, remaining limit, usage by day, week and month, BYOK usage, free-model daily quota, budgets, management flag and expiry. `rate_limit` is legacy and always `-1`. Spec, Docs \[/api_reference/limits]
- A key past its expiry answers `401` with the message `API key expired`. Docs \[/guides/overview/auth/management-api-keys]
- BYOK: a provider key the user stores at OpenRouter. OpenRouter charges 5% of the normal OpenRouter price, and BYOK endpoints are tried before shared capacity unless `provider.order` says otherwise. Docs \[/guides/overview/auth/byok]

## Request headers

| Header | Effect | Source |
| - | - | - |
| `HTTP-Referer` | App URL; required for app attribution | Docs \[/app-attribution] |
| `X-OpenRouter-Title` | App display name; `X-Title` is accepted | Docs \[/app-attribution] |
| `X-OpenRouter-Categories` | App categories | Docs \[/app-attribution] |
| `x-session-id` | Same as the body `session_id` | Docs \[/guides/best-practices/prompt-caching] |
| `x-anthropic-beta` | Passes an allowlisted Anthropic beta: `interleaved-thinking-2025-05-14`, `structured-outputs-2025-11-13` | Docs \[/guides/routing/provider-selection] |
| `X-OpenRouter-Metadata: enabled` | Adds `openrouter_metadata` to the result; `X-OpenRouter-Experimental-Metadata` is the legacy spelling | Spec |
| `X-OpenRouter-Cache`, `-Cache-TTL`, `-Cache-Clear` | Response caching on, its TTL in seconds, a forced refresh | Docs \[/guides/features/response-caching] |

## Chat completions request

Field list from Spec `ChatRequest`. Ranges are the Spec descriptions.

| Field | Values | Notes |
| - | - | - |
| `model`, `models` | Model id; fallback id list | `models` tries the next id on any error. Docs \[/guides/routing/model-fallbacks] |
| `messages` | Roles `system`, `developer`, `user`, `assistant`, `tool` | At least one |
| `temperature` | 0 to 2 | |
| `top_p` | 0 to 1 | |
| `top_k` | integer | Not every provider takes it |
| `min_p`, `top_a` | 0 to 1 | Not every provider takes them |
| `frequency_penalty`, `presence_penalty` | -2 to 2 | |
| `repetition_penalty` | 0 to 2, 1.0 is none | |
| `seed`, `logit_bias` | integer; token map | |
| `logprobs`, `top_logprobs` | boolean; 0 to 20 | |
| `max_completion_tokens` | integer | |
| `max_tokens` | integer | Deprecated for `max_completion_tokens`; some providers enforce a minimum of 16 |
| `stop` | string or up to 4 strings | |
| `stream`, `stream_options.include_usage` | boolean | `include_usage` is deprecated and has no effect |
| `response_format` | `text`, `json_object`, `json_schema`, `grammar`, `python` | See Structured output |
| `tools`, `tool_choice`, `parallel_tool_calls` | See Tool calling | |
| `reasoning`, `reasoning_effort` | See Reasoning | |
| `prediction` | `{type: "content", content}` | Predicted output |
| `modalities` | `text`, `image`, `audio` | Output modalities |
| `image_config` | Provider-specific map | Image output options |
| `cache_control`, `prompt_cache_key`, `prompt_cache_options` | See Prompt caching | |
| `service_tier` | `auto`, `default`, `fast`, `flex`, `priority`, `scale`, `ultrafast` | `fast` aliases `priority` |
| `provider`, `plugins` | See Provider routing and Plugins | |
| `session_id` | string, at most 256 chars | Sticky routing key and observability group |
| `user` | string | Per-end-user id for abuse isolation |
| `metadata` | Up to 16 pairs, 64-char keys, 512-char values | |
| `trace` | Map | Observability keys |
| `debug.echo_upstream_body` | boolean | Streaming only; see Streaming |
| `deferred_tools`, `stop_server_tools_when` | Objects | Router-side tool loading and server-tool loop stops |
| `route` | `fallback`, `sort` | Deprecated alias of `provider.sort.partition` |

- `verbosity` is not in the chat request schema. The parameters page defines it (`low`, `medium`, `high`, `xhigh`, `max`), and catalog rows list it. On Anthropic models it maps to `output_config.effort`; `xhigh` needs Opus 4.7 or later and `max` needs Opus 4.6 or later. Docs \[/api_reference/parameters], Spec, Probe.
- A parameter the chosen upstream does not support is ignored and the rest are forwarded. `provider.require_parameters: true` instead routes only to endpoints that take every parameter, and fails when none does. Docs \[/api_reference/overview, /guides/routing/provider-selection]
- A trailing `assistant` message is a prefill on chat completions and on Responses. The page states no exceptions. Docs \[/api_reference/overview]
- Messages may carry `name`. An assistant message may carry `reasoning`, `reasoning_details`, `images`, `audio`, `refusal`, `tool_calls` and `model`. Spec
- User content parts: `text`, `image_url`, `input_audio`, `video_url` (legacy `input_video`) and `file`. Text parts take `cache_control` or `prompt_cache_breakpoint`. Spec

## Tool calling

- `tools[]` entries: a `function` tool (`name` at most 64 chars of `a-z A-Z 0-9 _ -`, `description`, `parameters`, `strict`, `defer_loading`, `cache_control`) or an OpenRouter server tool. Spec `ChatFunctionTool`
- Server tool types: `openrouter:web_search` (shorthands `web_search`, `web_search_preview`, `web_search_preview_2025_03_11`, `web_search_2025_08_26`), `openrouter:web_fetch`, `openrouter:datetime`, `openrouter:image_generation`, `openrouter:bash`, `openrouter:files`, `openrouter:fusion`, `openrouter:advisor`, `openrouter:subagent`, `openrouter:experimental__search_models`, and a dynamic type. Spec, Docs \[/guides/features/server-tools]
- `tool_choice`: `none`, `auto`, `required`, `{type: "function", function: {name}}`, or a server-tool type to force. Spec `ChatToolChoice`
- `tool_choice` in `supported_parameters` only says the parameter is accepted. The per-endpoint `supports_tool_choice` flags say which values passed testing. Spec `PublicEndpoint`
- Strict tools on Claude upstreams need `x-anthropic-beta: structured-outputs-2025-11-13`; without it OpenRouter strips `strict` and routes normally. Docs \[/guides/routing/provider-selection]
- Usage reports server-tool work in `usage.server_tool_use_details` (`tool_calls_requested`, `tool_calls_executed`, `web_search_requests`) and its price in `cost_details.server_tool_cost`. Spec

## Structured output

- `response_format.json_schema` carries `name` (at most 64 chars), `schema`, `strict` and `description`. Spec
- Support is per endpoint, not per model. Strict enforcement varies by provider: some guarantee the schema, others translate it or treat it as a hint. Docs \[/guides/features/structured-outputs]
- Catalog members `structured_outputs` and `strict_tool_schemas` mark support per endpoint. Spec `Parameter`
- The `response-healing` plugin repairs non-streaming `json_schema` and `json_object` replies. It cannot repair a reply cut by the length limit. Docs \[/guides/features/plugins/response-healing]

## Reasoning

- `reasoning` object: `effort` (`max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none`), `max_tokens`, `enabled`, `exclude`, `summary` (`auto`, `concise`, `detailed`), `mode` (`standard`, `pro`), `context` (`auto`, `all_turns`, `current_turn`). Spec
- `reasoning_effort` is a shorthand for `reasoning.effort`; the two cannot differ in one request. `effort` and `max_tokens` cannot be combined. Spec
- `enabled` alone enables reasoning at the model default. Spec, Docs \[/guides/best-practices/reasoning-tokens]
- `exclude` works on chat completions only. The Responses route ignores it and always returns reasoning items. Docs \[/guides/best-practices/reasoning-tokens]
- Output: `message.reasoning` (string) and `message.reasoning_details[]` of `reasoning.text` (with `signature`), `reasoning.summary`, `reasoning.encrypted` and `reasoning.server_tool_call`. Streams carry `delta.reasoning_details`. Spec
- Replay: send `reasoning_details` back unchanged on the assistant message, in the order received. Docs \[/guides/best-practices/reasoning-tokens]
- Probe: a stream carries one `reasoning.text` entry across many deltas, each with the same `index`, `type` and `format`; only the last carries the `signature`. See the `or-details-stream` line in "Probe log".
- Probe: a `reasoning` on an assistant tool-call row reaches the upstream as `reasoning_content` for Kimi K3, GLM 5.4, MiniMax M3.1 Flash, MiMo V2.6 Flash, Hy4 Flash and DeepSeek V4.1 Flash. See the `or-*-replay` lines in "Probe log".
- Mid-conversation effort: a content-less `system` or `developer` message with `configuration_update.reasoning.effort` on chat and Messages, or a `configuration_update` input item on Responses. It keeps the cache for earlier turns. Two adjacent updates are refused. Spec, Docs \[/guides/best-practices/reasoning-tokens]
- Probe: `anthropic/claude-sonnet-5.5` pinned to Anthropic answers `400` `Reasoning is mandatory for this endpoint and cannot be disabled` to both `reasoning: {effort: "none"}` and `reasoning: {enabled: false}`. The echoed upstream body of every chat call on Sonnet 5.5, Opus 5.5 and Fable 5.2 carries `thinking: {type: "adaptive", display: "summarized"}` with `output_config.effort`. Haiku 5.5 and Opus 4.8 take `effort: "none"` and forward `thinking: {type: "disabled"}`. See `or-chat-claude-off` in "Probe log".
- Each catalog row's `reasoning` object states `mandatory`, `supported_efforts` (null means every gateway value), `default_effort`, `default_enabled` and `supports_max_tokens`. `mandatory: true` refuses effort `none`. Spec `ModelReasoning`

## Prompt caching

- Top-level `cache_control: {type: "ephemeral", ttl: "5m"|"1h"}` asks for automatic caching: OpenRouter places the breakpoint on the last cacheable block. Spec, Docs \[/guides/best-practices/prompt-caching]
- Per-block `cache_control` sits on content parts and tools. OpenAI-style `prompt_cache_breakpoint` is interchangeable on a block. `prompt_cache_options: {mode: "explicit", ttl}` turns off OpenAI-managed breakpoints. Spec
- Sticky routing sends later requests to the same endpoint after a cached request. The key is `session_id` (or `x-session-id`), else `prompt_cache_key`, else a hash of the opening messages. It expires after 60 minutes idle. Docs \[/guides/best-practices/prompt-caching]
- Sticky routing is off when `provider.order` is set, and it activates only where cache reads cost less than prompt tokens. Docs \[/guides/best-practices/prompt-caching]
- A cancelled stream usually loses the cache discount, because the provider's final cache counts never arrive. Docs \[/guides/best-practices/prompt-caching]

| Upstream | Mode | Writes | Reads | Notes |
| - | - | - | - | - |
| Anthropic Claude | Explicit, at most four breakpoints, or top-level automatic | 1.25x (5 min), 2x (1 h) | 0.1x | Automatic form on Anthropic, Vertex, Azure, Bedrock and Claude Platform on AWS |
| OpenAI | Automatic, minimum 1024 tokens | Free before GPT-5.6; 1.25x from GPT-5.6 | 0.25x or 0.5x | Explicit breakpoints: 1.25x (30 min) or 2.5x (12 h) |
| Grok, Moonshot | Automatic | | 0.25x | |
| Groq | Automatic | | 0.5x | |
| Alibaba Qwen | Explicit on listed ids only | 1.25x | 0.1x | |
| DeepSeek, Z.AI | Automatic | Z.AI writes free | | |
| Google Gemini 2.5 and later | Implicit; explicit uses the last breakpoint only | | | Minimum 4096 tokens typical; 1024 on 2.5 Flash |

Docs \[/guides/best-practices/prompt-caching]

- Minimum cacheable Claude prompt: 512 tokens (Fable 5 and 5.1, Opus 5 and 5.5, Sonnet 5.5, Haiku 5.5); 1024 (Opus 4.8, Sonnet 5, 4.6, 4.5 and 4, Opus 4.1 and 4); 2048 (Opus 4.7, Haiku 3.5); 4096 (Opus 4.6 and 4.5, Haiku 4.5). Docs \[/guides/best-practices/prompt-caching]
- `usage.prompt_tokens_details.cache_write_tokens` appears only for models with explicit caching and a write price. Spec
- Probe: `prompt_cache_options` reaches OpenAI although the echoed upstream body omits it: `mode: "explicit"` on a GPT-6 Luna chat call wrote and read nothing on two identical requests, while the same request with no options, and with `{mode: "implicit", ttl: "30m"}`, wrote on the first and read the same count on the second. See `or-gpt6luna-cache-options` in "Probe log".
- Each endpoint row states `supports_implicit_caching`. Spec `PublicEndpoint`

## Response caching

- `X-OpenRouter-Cache: true` replays an identical earlier response from OpenRouter's own cache, before any provider. Docs \[/guides/features/response-caching]
- The key is the API key, model, endpoint type, streaming mode and a SHA-256 of the normalized body. Only `200` replies are cached. A replay ignores `temperature`. Docs \[/guides/features/response-caching]
- Response headers: `X-OpenRouter-Cache-Status` (`HIT`, `MISS`), `X-OpenRouter-Cache-TTL` (default 300 seconds) and the age and source id of a hit. Docs \[/guides/features/response-caching]

## Provider routing

The `provider` object. Spec `ProviderPreferences`, Docs \[/guides/routing/provider-selection]

| Field | Values | Meaning |
| - | - | - |
| `order` | Provider slugs | Tried in order; turns sticky routing off |
| `allow_fallbacks` | boolean, default true | Use other providers when the listed ones fail |
| `require_parameters` | boolean, default false | Route only to endpoints that take every parameter sent |
| `data_collection` | `allow` (default), `deny` | Exclude providers that store data |
| `zdr` | boolean | Zero-data-retention endpoints only |
| `enforce_distillable_text` | boolean | Models whose author allows distillation only |
| `tee` | boolean | Trusted-execution endpoints only |
| `only`, `ignore` | Provider slugs | Merged with the account lists |
| `quantizations` | `int4`, `int8`, `fp4`, `mxfp4`, `nvfp4`, `fp6`, `fp8`, `mxfp8`, `fp16`, `bf16`, `fp32`, `unknown` | Filter by quantization |
| `sort` | `price`, `throughput`, `latency`, `exacto`, or `{by, partition: "model"\|"none"}` | Disables load balancing |
| `preferred_min_throughput`, `preferred_max_latency` | Number (p50) or `{p50, p75, p90, p99}` | Soft preference; never excludes |
| `max_price` | `{prompt, completion, request, image, audio}` | USD caps; a hard filter |
| `options` | Map keyed by provider slug | Forwarded only to the matched provider |

- Model variants: `:free`, `:batch`, `:thinking` and `:extended` are catalog variants with rows of their own; `:nitro`, `:floor`, `:exacto` and `:online` are routing shortcuts. Docs \[/guides/routing/model-variants/overview]
- A `:batch` row describes batch pricing and endpoints. The Batch API takes the base slug and resolves the `:batch` entry itself. Docs \[/guides/routing/model-variants/overview, /batch-quickstart]
- A `:batch` id on chat completions answers `404` with `<id> cannot be used with the chat/completions endpoint (adapter ...)`. Probe
- Service tiers: `default`, `flex` (cheaper, lower priority), `priority` (spelled `fast` too) and `ultrafast` on some OpenAI models. Each endpoint row states the tier it sells. Docs \[/guides/features/service-tiers], Spec

## Plugins

`plugins[]` entries, each keyed by `id`. A plugin runs once per request; `enabled: false` turns an account default off. Spec, Docs \[/guides/features/plugins]

| `id` | Fields |
| - | - |
| `web` | `engine` (`native`, `exa`, `firecrawl`, `parallel`, `perplexity`), `max_results`, `max_uses`, `search_prompt`, `include_domains`, `exclude_domains`, `mode`, `user_location`, `x_search`; deprecated for the `openrouter:web_search` server tool |
| `web-fetch` | `allowed_domains`, `blocked_domains`, `max_uses`, `max_content_tokens` |
| `file-parser` | `pdf.engine` (`cloudflare-ai`, `mistral-ocr`, `native`; `pdf-text` redirects to `cloudflare-ai`) |
| `response-healing` | none |
| `context-compression` | `engine: "middle-out"` |
| `moderation` | none |
| `auto-router`, `auto-beta-router` | `allowed_models`, `excluded_models`, `cost_tier`, `pin_model` (auto-router only), deprecated `cost_quality_tradeoff` |
| `pareto-router` | `max_price`, `min_coding_score`, `price_source` |
| `fusion` | `analysis_models`, `model`, `preset`, `tools`, `max_tool_calls` |
| `switchyard-router` | `algorithm`, `judge_model` |
| `jev-router` | `models`, `allowed_models`, `excluded_models`, `cost_tier` |
| `alignment` | `rules`, `mode`, `threshold`, `instruct`, `max_retries` (beta) |
| `armor` | `classifier_context`, `mode`, `on_error`, `output_mode`, `evaluate_native_tools`, `use_cc_style_default_rules` |

## Usage and cost

| Route | Token fields | Cost fields | Source |
| - | - | - | - |
| Chat | `prompt_tokens`, `completion_tokens`, `total_tokens`; `prompt_tokens_details.{cached_tokens, cache_write_tokens, audio_tokens, video_tokens}`; `completion_tokens_details.{reasoning_tokens, audio_tokens, accepted_prediction_tokens, rejected_prediction_tokens}` | `cost`, `is_byok`, `cost_details.{upstream_inference_cost, upstream_inference_prompt_cost, upstream_inference_completions_cost, server_tool_cost}` | Spec `ChatUsage` |
| Responses | `input_tokens`, `output_tokens`, `total_tokens`; `input_tokens_details.{cached_tokens, cache_write_tokens}`; `output_tokens_details.reasoning_tokens` | `cost`, `is_byok`, `cost_details.{upstream_inference_cost, upstream_inference_input_cost, upstream_inference_output_cost, server_tool_cost}` | Spec `Usage` |
| Messages | Anthropic `usage` (`input_tokens` uncached only, `cache_read_input_tokens`, `cache_creation_input_tokens`, `cache_creation`, `iterations`, `server_tool_use`, `inference_geo`) | `cost`, `is_byok`, `cost_details` as chat | Spec |
| Embeddings | `prompt_tokens`, `total_tokens`; per-modality `prompt_tokens_details` only for mixed input | `cost`, `is_byok`, `cost_details` | Spec |
| Rerank | `total_tokens`, `search_units` | `cost` | Spec |

- Usage is always returned; `usage: {include: true}` and `stream_options.include_usage` have no effect. Spec, Docs \[/cookbook/administration/usage-accounting]
- The docs say `cost_details.upstream_inference_cost` is set only for BYOK requests. Docs \[/cookbook/administration/usage-accounting]
- Probe outranks Docs: on non-BYOK chat and Responses calls `upstream_inference_cost` is set and equals `cost`, and the prompt and completion parts sum to it.
- Probe: chat usage also carries `completion_tokens_details.image_tokens`, a key the Spec does not list. The chat result carries a top-level `provider` and `choices[].native_finish_reason`. `reasoning_details[].format` takes values such as `openai-responses-v1` and `unknown`.
- Probe: `prompt_tokens` includes cached and written tokens. A Claude call with top-level `cache_control` reported `cache_write_tokens` on the first call and the same count as `cached_tokens` on the repeat, at about a tenth of the prompt cost.
- A deferred-tools run reports totals across every upstream call in `usage.deferred_tools_details`; the native fields report only the final call. Spec
- `GET /generation?id=` returns the stored record: `total_cost`, `cache_discount`, `upstream_inference_cost`, `native_tokens_*`, `provider_name`, `provider_responses` (fallback attempts), `service_tier`, `finish_reason` and `native_finish_reason`. Spec

## Streaming

- Chat streams are server-sent events ending with `data: [DONE]`. Comment lines such as `: OPENROUTER PROCESSING` are keep-alives and are not JSON. Docs \[/api_reference/streaming]
- Responses streams end with `response.completed`, `response.incomplete` or `response.failed`; usage rides the terminal event. Spec `StreamEvents` adds OpenRouter events (`response.fusion_call.*`, `response.debug`) to the OpenAI set. Docs \[/api_reference/streaming], Spec
- Messages streams use the Anthropic events: `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta`, `message_stop`, `ping`, `error`. Spec `MessagesStreamEvents`
- `debug.echo_upstream_body: true` returns the body sent upstream once per attempted provider: a first chat chunk with a `debug` field, or a `response.debug` event. Spec, Docs \[/api_reference/debugging]
- Probe: on Responses the `response.debug` event follows `response.created` and `response.in_progress`. The Messages stream carries no echo for a Claude model.
- OpenRouter retries another provider only before any output reaches the client. Docs \[/api_reference/errors-and-debugging]
- Probe: the echoed upstream body is not the whole forwarded request. It carries `<included to upstream but not in debug info>` for `user`, `safety_identifier` and `prompt_cache_key`, and omits `prompt_cache_options` entirely though that field is forwarded. A field missing from the echo is not proof that it was dropped.

## Responses route

- Stateless: `store: true` or a non-null `previous_response_id` answers `400`. Send the full history each time. Docs \[/api_reference/responses/overview]
- Samplers: `temperature`, `top_p`, `top_k`, `frequency_penalty`, `presence_penalty`, `stop`, `max_output_tokens`, `top_logprobs`. No `min_p`, `top_a`, `repetition_penalty`, `seed` or `logit_bias`. Spec
- Probe: a Claude call with `stop: ["PELICAN"]` stopped before the word.
- Probe: a thinking Claude call streams `response.reasoning_text.delta` and `.done` with `item_id` and `content_index`, never a `reasoning_summary_*` event.
- Probe: a request with `top_k`, `frequency_penalty` and `presence_penalty` answers `200`, and the result echoes both penalties. The result has no `top_k` field, so its effect is unconfirmed.
- `text.format` takes `text`, `json_object` or `json_schema`; `text.verbosity` takes `low`, `medium`, `high`, `xhigh`, `max`. Spec
- `tool_choice` adds `allowed_tools`, `apply_patch`, `shell` and `mcp` to the chat values. `max_tool_calls` caps server-tool steps at 30. Spec
- `context_management` compaction works only for OpenAI models served by OpenAI or Azure. Docs \[/api_reference/responses/compaction]
- Anthropic per-block `cache_control` is not exposed; use `prompt_cache_breakpoint` on `input_text`. Docs \[/guides/best-practices/prompt-caching]
- A token-limit stop is `status: "incomplete"` with `incomplete_details.reason: "max_output_tokens"`, and errors carry a top-level `error_type`. Docs \[/api_reference/errors-and-debugging]

## Messages route

- Request: `model`, `messages`, `system`, `max_tokens`, `temperature`, `top_p`, `top_k`, `stop_sequences`, `tools`, `tool_choice`, `thinking`, `output_config`, `cache_control`, `context_management`, `speed`, `service_tier`, `safeguards`, `metadata`, and the OpenRouter fields `provider`, `plugins`, `models`, `fallbacks`, `session_id`, `user`, `trace`. Spec
- `thinking`: `enabled` (`budget_tokens`), `disabled`, `adaptive`, `between_tools`; `display` takes `summarized`, `omitted` or `updates`; `block_binding.prefix_mismatch_behavior` takes `error` or `drop_block`. Spec
- `output_config.effort` takes `low` to `max`; `output_config.format` carries a JSON schema; `output_config.task_budget` is advisory. Spec
- `fallbacks[]` lists models tried after a failure or refusal. Spec, Docs \[/guides/routing/model-fallbacks]
- `stop_reason` adds `model_context_window_exceeded` and `compaction` to the Anthropic set. The result carries `provider`. Spec
- Errors use the Anthropic envelope with `error.error_type`. Docs \[/api_reference/errors-and-debugging]
- Probe: the route serves every text model, not Claude alone. Every catalog row's `endpoints` that names `/api/v1/messages` belongs to a text model, most of them non-Claude, and a non-Claude id answers `temperature` with `top_p` with `200` (`or-messages-non-claude`).
- Probe: `temperature` with `top_p` answers `200` on Messages for a Claude id that refuses the pair on the direct wire (`or-messages-non-claude`). The Messages stream carries no echo for Claude, so the upstream body was read on chat completions: the router forwards `temperature` and drops `top_p` (`or-echo-sonnet46-pair`).

## Embeddings and rerank

- Embeddings request: `model`, `input` (string, strings, tokens, multimodal parts, or document chunks `string[][]`), `dimensions`, `encoding_format` (`float`, `base64`), `input_type`, `provider`, `session_id`, `user`, `trace`. Spec
- Document chunks need `input_type: "document"` and a model that offers contextual embeddings. A flat input to a Perplexity v2 model without `input_type` answers `400`. Docs \[/api_reference/embeddings]
- Contextual replies flatten into one `data` array; each item carries `document_index`. Docs \[/api_reference/embeddings]
- Rerank request: `model`, `query` (string), `documents` (strings or `{text, image}`), `top_n`, `provider`, `session_id`, `trace`. Reply: `results[]` sorted by relevance, `provider`, `usage.search_units`, `usage.cost`. Spec

## Model catalog

| Endpoint | Returns | Source |
| - | - | - |
| `GET /models` | Every model with pricing, window, modalities, parameters; no key needed | Spec, Docs \[/api_reference/models] |
| `GET /models/{author}/{slug}/endpoints` | Each upstream endpoint for one model | Spec |
| `GET /model/{author}/{slug}` | One model row | Spec |
| `GET /embeddings/models`, `GET /rerank/models` | Kind-specific lists with typed modalities | Spec |
| `GET /models/user` | The list filtered by the caller's settings | Spec |
| `GET /endpoints/zdr` | ZDR endpoints | Spec |

- `GET /models` filters: `output_modalities` (`text`, `image`, `embeddings`, `audio`, `video`, `rerank`, `decisions`, `speech`, `transcription`), `input_modalities`, `supported_parameters`, `endpoints`, `context`, price and age bounds, `zdr`, `region`, `q` and more. With neither `offset` nor `limit` the full list returns. Spec
- Row fields: `id`, `canonical_slug`, `name`, `created`, `description`, `context_length`, `architecture` (`input_modalities`, `output_modalities`, `tokenizer`, `instruct_type`), `pricing`, `top_provider` (`context_length`, `max_completion_tokens`, `is_moderated`), `per_request_limits`, `supported_parameters`, `default_parameters`, `reasoning`, `endpoints`, `expiration_date`, `knowledge_cutoff`, `is_open_weight`, `hugging_face_id`, `alias_target`, `supported_voices`, `links`. Spec `Model`
- `supported_parameters` members: `temperature`, `top_p`, `top_k`, `min_p`, `top_a`, `frequency_penalty`, `presence_penalty`, `repetition_penalty`, `max_tokens`, `max_completion_tokens`, `logit_bias`, `logprobs`, `top_logprobs`, `prediction`, `seed`, `response_format`, `structured_outputs`, `strict_tool_schemas`, `stop`, `tools`, `tool_choice`, `parallel_tool_calls`, `include_reasoning`, `reasoning`, `reasoning_effort`, `web_search_options`, `verbosity`. Spec `Parameter`
- The model row is the union of its endpoints. Endpoint rows state `supported_parameters`, `supports_tool_choice`, `supports_implicit_caching`, `quantization`, `context_length`, `max_prompt_tokens`, `max_completion_tokens`, `native_tools`, `service_tier`, `status`, `pricing`, uptime and latency. Spec `PublicEndpoint`
- A `~author/family-latest` alias names its current target in `alias_target`. Docs \[/api_reference/models]
- Router models such as `openrouter/auto` price at `-1` and omit `reasoning`. Docs \[/api_reference/models], Spec `ModelReasoning`
- `expiration_date` is the date after which the model may be removed. Spec
- Probe: current Claude rows list no sampler in `supported_parameters`; they list `structured_outputs` and `verbosity`.

## Pricing fields

All prices are USD strings per token unless noted. Spec `PublicPricing`

| Field | Meaning |
| - | - |
| `prompt`, `completion` | Input and output token prices |
| `input_cache_read` | Cached input read |
| `input_cache_write` | Cache write at the default (5 min) TTL |
| `input_cache_write_1h` | One-hour cache write, where priced apart |
| `internal_reasoning` | Reasoning tokens |
| `request` | Per request; on a rerank row, per search unit |
| `image`, `image_token`, `image_output` | Per input image, per image token, per output image |
| `audio`, `audio_output`, `input_audio_cache` | Audio input, audio output, cached audio input |
| `web_search` | Per web search |
| `discount` | Fraction off; the price is multiplied by `1 - discount` |
| `overrides[]` | Conditional prices: `min_prompt_tokens` (strictly greater), or a UTC window `utc_start`, `utc_end` (HHMM) with `utc_days` |

## Errors and in-band signals

| HTTP | Meaning |
| - | - |
| 400 | Bad request: invalid or missing parameters |
| 401 | Invalid credentials: expired OAuth session, disabled or invalid key |
| 402 | Insufficient credits on the account or key |
| 403 | Permission missing, guardrail block, moderation flag or budget limit |
| 408 | Timed out |
| 429 | Rate limited |
| 502 | Model down or invalid upstream response |
| 503 | No provider meets the routing requirements |

Docs \[/api_reference/errors-and-debugging]. Spec also lists 404, 413, 422, 524 and 529 on inference routes.

- Body: `{error: {code, message, metadata}}`. The HTTP status equals `error.code` only for failures before the provider answers. A later failure arrives as an SSE event or a `200` body with `error` and no `choices`. Docs \[/api_reference/errors-and-debugging]
- Canonical `error_type` (chat in `error.metadata.error_type`, Responses at the top level, Messages in `error.error_type`): `context_length_exceeded`, `max_tokens_exceeded`, `token_limit_exceeded`, `string_too_long`, `authentication`, `permission_denied`, `payment_required`, `rate_limit_exceeded`, `provider_overloaded`, `provider_unavailable`, `invalid_request`, `invalid_prompt`, `not_found`, `precondition_failed`, `payload_too_large`, `unprocessable`, `content_policy_violation`, `refusal`, `invalid_image`, `image_too_large`, `image_too_small`, `unsupported_image_format`, `image_not_found`, `image_download_failed`, `server`, `timeout`, `unmapped`. Spec `ApiErrorType`
- Chat `finish_reason`: `stop`, `length`, `tool_calls`, `content_filter`, `error`. A mid-stream failure is a chunk with a top-level `error` and `finish_reason: "error"`. Spec, Docs \[/api_reference/errors-and-debugging]
- A reasoning model can spend `max_tokens` on reasoning: `200`, `finish_reason: "length"`, empty content, tokens billed. Docs \[/api_reference/errors-and-debugging]
- `X-Generation-Id` names the generation on every route. `Retry-After` rides 429, 503 and the in-flight-budget 402. Docs \[/api_reference/errors-and-debugging, /api_reference/streaming]

## Rate limits

- Paid models have no per-key throttle; capacity is global, and more keys do not raise it. Docs \[/api_reference/limits]
- `:free` variants: 20 requests a minute; 50 a day below 10 purchased credits, 1000 a day at 10 or more. Docs \[/api_reference/limits]
- `X-RateLimit-*` headers appear on free-model and key-management `429` errors only. Docs \[/api_reference/limits]

## Router metadata

`X-OpenRouter-Metadata: enabled` adds `openrouter_metadata`: `requested`, `strategy` (`direct`, `auto`, `free`, `latest`, `alias`, `fallback`, `pareto`, `bodybuilder`, `fusion`), `attempt`, `attempts[]`, `endpoints`, `generation_time`, `is_byok`, `region`, `summary`, `params` and `pipeline[]`. It is the documented way to learn which upstream served a request. Spec, Docs \[/guides/routing/routers/router-metadata]

Probe: the header on a chat call returns `openrouter_metadata` with `strategy: "direct"`, a `region` and a `summary`. The plain top-level `provider` names the serving provider without the header.

The OpenRouter routes do not send the header. `packages/inference/src/backends/wire/provider-metadata.ts` reads the served upstream from the top-level `provider`, and no surface shows strategy, region or attempts. Send the header when a reader for those fields exists.

## Probe log

Each line is one live call made with an operator inference key; values are the recorded answer, with ids and account data left out.

```jsonl
{"dated":"2026-12-06","base":"https://openrouter.ai/api/v1"}
{"request":"GET /key","status":200,"is_management_key":false}
{"request":"GET /credits","status":200,"body":"{data: {total_credits, total_usage}}"}
{"request":"POST /chat/completions","model":"openai/gpt-oss-20b","max_tokens":32,"status":200,"finish_reason":"length","usage":{"prompt_tokens":70,"completion_tokens":32,"reasoning_tokens":29,"cost":0.00000391,"upstream_inference_cost":0.00000391}}
{"request":"POST /chat/completions","model":"openai/gpt-oss-20b:batch","status":404,"message":"openai/gpt-oss-20b:batch cannot be used with the chat/completions endpoint (adapter DeepInfraBatchAdapter)."}
{"request":"POST /chat/completions","header":"X-OpenRouter-Metadata: enabled","model":"deepseek/deepseek-v4.1-flash","status":200,"openrouter_metadata.strategy":"direct"}
{"request":"POST /responses","model":"openai/gpt-oss-20b","top_k":5,"frequency_penalty":0.1,"presence_penalty":0.1,"status":200,"echoed":{"frequency_penalty":0.1,"presence_penalty":0.1}}
{"request":"POST /chat/completions","model":"anthropic/claude-haiku-5.5","cache_control":"top-level ephemeral","call":1,"status":200,"usage":{"prompt_tokens":1553,"cached_tokens":0,"cache_write_tokens":1549,"cost":0.000197025}}
{"request":"POST /chat/completions","model":"anthropic/claude-haiku-5.5","cache_control":"top-level ephemeral","call":2,"status":200,"usage":{"prompt_tokens":1553,"cached_tokens":1549,"cache_write_tokens":0,"cost":0.00001889}}
{"request":"POST /chat/completions","model":"anthropic/claude-sonnet-4.6","session_id":"one per run","order":null,"calls":4,"provider":["Claude Platform on AWS","Claude Platform on AWS","Claude Platform on AWS","Claude Platform on AWS"],"cached_tokens":[0,5715,5715,5715],"cache_write_tokens":[5715,0,0,0]}
{"request":"POST /chat/completions","model":"anthropic/claude-sonnet-4.6","provider.order":["Anthropic"],"allow_fallbacks":false,"calls":2,"provider":["Anthropic","Anthropic"],"cached_tokens":[0,5715],"cache_write_tokens":[5715,0]}
{"id":"or-sticky-session","request":"POST /chat/completions","model":"anthropic/claude-haiku-5.5","session_id":"one per run","provider":null,"system cache_control":"ephemeral 5m","calls":3,"served_by":["Claude Platform on AWS","Claude Platform on AWS","Claude Platform on AWS"],"cached_tokens":[0,17103,17103],"cache_write_tokens":[17103,0,0]}
{"id":"or-compression-plugin","plugins":[{"id":"context-compression","enabled":true,"engine":"middle-out"}],"calls":[{"request":"POST /messages","model":"anthropic/claude-haiku-5.5","status":200},{"request":"POST /responses","model":"openai/gpt-4.1-nano","status":200}]}
{"request":"POST /chat/completions","model":"anthropic/claude-haiku-5.5","reasoning.effort":"high","debug.echo_upstream_body":true,"status":200,"upstream.thinking.type":"adaptive","upstream.output_config.effort":"high"}
{"request":"POST /chat/completions","model":"anthropic/claude-mythos-5","debug.echo_upstream_body":true,"status":404,"note":"every endpoint BYOK-only or tier-gated for the probe key; mythos-5.1 and mythos-5.2 the same"}
{"dated":"2026-12-06","note":"tool-loop reasoning replay: prompt_tokens with and without padded thinking on the assistant tool-call row, about 1,500 tokens, field reasoning; debug.echo_upstream_body on"}
{"id":"or-kimi-replay","request":"POST /chat/completions","model":"moonshotai/kimi-k3","status":200,"prompt_tokens":{"with":1758,"without":257},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-glm-replay","request":"POST /chat/completions","model":"z-ai/glm-5.4","status":200,"prompt_tokens":{"with":1684,"without":183},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-minimax-replay","request":"POST /chat/completions","model":"minimax/minimax-m3.1-flash","status":200,"prompt_tokens":{"with":1973,"without":471},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-mimo-replay","request":"POST /chat/completions","model":"xiaomi/mimo-v2.6-flash","status":200,"prompt_tokens":{"with":1624,"without":123},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-hy4-replay","request":"POST /chat/completions","model":"tencent/hy4-flash","status":200,"prompt_tokens":{"with":1723,"without":222},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-deepseek-replay","request":"POST /chat/completions","model":"deepseek/deepseek-v4.1-flash","status":200,"prompt_tokens":{"with":1854,"without":353},"upstream_assistant_fields":["content","tool_calls","reasoning_content"]}
{"id":"or-ml4-medium","request":"POST /chat/completions","model":"mistralai/mistral-large-4-0","reasoning.effort":"medium","status":200,"upstream":"Mistral","reasoning_tokens":15}
{"id":"or-grok47-parallel","request":"POST /chat/completions","model":"x-ai/grok-4.7","provider.order":["xAI"],"status":200,"tool_calls":2}
{"id":"or-grok47-parallel-off","request":"POST /chat/completions","model":"x-ai/grok-4.7","parallel_tool_calls":false,"status":200,"tool_calls":1,"runs":3,"upstream.parallel_tool_calls":false}
{"id":"or-grok43-parallel","request":"POST /chat/completions","model":"x-ai/grok-4.3","provider.order":["xAI"],"status":200,"tool_calls":2}
{"id":"or-grok43-parallel-off","request":"POST /chat/completions","model":"x-ai/grok-4.3","parallel_tool_calls":false,"status":200,"tool_calls":1,"runs":3,"upstream.parallel_tool_calls":false}
{"id":"or-details-stream","request":"POST /chat/completions","model":"anthropic/claude-haiku-5.5","stream":true,"reasoning.max_tokens":1024,"status":200,"detail_deltas":10,"types":["reasoning.text"],"indexes":[0],"formats":["anthropic-claude-v1"],"signature_deltas":1,"signature_on_last":true}
{"id":"or-gpt6luna-cache-options","request":"POST /chat/completions","model":"openai/gpt-6-luna","prompt_tokens":"about 5000","pair":"two identical requests 5 s apart","none":{"first":{"cached":0,"written":4974},"second":{"cached":4974,"written":0}},"explicit":{"first":{"cached":0,"written":0},"second":{"cached":0,"written":0}},"implicit_30m":{"first":{"cached":0,"written":5294},"second":{"cached":5294,"written":0}}}
{"id":"or-chat-claude-off","request":"POST /chat/completions","reasoning":{"effort":"none"},"debug.echo_upstream_body":true,"provider.order":["Anthropic"],"models":{"claude-haiku-5.5":"upstream thinking disabled","claude-opus-4.8":"upstream thinking disabled","claude-sonnet-5.5":"400 mandatory; the clamped effort low goes upstream as thinking adaptive and output_config.effort low","claude-opus-5.5":"effort low clamp, upstream adaptive","claude-fable-5.2":"effort low clamp, upstream adaptive"}}
{"id":"or-sonnet55-off","request":"POST /chat/completions","model":"anthropic/claude-sonnet-5.5","reasoning":["{effort: none}","{enabled: false}"],"status":400,"message":"Reasoning is mandatory for this endpoint and cannot be disabled."}
{"id":"or-chat-claude-tools","request":"POST /chat/completions","model":"anthropic/claude-sonnet-5.5","tools":1,"note":"the chat body carries no cache_control on a tool and the upstream tool carries none; the Messages body to Anthropic marks its last tool"}
{"id":"or-echo-opus5","dated":"2026-09-20","request":"POST /chat/completions","model":"anthropic/claude-opus-5","temperature":0.7,"top_p":0.9,"debug.echo_upstream_body":true,"generation":"gen-1789884252-n94Ebcm1uMVMG1XhxsbB","status":200,"upstream.sampling":"neither temperature nor top_p sent","upstream.body":"thinking adaptive/summarized, max_tokens, stop_sequences","warning":null}
{"id":"or-echo-opus48","dated":"2026-09-20","request":"POST /chat/completions","model":"anthropic/claude-opus-4.8","temperature":0.7,"top_p":0.9,"debug.echo_upstream_body":true,"generation":"gen-1789884543-OomBi0lVg4zDXFmCZ3Pk","status":200,"upstream.sampling":"neither temperature nor top_p sent","upstream.body":"thinking disabled, max_tokens, stop_sequences","warning":null}
{"id":"or-echo-gpt5","dated":"2026-09-20","request":"POST /chat/completions","model":"openai/gpt-5.4","text.verbosity":"set","debug.echo_upstream_body":true,"generation":"gen-1789884254-ZJVqE4m5N0aChJ7FY0x7","status":200,"upstream.text.verbosity":"forwarded although the model's supported_parameters does not list it"}
{"id":"wire-fixes-or-echo","request":"POST /chat/completions","reasoning.effort":"high","debug.echo_upstream_body":true,"status":200,"upstream.thinking":{"type":"adaptive","display":"summarized"},"upstream.output_config.effort":"high","generations":{"2026-09-23":{"anthropic/claude-opus-5":"gen-1790141847-svcaPqDtmlhF34sxweVp","anthropic/claude-opus-5.5":"gen-1790141848-AAT0DrIn490dia4WrPeZ","anthropic/claude-fable-5":"gen-1790141850-miDQ7EvBTSfb094Vfizh","anthropic/claude-fable-5.1":"gen-1790141854-B8vCTCWKmFmNVeTy79fm","anthropic/claude-sonnet-5":"gen-1790141857-ck66LEE8k2VXqYoS3f6i","anthropic/claude-opus-4.8":"gen-1790141839-NIM1Oo4iEXg70CSFDnfh","anthropic/claude-opus-4.7":"gen-1790141840-K2jBVGtiQQxYNsqWgpf7"},"2026-12-06":{"anthropic/claude-haiku-5.5":"gen-1796596309-354wD6G9GvZKoXGbeYSf"}}}
{"id":"or-sonnet55-effort-high","dated":"2026-10-03","request":"POST /chat/completions","model":"anthropic/claude-sonnet-5.5","reasoning.effort":"high","provider.order":["Anthropic"],"generation":"gen-1790992425-FFU2VVqASPD1EKOpi6RQ","status":200,"upstream.thinking":{"type":"adaptive","display":"summarized"},"upstream.output_config.effort":"high"}
{"id":"or-sonnet55-tool-choice-required","dated":"2026-10-03","request":"POST /chat/completions","model":"anthropic/claude-sonnet-5.5","tool_choice":"required","provider.order":["Anthropic"],"requestId":"req_011CfeUBBXSm15nSnRHEqM1Y","status":400,"message":"tool_choice: type tool and any are not supported for this model"}
{"id":"or-sonnet55-messages-between-tools","dated":"2026-10-03","request":"POST /messages","model":"anthropic/claude-sonnet-5.5","thinking":{"type":"between_tools"},"generation":"gen-1790993688-wJirlq1BbjQ0C7PB0zwh","status":200}
{"id":"or-reasoning-exclude","dated":"2026-12-10","request":"POST /chat/completions","stream":true,"reasoning":{"effort":"high","exclude":true},"honoured":{"google/gemini-4-neon":{"generation":"gen-1796969235-wSsd7fUsUYjYpchuo8T2","reasoningChars":0,"control":{"generation":"gen-1796969241-j4HKHEzzI60Pyp0PaCc3","reasoningChars":217}},"openai/gpt-6.1-sol":{"generation":"gen-1796969276-0QdGZaZARPyUMXW5k4z7","reasoningChars":0,"control":{"generation":"gen-1796969278-4qFWpeS7pktuqzBAhBRk","reasoningChars":372}},"deepseek/deepseek-v4.1-flash":{"generation":"gen-1796969281-zVEgI5mgSk0kXB6VuU6P","reasoningChars":0,"control":{"generation":"gen-1796969282-YyJhM8BffkIhn24kqpVH","reasoningChars":316}}},"ignored":{"anthropic/claude-opus-5.5":{"generation":"gen-1796969246-DmaQ7po0U7X9b7XkHna4","reasoningChars":91},"anthropic/claude-haiku-5.5":{"generation":"gen-1796969249-RlHKIXdfcvIaOUcvIJud","reasoningChars":91},"anthropic/claude-sonnet-4.6":{"generation":"gen-1796969251-ye3INrpiT1L6h7TMWNBh","reasoningChars":432},"x-ai/grok-4.7":{"generation":"gen-1796969260-fxlaqBpkQZeYyWdJqwKl","reasoningChars":85}}}
{"id":"or-messages-non-claude","dated":"2026-12-13","request":"POST /messages","temperature":0.7,"top_p":0.9,"max_tokens":8,"catalog":{"rows":429,"naming /api/v1/messages":363,"non-claude":343},"answers":{"openai/gpt-4.1-nano":{"status":200,"id":"msg_4DKb8AkmQRMjxAvjZpjM","stop_reason":"end_turn"},"deepseek/deepseek-chat-v3.1":{"status":200,"id":"msg_R5kbWfB9upP8hspmMV1e","stop_reason":"max_tokens"},"anthropic/claude-haiku-4.5":{"status":200,"id":"msg_bdrk_oqfb7mtmuaahnptcr5ivijrqh4oqeyoa74i7k6yxz4kogcckkdza"},"anthropic/claude-sonnet-4.6":{"status":200,"id":"msg_011ChzQWBLNFeHsJRdFRyexh"}}}
{"id":"or-echo-sonnet46-pair","dated":"2026-12-13","request":"POST /chat/completions","model":"anthropic/claude-sonnet-4.6","provider.only":["anthropic"],"temperature":0.7,"top_p":0.9,"debug.echo_upstream_body":true,"status":200,"upstream.temperature":0.7,"upstream.top_p":"not sent"}
```

## Endpoints not modelled

These share the key and the base. No route or capability row reads them.

| Endpoint | Path |
| - | - |
| Images | `POST /images`, `GET /images/models` |
| Speech, transcription | `/audio/speech`, `/audio/transcriptions` |
| Video | `/videos` |
| Batches | `/batches` |
| Files, containers | `/files`, `/containers` |
| Generation record | `GET /generation` |
| Key record | `GET /key` |
| Activity, analytics | `/activity`, `/analytics/*` |
| Presets | `/presets` |
| Management | `/keys`, `/guardrails`, `/workspaces`, `/organization`, `/byok`, `/private-endpoints`, `/private-providers`, `/scim`, `/observability` |
