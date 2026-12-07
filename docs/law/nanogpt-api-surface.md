---
kind: law
status: active
updated: 2026-12-07
---

# NanoGPT API surface — vendor facts for every route

The mined vendor surface of the NanoGPT API for chat, models, samplers, thinking, caching and embeddings: routes, fields, values, limits and documented interactions. Completions, Responses, Messages, rerank, the Image API, batches, balance and billing, rate limits, errors, x402 and the agent-capabilities manifest are in `docs/law/nanogpt-api-surface-replies.md`. This doc is the citation home so capability work stops re-guessing it. Per-provider capability rulings live in `packages/inference/src/capability/sources/curated/hosted-routers.ts` and `packages/inference/src/capability/sources/curated/embedders.ts`; the provider row is in `packages/contracts/src/inference/builtin-providers.ts`; the catalog reader is in `packages/inference/src/catalog/readers/nanogpt.ts`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://docs.nano-gpt.com> (per-page link below; the page list is `https://docs.nano-gpt.com/llms.txt`) | What the vendor promises |
| OpenAPI | `https://docs.nano-gpt.com/api-reference/openapi.json`, read schema by schema | The published request and response schemas |
| Probe | Public GETs and keyed calls against `https://api.nano-gpt.com/api/v1` on a pay-as-you-go account with no active subscription | What the vendor serves |
| Package | Published sources of `@ai-sdk/openai-compatible`, the package the docs name for the AI SDK | Cross-check |

Probe outranks Docs. Where they disagree, the row says so. Every `\[/...]` path below hangs off `https://docs.nano-gpt.com`. The docs and the OpenAPI file sometimes disagree; each row names which one it rests on.

## Hosts, auth and key types

- The direct API host is `https://api.nano-gpt.com`; OpenAI SDK clients use the base `https://api.nano-gpt.com/api/v1`, the Anthropic SDK uses `https://api.nano-gpt.com/api`. Docs \[/api-reference/miscellaneous/api-hosts]
- The website host `https://nano-gpt.com` serves the same paths with lower limits: it answers a body over about 4.5 MB with 413, compressed or not. The direct host takes 32 MiB on Chat Completions, Responses and Messages, compressed and decompressed. Docs \[/api-reference/miscellaneous/api-hosts]
- `api.nano-gpt.com` has an IPv4 address only; an IPv6-only client uses `https://nano-gpt.com`. Docs \[/api-reference/miscellaneous/api-hosts]
- The two hosts can serve different model catalogs during a rollout. Docs \[/api-reference/miscellaneous/api-hosts]
- Account, team, management, OAuth and deposit routes stay on the website host; the API host answers them `404 route_not_available` or `403`. Docs \[/api-reference/miscellaneous/api-hosts]
- Inference keys go in `Authorization: Bearer <key>` or `X-API-Key: <key>`. New keys are `sk-nano-...`; legacy keys are a plain UUID; both are accepted. Docs \[/authentication]
- Management tokens start `sk-nano-mgmt-` and authenticate only `/api/management/v1`. Docs \[/authentication, /api-reference/management-api]
- A key can carry Allowed IPs and Allowed browser origins; a refused request answers `403` with `api_key_ip_not_allowed` or `api_key_origin_not_allowed`, before any charge. Docs \[/authentication]
- A key carries a billing mode (for example Subscription only). `X-Billing-Mode: paygo` or body `billing_mode` forces pay-as-you-go. Docs \[/api-reference/endpoint/chat-completion], OpenAPI.
- Request bodies may be gzip, deflate or Brotli compressed with `Content-Encoding`; the body limit applies to both sizes. Docs \[/api-reference/miscellaneous/request-compression]

## Routes

| Route | Path under `https://api.nano-gpt.com/api` | Notes | Source |
| - | - | - | - |
| Chat Completions | `POST /v1/chat/completions` | Reasoning in `reasoning` | Docs \[/api-reference/endpoint/chat-completion] |
| Chat, legacy reasoning field | `POST /v1legacy/chat/completions` | Same request; reasoning in `reasoning_content` | Docs \[/api-reference/miscellaneous/extended-thinking] |
| Chat, reasoning in content | `POST /v1thinking/chat/completions` | Reasoning merged into `content` | Docs \[/api-reference/miscellaneous/extended-thinking] |
| Chat, subscription base | `POST /subscription/v1/chat/completions` | Billed as `/v1`; a Subscription-only key refuses what the plan does not cover | Docs \[/api-reference/endpoint/chat-completion] |
| Completions | `POST /v1/completions` | Best-effort legacy; not every upstream serves it | Docs \[/api-reference/endpoint/completion] |
| Responses | `POST /v1/responses`, `GET`/`DELETE /v1/responses/{id}` | Stateful by default | Docs \[/api-reference/endpoint/responses] |
| Messages | `POST /v1/messages`, `POST /v1/messages/count_tokens` | Anthropic shape for every model | Docs \[/api-reference/endpoint/messages, /api-reference/endpoint/messages-count-tokens] |
| Embeddings | `POST /v1/embeddings` | Text input only on the documented wire | Docs \[/api-reference/endpoint/embeddings] |
| Rerank | `POST /v1/rerank` | Text only; not in the OpenAPI file | Docs \[/api-reference/endpoint/rerank] |
| Image API | `POST /v1/images`; `GET /v1/images/models`; `GET /v1/images/models/{modelId}/endpoints` | Normalized image route | Docs \[/api-reference/image-generation] |
| OpenAI images | `POST /v1/images/generations`, `POST /v1/images/edits` (alias `/v1/images/edit`) | OpenAI-compatible shapes | Docs \[/api-reference/endpoint/image-generation-openai, /api-reference/endpoint/image-edits] |
| Batches | `/v1/files`, `/v1/batches`; inline under `/beta/batches`; `/v1/messages/batches` | See "Batches" in `docs/law/nanogpt-api-surface-replies.md` | Docs \[/api-reference/endpoint/batches] |
| Model lists | `GET /v1/models`, `/subscription/v1/models`, `/paid/v1/models`, `/personalized/v1/models`, `/v1/embedding-models`, `/v1/rerank-models`, `/v1/image-models`, `/v1/video-models`, `/v1/audio-models`, `/v1/moderation-models`, `/v1/decision-models` | See "Model lists" | Docs \[/api-reference/endpoint/models] |
| Provider discovery | `GET /models/{canonicalId}/providers` | Per-provider route facts | Docs \[/api-reference/miscellaneous/provider-selection], OpenAPI |
| Balance | `POST /check-balance` | See "Balance, usage and billing" in `docs/law/nanogpt-api-surface-replies.md` | OpenAPI |
| Usage | `GET /v1/usage`, `GET /v1/usage/requests/{request_id}`, `GET /subscription/v1/usage` | See "Balance, usage and billing" in `docs/law/nanogpt-api-surface-replies.md` | Docs \[/api-reference/endpoint/usage, /api-reference/endpoint/request-billing, /api-reference/endpoint/subscription-usage] |
| Agent manifest | `GET /v1/agent-capabilities` | See "Agent capabilities manifest" in `docs/law/nanogpt-api-surface-replies.md` | Docs \[/api-reference/miscellaneous/hosted-tool-search], Probe |

The docs also cover routes outside the inference surface: audio (`/tts`, `/transcribe`, `/v1/audio/speech`, `/v1/audio/transcriptions`), video generation (`/generate-video`), moderation, decisions, memory, web search (`/web`), scraping, data enrichment, TEE attestation, feedback, characters, teams, evals and crypto deposits. No route or capability row reads them.

## Chat Completions request

Fields from the `ChatCompletionRequest` schema. OpenAPI, Docs \[/api-reference/endpoint/chat-completion]

| Field | Values and limits |
| - | - |
| `model` | Required unless `models` is sent. May carry suffixes (see "Model suffixes") |
| `models` | Fallback ids tried before any output is sent; at most 4 per request; two or more distinct models need an API key; the answering model is billed, and so is a failed attempt its provider charged |
| `messages[].role` | `system`, `user`, `assistant`, `developer`, `tool`, `function` |
| `messages[].content` | String, `null`, or parts: `text`, `image_url`, `video_url`, `input_text`, `input_audio`, `input_video`, `video`, `input_file`, `file`, `document`, `tool_use`, `tool_result` |
| `image_url` | `{url, detail: low\|high\|auto}`; public HTTPS URL or base64 data URL |
| `video_url` | `{url, detail, start_offset, end_offset}`; offsets validate but every public text route answers `video_segment_not_supported` |
| `cache_control` on a part | `{type: "ephemeral", ttl: "5m"\|"1h"}` |
| `messages[].configuration_update` | `{reasoning: {effort}}` on an empty `system`/`developer` row; GPT-6 Astra and Claude Fable 5.1 only |
| `tools[]` | `{type: "function", function: {name, description, parameters, strict}}`; function tools only |
| `tool_choice` | `none`, `auto`, `required`, or `{type: "function", function: {name}}`; default `auto` |
| `parallel_tool_calls` | Forwarded to providers that support it |
| `max_tool_calls` | Caps built-in tool calls (native search); applies only on routes sent to OpenAI's Responses API |
| `stream` | Default `false` |
| `service_tier` | `auto`, `default`, `flex`, `fast`, `priority` (legacy alias of `fast` on OpenAI) |
| `reasoning_effort` | Schema enum `none`, `minimal`, `low`, `medium`, `high`, `xhigh`; the prose also lists `max` |
| `reasoning` | `{exclude, effort, delta_field: "reasoning_content"}`; top-level `reasoning_effort` wins when both are sent |
| `reasoning_delta_field`, `reasoning_content_compat` | Shorthands for the legacy field name |
| `provider` | A provider id string, or the routing object (see "Provider routing") |
| `caching`, `stickyprovider` / `stickyProvider` | Cache-capable provider routing |
| `prompt_caching` / `promptCaching` / body `cache_control` | `{enabled, ttl: "5m"\|"1h", cut_after_message_index, stickyProvider, explicitCacheControl}` |
| `web_search` / `webSearch` / `linkup`, `web_search_options` | Web search; see the chat page |
| `advisor` | Non-streaming pay-as-you-go only; no client tools or structured output |
| `billing_mode` / `billingMode` | `paygo` and spelling variants |
| `response_format` | `text`, `json_object`, `json_schema`, and `questions` for decision models |

- `tools`: at most 1,024 tools and 1 MiB of serialized tool JSON; some models take fewer. Errors: `too_many_tools`, `tool_spec_too_large`, `invalid_tool_spec`, `invalid_tool_spec_parse`. Docs \[/api-reference/endpoint/chat-completion]
- `tool_choice: "none"` with `tools` is accepted and the tools are dropped before the model. A `tool` row with an unknown `tool_call_id` is dropped. Docs \[/api-reference/endpoint/chat-completion]
- Claude Opus 5.5 takes only `tool_choice` `auto` or `none`; a forced or named tool is unsupported. Docs \[/api-reference/miscellaneous/extended-thinking]
- Strict `json_schema`: every property in `required`, `additionalProperties: false`; NanoGPT turns optional properties nullable. `json_schema.name` is required. A model without structured output answers `400 model_response_format_unsupported`. Docs \[/api-reference/endpoint/chat-completion, /migrate-from-openrouter]
- Image parts accept `image/png`, `image/jpeg`, `image/jpg`, `image/webp`. Some models take only inline images and answer `unsupported_parameter` for remote URLs. Inline markdown data-URL images in text are turned into parts. Docs \[/api-reference/endpoint/chat-completion]
- Video sources must be HTTPS or `data:video/*;base64`; at most 2 materialized video attachments, 20 MB each by default. Docs \[/api-reference/miscellaneous/video-input]
- Unknown keys inside `provider` and invalid values in some fields answer 200; an unknown `reasoning.effort` answers 200. A 200 does not prove a setting took effect. Docs \[/migrate-from-openrouter]
- `transforms`, `plugins`, `route`, `HTTP-Referer` and `X-Title` are accepted and have no effect; `provider.data_collection: "deny"` answers 400. Docs \[/migrate-from-openrouter]
- A `stop` string that matches the start of the answer can return `502 empty_response`. Docs \[/migrate-from-openrouter]

### Samplers

Docs \[/api-reference/endpoint/chat-completion] ("Sampling & Decoding Controls"), OpenAPI.

| Field | Range or default |
| - | - |
| `temperature` | 0 to 2; omitted means the routed default |
| `top_p` | 0 to 1, default 1 |
| `top_k` | integer, "1+" |
| `top_a` | provider default; no range stated |
| `min_p` | 0 to 1 |
| `tfs` | 0 to 1; 1 disables |
| `eta_cutoff`, `epsilon_cutoff` | provider default; no range stated |
| `typical_p` | 0 to 1 |
| `mirostat_mode` | `0`, `1`, `2` |
| `mirostat_tau`, `mirostat_eta` | provider default; no range stated |
| `frequency_penalty`, `presence_penalty` | -2 to 2, default 0 |
| `repetition_penalty` | 0 to 2, default 1; 1 is neutral |
| `max_tokens` | 1 and up; omitted means the routed default |
| `min_tokens` | 0 and up, default 0 |
| `stop` | string or string array; the full list is kept |
| `stop_token_ids`, `include_stop_str_in_output`, `ignore_eos`, `no_repeat_ngram_size`, `custom_token_bans` | limited provider support |
| `logit_bias` | token id to additive logit |
| `logprobs` | boolean or integer; `prompt_logprobs` boolean |
| `seed` | integer; best effort |

- Support depends on model, provider, reasoning mode and combination. Extended controls (`typical_p`, `tfs`, Mirostat) run only on compatible routes. Docs \[/api-reference/endpoint/chat-completion]
- Auto routing may use another route, clamp a value to a provider limit, or omit an unsupported sampler, and records each change. An explicit provider (`X-Provider` or a `provider` string) answers `400 unsupported_parameter` with `error.param` instead. Docs \[/api-reference/endpoint/chat-completion]
- Neutral values (`top_p: 1`, `repetition_penalty: 1`, `min_p: 0`) may be omitted silently, even with an explicit provider. `top_p: 0` can map to a provider minimum up to `0.01` (`provider_minimum`). Docs \[/api-reference/endpoint/chat-completion]
- A route that cannot take the full `stop` list is skipped; with none left the request answers `unsupported_parameter` with `param: "stop"`. Docs \[/api-reference/endpoint/chat-completion]
- A route can trim `max_tokens` to the provider output limit or the remaining context, and reports the reduction. Docs \[/api-reference/endpoint/chat-completion]
- Some models have no route that takes `top_k`, `top_a`, `min_p` or `repetition_penalty`; the API then answers an error naming the setting. Docs \[/integrations/sillytavern]
- MiniMax M3.1 Flash fixes `temperature` at 1 and `top_p` at 0.95; other values have no effect. Docs \[/api-reference/endpoint/models]
- The response field `effective_sampler_parameters` lists recorded changes: `{parameter, requested, effective, reason: unsupported_parameter|provider_constraint|provider_minimum, provider?}`. `dropped_sampler_parameters` lists omitted names. Non-streaming responses also carry `X-NanoGPT-Effective-Sampler-Parameters`, `X-NanoGPT-Dropped-Sampler-Parameters` and `X-NanoGPT-Usage-Note`; a stream carries the fields on its final chunk only. Docs \[/api-reference/endpoint/chat-completion]
- Each model's declared sampler support is `sampling_parameters` in the detailed model list (see "Model lists"). Docs \[/api-reference/endpoint/models]
- Auto routing dropped undeclared samplers with a 200 and reported each one. On `mistralai/devstral-small-2505` (declared without Mirostat, `top_a` or `typical_p`), a request with `mirostat_mode`, `mirostat_tau`, `top_a`, `typical_p`, `min_p` and `top_k` answered 200. It dropped the first four, kept `min_p` and `top_k`, and listed the drops in the body, in `X-NanoGPT-Dropped-Sampler-Parameters` and in `X-NanoGPT-Usage-Note`. The stream carried the same two fields on its final chunk beside `usage`. Probe:

```json
{"dropped_sampler_parameters":["top_a","typical_p","mirostat_mode","mirostat_tau"],"effective_sampler_parameters":[{"parameter":"top_a","requested":0.2,"effective":null,"reason":"unsupported_parameter"},{"parameter":"typical_p","requested":0.5,"effective":null,"reason":"unsupported_parameter"},{"parameter":"mirostat_mode","requested":2,"effective":null,"reason":"unsupported_parameter"},{"parameter":"mirostat_tau","requested":5,"effective":null,"reason":"unsupported_parameter"}]}
```

## Reasoning and thinking

- `/v1/chat/completions` returns reasoning in `choices[0].message.reasoning` and streams it in `choices[0].delta.reasoning`, with optional `reasoning_details`. `/v1legacy` uses `reasoning_content` instead. `/v1thinking` merges reasoning into `content`. No variant turns reasoning on. Docs \[/api-reference/miscellaneous/extended-thinking]
- `reasoning_effort` other than `none` requests reasoning; `none` disables it only where the model allows. Accepted words: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; a route may map a word to the nearest supported level. Docs \[/api-reference/miscellaneous/extended-thinking]
- Each model's levels are `reasoning_efforts` in the detailed list; `none` in that list means thinking can be switched off. Docs \[/integrations/deepseek-harness]
- A plain id may start with reasoning off; a `:thinking` id reasons without being asked. `deepseek/deepseek-v4-flash-latest` defaults to non-thinking; `minimax/minimax-m3` thinks only when asked. Docs \[/api-reference/miscellaneous/extended-thinking, /api-reference/endpoint/models]
- Probe confirms both: with no effort field, `deepseek/deepseek-v4-flash-latest` and `minimax/minimax-m3` answered with no `reasoning` and `reasoning_tokens: 0`, though both list reasoning efforts.
- Some models think by default on OpenRouter but not on NanoGPT; `reasoning: {"enabled": true}` or `:thinking` turns it on. `reasoning.enabled: false` on an always-thinking model hides the reasoning and still bills it. Docs \[/migrate-from-openrouter]
- Claude Opus 5.5 always thinks (adaptive), takes `low|medium|high|xhigh|max`, defaults to `high`, and answers `reasoning_required` to `none` or `thinking.enabled: false`. Docs \[/api-reference/miscellaneous/extended-thinking]
- Kimi K3.1 Pro always thinks at `low|high|max`, default `max`. MiniMax M3.1 Flash always thinks at `low|medium|high|xhigh|max`, default `max`. GPT Terra Latest takes `none|low|medium|high|xhigh|max`, default `medium`. Docs \[/api-reference/endpoint/models]
- `reasoning.exclude: true` and the `:reasoning-exclude` suffix hide reasoning output only; compute and billing continue. Docs \[/api-reference/endpoint/chat-completion]
- Reasoning token counts appear in `usage.completion_tokens_details.reasoning_tokens` and `usage.reasoning_tokens` when the provider reports them; an unknown count is left out, never `0`. Reasoning tokens are billed as output. Docs \[/api-reference/miscellaneous/extended-thinking]
- Replay: the DeepSeek routes pass a replayed `reasoning_content` back to the model more often than a replayed `reasoning`. Docs \[/integrations/deepseek-harness]
- Probe: a `reasoning_content` on an assistant tool-call row reaches Kimi K3, GLM 5.4, MiniMax M3.1 Flash, MiMo V2.6 Flash and Hy4 Flash. DeepSeek V4.1 Flash drops it. See the `ng-*-replay` lines in "Probe log".
- Probe: Grok 4.7 ignores `parallel_tool_calls: false` here and still calls two tools in one turn. Grok 4.3 calls two tools in one turn and honours `parallel_tool_calls: false` with one call.
- Probe: a forced `tool_choice: "required"` turn on Kimi K3.1 Pro ends with no tool call when `max_tokens` runs out inside the model's always-on thinking: 3 of 8 requests at 64 tokens answered `200`, `finish_reason: "length"` and no call, and 8 of 8 at 1024 called the tool. The earlier answer was a `502` `required_tool_choice_unsatisfied` on the same cause. The vendor does not ignore the choice; the cap cut the turn before the call. See `ng-kimi-forced-cap` in "Probe log".
- GPT-6 Astra and Claude Fable 5.1 take mid-conversation `configuration_update` rows; adjacent updates are refused. Docs \[/api-reference/miscellaneous/inline-reasoning-effort]

## Model suffixes

Suffixes on `model`, parsed case-insensitively. Docs \[/api-reference/miscellaneous/model-suffixes]

| Suffix | Effect |
| - | - |
| `:online`, `:online/<provider>[-deep]` | Web search; billed per search |
| `:memory`, `:memory-<days>` | Context Memory, 1 to 365 days |
| `:redaction` and aliases | PII redaction |
| `:caching`, `:cache`, `:cached` | Cache-capable provider routing |
| `:speed`/`:fast`, `:throughput`/`:nitro`, `:latency`, `:price`/`:cheap`/`:floor`, `:tools` | Provider routing preference; billed as provider selection |
| `:<provider>` | Explicit provider |
| `:reasoning-effort/<none\|low\|medium\|high\|xhigh\|max>` | Default effort; body settings win |
| `:reasoning-exclude` | Hide reasoning |
| `:thinking`, `:thinking:<budget>` | Model identity where that id exists; kept, not stripped |

- Routing preference, provider and caching suffixes conflict with each other and with `X-Provider` or body `provider`; conflicts answer `speed_suffix_*` codes. Docs \[/api-reference/miscellaneous/model-suffixes]
- A suffix stays in the response `model`. Docs \[/migrate-from-openrouter]

## Provider routing

Docs \[/api-reference/miscellaneous/provider-selection], OpenAPI `ProviderRoutingObject`.

- The body `provider` is a provider id string or an object: `order` (soft; unknown ids ignored), `only` (hard; unknown id answers `400 provider_unknown_provider`), `ignore`, `sort` (`speed|throughput|latency|price|auto|none|default` or `{by, partition: model|none}`), `quantizations` (`int4, fp4, fp6, int8, fp8, fp16, bf16, fp32, unknown`), `min_quantization`, `max_price {prompt, completion}` in USD per million, `preferred_max_latency`, `preferred_min_throughput` (number or `{p50,p75,p90,p99}`; act only with `sort` or a price-implying `max_price`), `allow_fallbacks`, `require_parameters`.
- Provider selection applies only to supported open-source models. Any explicit selection bills pay-as-you-go at the provider price plus a markup, normally 5%, and bypasses subscription coverage. Docs \[/migrate-from-openrouter]
- `GET /api/models/{canonicalId}/providers` answers per provider: `pricing {inputPer1kTokens, outputPer1kTokens}`, `available`, `maxInputTokens`, `maxOutputTokens`, `quantization`, `tps`, `ttftMs`, `features {toolCalling, structuredOutput, imageInput, promptCaching, reasoningEfforts, reasoningAlwaysOn}`, `uptime`, `verification.tokenizer`, `distillationPolicy`. OpenAPI.
- A provider whose `maxOutputTokens` is below the request's output cap is skipped. OpenAPI.
- `models` moves on after a provider failure or a too-long prompt; authentication, balance and invalid-request errors end the request. Docs \[/migrate-from-openrouter]
- Responses and chunks carry no serving-provider field. Docs \[/migrate-from-openrouter]

## Prompt caching

Docs \[/api-reference/miscellaneous/prompt-caching]

- Implicit caching is automatic on providers that support it (OpenAI, Gemini, many open-source routes). NanoGPT also applies cache-affinity routing on eligible automatic routes, keyed on the request shape and the key or session; the affinity record lapses after about an hour without a matching request.
- Claude needs explicit cache intent: the body helper (`prompt_caching`, `promptCaching`, or body-level `cache_control`), inline `cache_control` parts, or the `anthropic-beta: prompt-caching-2024-07-31` header. Without one, Claude routes write no cache.
- The helper: `enabled` (a helper with only `ttl` does not enable caching; `true` is shorthand), `ttl` `"5m"` default or exactly `"1h"`, `cut_after_message_index`, `stickyProvider`, `explicitCacheControl` (no automatic breakpoints). A `1h` helper TTL also rewrites existing markers to one hour.
- At most 4 breakpoints per request across system, tools and messages; excess markers are pruned.
- Explicit cache controls on Chat Completions select pay-as-you-go billing and bypass subscription coverage for that request.
- `stickyProvider: true` answers `503` (`fallback_blocked_for_cache_consistency`) instead of failing over.
- `caching: true` or `:caching` is routing to a cache-capable provider; it adds no markers and sets no TTL. With no cache-capable provider the request fails.
- Claude write multipliers: `1.25x` for `5m`, `2.0x` for `1h`; read `0.1x`. Claude Sonnet 5.5 reads at `0.05x`. Gemini Pro adds a `$0.375` per million write surcharge and reads at `$0.20`.
- Minimum cacheable size follows the upstream route; a shorter prefix succeeds and caches nothing.
- Usage fields: `cache_creation_input_tokens`, `cache_read_input_tokens` and `prompt_tokens_details.cached_tokens`. The docs name the first two as the authoritative counts where models report aggregate prompt usage differently. A small non-zero `cache_creation_input_tokens` can appear on a hit.
- `x_nanogpt_pricing` can carry `cacheCreationInputTokens`, `cacheReadInputTokens`, `cacheTTL` and `cacheCost`.
- Probe on `anthropic/claude-haiku-5.5` with a 6,191-token prompt. With no cache intent, the turn wrote nothing and read nothing. The `prompt_caching: {enabled: true}` helper wrote 6,187 tokens (`cache_creation_input_tokens`), and the same request then read 6,187 (`cache_read_input_tokens` and `prompt_tokens_details.cached_tokens`). Its `usage.cost` fell from `0.000621` to `0.0000643` USD. An inline `cache_control` part on a stream wrote the cache the same way. On a cached reply `usage.input_tokens` is the uncached input only. `prompt_tokens_details.cache_write_tokens` never appeared.
- Probe: cached replies carry an undocumented `x_nanogpt_cache` object: `{requested, enabledForDispatch, supported, status: write_only|hit, ttl, readTokens, writeTokens}`. It also appears on an implicit hit (`minimax/minimax-m3`, `requested: false`, `status: hit`).
- Probe: the switch from subscription to pay-as-you-go could not be observed. The probe account's subscription is inactive (`GET /api/subscription/v1/usage` answers `state: inactive`, `routing.recommendedMode: paygo`). The rule rests on Docs alone.
- Gemini 4 Argon is implicit-only; `cache_control` has no effect. Gemini puts every system message in its system instruction, so changing any system row invalidates the cached prefix.

## Chat Completions response, usage and streaming

- `finish_reason`: `stop`, `length`, `content_filter`, `tool_calls`, `function_call`. OpenAPI. A mid-stream error chunk carries `finish_reason: "error"` and a top-level `error {status, message, code}`, then `data: [DONE]`. Docs \[/api-reference/miscellaneous/error-handling]
- A stream ends with `data: [DONE]`. A stream can also end at EOF with no terminator; the docs say to treat that as an error. Docs \[/api-reference/miscellaneous/streaming-protocol]
- Usage is not sent by default. `stream_options.include_usage: true`, `usage: {include: true}`, or non-streaming `include_usage: true` asks for it; prompt-caching helpers add it implicitly. The usage object can share the last chunk with `finish_reason`. Docs \[/api-reference/miscellaneous/streaming-protocol, /migrate-from-openrouter]
- Usage fields: `prompt_tokens`, `completion_tokens`, `total_tokens`, `prompt_tokens_details.{cached_tokens, audio_tokens}`, `completion_tokens_details.{reasoning_tokens, audio_tokens, accepted_prediction_tokens, rejected_prediction_tokens}`, `reasoning_tokens`, `citation_tokens`, `num_search_queries`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `input_tokens`. When the provider reports no usage, NanoGPT may backfill counts from `x_nanogpt_pricing`. Docs \[/api-reference/miscellaneous/streaming-protocol]
- `usage.cost` is present when billing finished before the response; asking for usage makes a non-streaming call wait briefly for it. `usage.currency` is `USD` or `XNO` (paid from a Nano balance). A subscription-covered request reports `0`. `cost_details` and `is_byok` are not returned. Docs \[/migrate-from-openrouter, /api-reference/endpoint/chat-completion]
- `x_nanogpt_pricing` rides the final chunk of a stream and the top level of a JSON response: `amount`, `currency`, `error`, and optional `cost`, `paymentSource`, `inputTokens`, `outputTokens`, `cacheCost`, `billedToTeam`, `billedTeamId`, `billedTeamName`, `requestId`, `isEstimate`. Docs \[/api-reference/miscellaneous/streaming-protocol, /migrate-from-openrouter]
- `X-Request-ID` is server-generated on every response; it is a correlation id, not an idempotency key. After a `models` fallback, `x_nanogpt_pricing.requestId` names the attempt that answered. A caller-sent `X-Request-ID` breaks the billing lookup. Docs \[/migrate-from-openrouter, /api-reference/miscellaneous/streaming-protocol]
- Probe: every reply carried `usage.cost` and `usage.currency: "USD"`, including the final chunk of a stream. The account pays from a USD balance, so XNO was not observed. `x_nanogpt_pricing` carried `amount`, `currency`, `cost`, `costUsd`, `usdCost`, `paymentSource: "USD"`, `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCost`, `requestId`, `usageSource`, `cacheUsageReported` and `billedTo*`; on Claude replies it carried only `amount` and `currency`.
- Probe: usage also carried `prompt_tokens_details.created_cache_tokens` on a DeepSeek reply. Claude replies carried an undocumented `message.anthropic_content` block array. Stream responses carried `x-nanogpt-stream-lane` and `x-requested-model` headers.
- A response echoes `service_tier` when the request sent one. Probe: replies carried `service_tier: "default"` without one. No `native_finish_reason`. Docs \[/api-reference/endpoint/chat-completion, /migrate-from-openrouter]
- Tool calls stream as OpenAI `delta.tool_calls[]` with `index`. Docs \[/api-reference/miscellaneous/streaming-protocol]
- Package: `@ai-sdk/openai-compatible` reads `message.reasoning_content ?? message.reasoning` and the same pair on deltas, so `/v1` reasoning arrives. It replays assistant reasoning as `reasoning_content`. Its default usage mapper reads only `prompt_tokens_details.cached_tokens` and `completion_tokens_details.reasoning_tokens`; `cache_creation_input_tokens`, `cache_read_input_tokens` and `x_nanogpt_pricing` pass through unread.

## Model lists

Docs \[/api-reference/endpoint/models], OpenAPI.

- `GET /api/v1/models` answers without a key. The plain list carries `id`, `object`, `created`, `owned_by` only. `?detailed=true` adds the fields below. `sort=favorites|mostused` reorders; `output_modalities=decisions|text,decisions` adds decision models.
- With a valid key, `/api/v1/models` follows the account's "Also show paid models" setting: a subscriber with it off sees only subscription models. `/api/subscription/v1/models` lists subscription models only; `/api/paid/v1/models` lists the rest; `/api/personalized/v1/models` lists the account's visible models and answers `401` to a missing or bad key. Docs \[/api-reference/endpoint/models, /api-reference/endpoint/personalized-models]
- Detailed fields: `name`, `description`, `context_length` (window shared by input and output, or `null`), `max_output_tokens` (or `null`), `architecture {modality, input_modalities, output_modalities}`, `capabilities {vision, reasoning, tool_calling, parallel_tool_calls, structured_output, pdf_upload, video_input}`, `reasoning_efforts`, `sampling_parameters`, `supported_service_tiers`, `pricing`, `icon_url`, `cost_estimate`, `category`, `distillationPolicy`, `available`, `status`, `unavailable_reason`, `providers`.
- `available: false` (with `status: "paused"`, `unavailable_reason: "tee_verification"`) marks a paused TEE entry; the plain list omits these. Exclude them when choosing a model; active rows may omit the field. A request to one answers `503 tee_verification_unavailable`. Probe: `TEE/qwen3.6-27b` answered `503`, type `service_unavailable`, code `tee_verification_unavailable`, `Retry-After: 30`, after about 15 seconds.
- `sampling_parameters {status: declared|partial|unknown, scope: "automatic_routes", supported_parameters, constraints {minimum, maximum, max_items}, conditional_parameters, providers[]}`. The model-level list is the intersection of the declared routes. `unknown` and `partial` do not mean unsupported. An omitted constraint does not mean unlimited.
- `pricing.prompt` and `pricing.completion` are USD per million tokens. `cacheReadInputPer1kTokens`, `cacheWriteInputPer1kTokens` (5-minute write) and `cacheWriteInputPer1kTokens1h` are USD per thousand. Long-context tiers: `firstContextThresholdTokens` with `*AboveFirstThreshold` prices, and `highContextThresholdTokens` with `*Above200k` prices; a prompt past a threshold bills every token at that tier. Request-priced tools carry `note: per_request|capped_input`, `request`, `cached_request`, `max_billable_prompt_tokens`, `muriel_request`.
- The OpenAI-style `supported_parameters` field and query filters are absent; use `capabilities`, `reasoning_efforts` and `sampling_parameters`. Docs \[/migrate-from-openrouter]
- Probe: the live detailed list also carries fields the page does not list: `capabilities.audio_input`, `capabilities.batch_api`, `open_weights`, `supported_batch_endpoints`, `retirement_date`, `successor`, `aliases`, `effective_pricing`, `privacy`, `subscription`, `icon_invert_dark`, and pricing keys `video_request`, `audio_input`, `image_output`. Live `input_modalities` words are `text`, `image`, `video`, `audio`. Live `reasoning_efforts` words are `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. Live `supported_service_tiers` words include `ultrafast`, which the docs do not name.

```text
probed 2026-12-06 — GET https://api.nano-gpt.com/api/v1/models?detailed=true, no key
rows 618; available:false 15; sampling_parameters.status declared 241, partial 242, unknown 135
sampling supported_parameters seen: max_tokens temperature stop top_p seed frequency_penalty presence_penalty
  max_completion_tokens top_k max_output_tokens repetition_penalty min_p logit_bias min_tokens stop_token_ids
  include_stop_str_in_output top_a logprobs ignore_eos tfs eta_cutoff epsilon_cutoff typical_p prompt_logprobs
  mirostat_mode mirostat_tau mirostat_eta no_repeat_ngram_size
moonshotai/kimi-k3 model-level declared: max_tokens max_completion_tokens stop seed (no temperature)
anthropic/claude-opus-5.5: capabilities.parallel_tool_calls false, sampling_parameters status partial
```

## Embeddings

Docs \[/api-reference/endpoint/embeddings, /api-reference/embeddings], OpenAPI `EmbeddingRequest`.

- Request: `input` (string or up to 2,048 strings), `model`, `encoding_format` (`float` default, `base64`), `dimensions` (supported models only), `user`. The docs and OpenAPI give no other field and no image item form.
- Response: `{object: "list", data[{object, index, embedding}], model, usage {prompt_tokens, total_tokens}}`. Embeddings report tokens and no cost. Docs \[/migrate-from-openrouter]
- Under ZDR-only routing a model without a ZDR route answers `400 zero_data_retention`.
- Errors: 400, 401, 429, 500.
- Image embedding: the docs give no image item wire form for `/v1/embeddings`. The live list states image input for some models only in free-text descriptions and extra fields (see below). Probe.
- Probe outranks Docs: `/v1/embeddings` takes image items, and the item shape differs by model. A 16x16 PNG data URL embedded on both families below; the error text of each refused shape names the accepted one.

| Model | Accepted image item | `input_type` | Refused |
| - | - | - | - |
| `cohere/embed-5-fast` | `{"content": [{"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}]}`, text parts allowed beside it | `image` for image-only items; `search_document` took a text-and-image item | a bare data-URL string; `{"image": ...}`; a bare part; `inputs`; `images` |
| `nvidia/Nemotron-3.5-Embed-1B-BF16` | a bare part array: `[{"type": "text", "text": "..."}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}]`, one image per item | `document` | the `{"content": [...]}` object |

- Probe: Cohere Embed 5 and Nemotron 3.5 Embed refuse a request with no `input_type` (`400 unsupported_input_format`: "input_type must be one of: search_query, search_document, classification, clustering, image." / "input_type must be query, document, or passage for this model.").
- Probe: an embedding reply's usage carries `prompt_tokens_details.image_tokens` (8 for the image item on Cohere, 0 for text).

```text
probed 2026-12-06 — POST /api/v1/embeddings, encoding_format float; error text verbatim
cohere/embed-5-fast   input ["red square"], input_type search_document            200, 2048 dims, image_tokens 0
cohere/embed-5-fast   input ["red square"], no input_type                         400 input_type must be one of: search_query, search_document, classification, clustering, image.
cohere/embed-5-fast   input [<data url string>], input_type image                 400 input_type image requires an image in every item.
cohere/embed-5-fast   input [{image: <data url>}], input_type image               400 Send 1–96 non-empty strings or objects with content containing text and image_url parts, with at most 16 images and 32 parts per item. Token arrays and extra content controls are unsupported.
cohere/embed-5-fast   input [{content:[image_url part]}], input_type image        200, 2048 dims, image_tokens 8
cohere/embed-5-fast   input [{content:[text part, image_url part]}], search_document 200, 2048 dims, image_tokens 8
nvidia/Nemotron-3.5-Embed-1B-BF16  input ["red square"], no input_type            400 input_type must be query, document, or passage for this model.
nvidia/Nemotron-3.5-Embed-1B-BF16  input [{content:[text part, image_url part]}], document 400 Send 1–1024 non-empty text strings or document content-part arrays with text and one PNG, JPEG, or WebP image_url per item (at most 16 images and 32 parts per item). Do not include retrieval prefixes or extra content controls.
nvidia/Nemotron-3.5-Embed-1B-BF16  input [[text part, image_url part]], document  200, 2048 dims, image_tokens 9
```

### Embedding and rerank model lists

- `GET /api/v1/embedding-models` documents `id`, `object`, `created`, `owned_by`, `name`, `description`, `dimensions` (default width), `max_dimensions`, `supports_dimensions`, `max_tokens`, `zero_data_retention`, `pricing {per_million_tokens, currency}`. Docs \[/api-reference/endpoint/embedding-models]
- Probe: live rows also carry `input_modalities`, `min_dimensions`, `allowed_dimensions` (a discrete set), `max_inputs`, `max_batch_tokens`, `input_types`, `encoding_formats`, `supports_contextual_chunks`, `max_chunks`, `max_images`, `max_image_base64_bytes`, `image_region_counts`, `included_in_subscription`, `supported_batch_endpoints`, and `pricing.per_million_image_tokens` with `pricing.image_token_billing`.
- Probe: `input_types` differ by family: Perplexity Embed V2 `query|document`; Cohere Embed 5 `search_query|search_document|classification|clustering|image`; Nemotron 3.5 Embed `query|document|passage`.
- Probe: the image-capable rows describe their image input only in prose: Perplexity "Image-only batches accept static PNG, JPEG, or WebP data URIs"; Cohere "Images use PNG, JPEG, or WebP URLs or data URLs, with up to 16 images"; Nemotron "Document items may contain one image with optional text". No row or page gives the JSON shape of an image item.
- `GET /api/v1/rerank-models`: Probe fields `id`, `object`, `owned_by`, `name`, `description`, `input_modalities`, `output_type` (`relevance_logit`), `max_tokens`, `max_documents`, `max_batch_tokens`, `included_in_subscription`, `zero_data_retention`, `pricing {per_million_tokens, currency}`.

```text
probed 2026-12-06 — GET /api/v1/embedding-models and /api/v1/rerank-models, no key
embedding rows 21; input_modalities [text, image] on perplexity/pplx-embed-v2-context-0.6b, -9b,
  cohere/embed-5-fast, cohere/embed-5-pro, nvidia/Nemotron-3.5-Embed-1B-BF16, -8B-BF16,
  gemini-embedding-2-preview, gemini-embedding-2
allowed_dimensions: perplexity [1024] / [1024, 2048]; cohere [256..2048]; qwen3.7-text-embedding [256..2560]
max_batch_tokens: perplexity 120000; cohere 128000; nemotron 300000; qwen3.7 2560000
rerank rows 1: nvidia/Nemotron-3.5-Rerank-8B-BF16, input text, max_tokens 32768, max_documents 1024
```

## Deprecations and moving aliases

- Moving aliases (`*-latest`, `openai/gpt-latest`, `anthropic/claude-fable-latest`) change their target; pin a version id to keep a model. Docs \[/api-reference/endpoint/models]
- NanoGPT does not serve Claude Sonnet 4 or Claude Opus 4.1. Docs \[/api-reference/miscellaneous/prompt-caching]
- Probe: each detailed row carries `retirement_date` and `successor`.
- Completions is legacy and best effort. `/api/v1/image-models` and `/v1/images/generations` are kept for compatibility beside the Image API. Docs \[/api-reference/endpoint/completion, /api-reference/image-generation]

## Probe log

Each line is one live call made with an operator key; values are the recorded answer, with ids and account data left out.

```jsonl
{"dated":"2026-12-06","base":"https://api.nano-gpt.com/api/v1","note":"tool-loop reasoning replay: prompt_tokens with and without padded thinking on the assistant tool-call row, about 1,500 tokens, field reasoning_content"}
{"id":"ng-kimi-replay","request":"POST /chat/completions","model":"moonshotai/kimi-k3","status":200,"prompt_tokens":{"with":1758,"without":257}}
{"id":"ng-glm-replay","request":"POST /chat/completions","model":"z-ai/glm-5.4","status":200,"prompt_tokens":{"with":1685,"without":184}}
{"id":"ng-minimax-replay","request":"POST /chat/completions","model":"minimax/minimax-m3.1-flash","status":200,"prompt_tokens":{"with":1986,"without":484}}
{"id":"ng-mimo-replay","request":"POST /chat/completions","model":"xiaomi/mimo-v2.6-flash","status":200,"prompt_tokens":{"with":1624,"without":123}}
{"id":"ng-hy4-replay","request":"POST /chat/completions","model":"tencent/hy4-flash","status":200,"prompt_tokens":{"with":1723,"without":222}}
{"id":"ng-deepseek-replay","request":"POST /chat/completions","model":"deepseek/deepseek-v4.1-flash","status":200,"prompt_tokens":{"with":328,"without":328}}
{"id":"ng-muse-ember-required","request":"POST /chat/completions","model":"meta/muse-ember","tool_choice":"required","status":400,"message":"This model only supports tool_choice=\"auto\". Required, named, and none tool choices are not supported."}
{"id":"ng-grok47-parallel","request":"POST /chat/completions","model":"x-ai/grok-4.7","status":200,"tool_calls":2}
{"id":"ng-grok47-parallel-off","request":"POST /chat/completions","model":"x-ai/grok-4.7","parallel_tool_calls":false,"status":200,"tool_calls":2,"runs":3}
{"id":"ng-grok43-parallel","request":"POST /chat/completions","model":"x-ai/grok-4.3","status":200,"tool_calls":2}
{"id":"ng-grok43-parallel-off","request":"POST /chat/completions","model":"x-ai/grok-4.3","parallel_tool_calls":false,"status":200,"tool_calls":1,"runs":3}
{"id":"ng-model-providers","request":"GET /models/{id}/providers","models":["moonshotai/kimi-k3","moonshotai/kimi-k3.1-pro","meta/muse-spark-1.3","meta/muse-ember","x-ai/grok-4.7","x-ai/grok-4.3"],"status":404,"code":"route_not_available","note":"the detailed list states max_output_tokens null for all six"}
{"id":"ng-kimi-forced-cap","request":"POST /chat/completions","model":"moonshotai/kimi-k3.1-pro","tool_choice":"required","tools":1,"runs":8,"max_tokens":{"64":{"status":200,"tool_calls":[1,1,0,1,1,0,0,1],"finish_reason":["length","tool_calls","length","length","length","length","length","tool_calls"],"reasoning_tokens":"19-35"},"1024":{"status":200,"tool_calls":[1,1,1,1,1,1,1,1],"finish_reason":"tool_calls","reasoning_tokens":"17-45"}}}
```
