---
kind: law
status: active
updated: 2026-12-06
---

# NanoGPT API surface replies — vendor facts for the other routes, billing and errors

The mined vendor surface of the NanoGPT routes beside chat: Completions, Responses, Messages, rerank, the Image API, batches, balance and billing, rate limits, errors, x402 and the agent-capabilities manifest. Chat, models, samplers, thinking, caching and embeddings are in `docs/law/nanogpt-api-surface.md`, which also holds the route table. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://docs.nano-gpt.com> (per-page link below; the page list is `https://docs.nano-gpt.com/llms.txt`) | What the vendor promises |
| OpenAPI | `https://docs.nano-gpt.com/api-reference/openapi.json`, read schema by schema | The published request and response schemas |
| Probe | Public GETs and keyed calls against `https://api.nano-gpt.com/api/v1` on a pay-as-you-go account with no active subscription | What the vendor serves |
| Package | Published sources of `@ai-sdk/openai-compatible`, the package the docs name for the AI SDK | Cross-check |

Probe outranks Docs. Where they disagree, the row says so. Every `\[/...]` path below hangs off `https://docs.nano-gpt.com`. The docs and the OpenAPI file sometimes disagree; each row names which one it rests on.

## Completions

`POST /api/v1/completions` is best effort: not every upstream serves the legacy API. It takes the suffix parser, `:reasoning-exclude`, the `provider` object and returns `effective_sampler_parameters` for the controls it supports. Docs \[/api-reference/endpoint/completion]

## Responses

Docs \[/api-reference/endpoint/responses]

- Stateful by default: storage keeps a response up to 7 days unless `store: false`, `retention_days: 0`, or a team or user default says otherwise. `previous_response_id` and `background` need retention above 0. `store: false` does not switch off API-key request logging; `X-Require-No-Logging: true` refuses a logged key with `403 request_logging_enabled`.
- Fields: `model`, `models` (at most 4), `provider`, `input`, `instructions`, `max_output_tokens` (minimum 16), `max_tool_calls`, `temperature`, `top_p` (both "not supported by reasoning-capable models"), `presence_penalty`, `frequency_penalty`, `top_logprobs` (0 to 20), `tools`, `tool_choice` (`auto|none|required|{type:function,name}|allowed_tools`), `parallel_tool_calls`, `stream`, `stream_options {include_obfuscation}`, `store`, `retention_days`, `previous_response_id`, `reasoning {effort, summary, exclude}`, `text {format, verbosity: low|medium|high}`, `metadata` (16 keys), `truncation`, `context_management`, `user`, `seed`, `conversation`, `include`, `safety_identifier`, `prompt_cache_key`, `background`, `service_tier`.
- `reasoning.effort` lists `none|minimal|low|medium|high|xhigh`; `summary` takes `none|auto|detailed|concise`.
- Stream events include `response.reasoning.delta` and `response.reasoning.done` for reasoning text; terminal events are `response.completed`, `response.incomplete`, `response.failed`. Usage rides the terminal event's `response.usage`.
- Statuses: `queued`, `in_progress`, `completed`, `incomplete`, `failed`, `cancelled`.
- Background mode runs about 800 seconds at most and cannot stream. GPU-TEE models cannot stream on this route.
- Hosted tool search (`nanogpt:tool_search` with `defer_loading` functions) is Responses-only. Docs \[/api-reference/miscellaneous/hosted-tool-search]

## Messages

Docs \[/api-reference/endpoint/messages]

- Anthropic Messages shape for every NanoGPT model; non-Anthropic models are translated through an OpenAI-style chat request. Base for the Anthropic SDK: `https://api.nano-gpt.com/api`.
- Required: `model` (or `models`), `max_tokens`, `messages`. Optional: `system`, `stream`, `models`, `provider`, `temperature`, `top_p`, `top_k`, `stop_sequences`, `tools`, `tool_choice` (`auto|none|any|required|{type:tool,name}`), `disable_parallel_tool_use`, `thinking`, `metadata`, `service_tier` (`auto|default|standard|flex|fast|priority|batch`).
- `thinking.budget_tokens` at least 1024 and below `max_tokens`; on a model without thinking the field is stripped. `output_config.effort: "none"` is refused; the `none` suffix sends `thinking: {type: "disabled"}`.
- Stop reasons: `end_turn`, `max_tokens`, `stop_sequence`, `tool_use`, `content_filter`, `refusal`.
- Request timeout 800 seconds; tool arguments about 100 KB per call. GPU-TEE models cannot stream here.
- `anthropic-version` is accepted and not required. Token counts use NanoGPT's accounting.

## Rerank

Docs \[/api-reference/endpoint/rerank]

- `POST /api/v1/rerank` takes `model`, `query` (non-empty string), `documents` (1 to 1,024 non-empty strings; images unsupported), `top_n` (1 to the document count; default all), `return_documents` (default `false`). Other fields are rejected. No streaming.
- Each query-document pair up to 32,768 tokens; a request up to 300,000, estimated from text bytes.
- Response: `results[{index, relevance_score, document.text?}]` sorted by descending score, ties in input order; `relevance_score` is a raw logit and can be negative; `usage {prompt_tokens, total_tokens}`.
- Every document is scored and billed, including ones `top_n` leaves out. `x-nanogpt-cost-usd` carries the request cost.
- Errors: `400` (including `context_length_exceeded`, `input_batch_too_large`), `401`, `404`, `429`, `503`.

## Image API

Docs \[/api-reference/image-generation, /api-reference/endpoint/image-api-generate, /api-reference/endpoint/image-api-models, /api-reference/endpoint/image-api-model-endpoints, /api-reference/endpoint/image-models, /api-reference/endpoint/image-generation-openai, /api-reference/endpoint/image-edits]

- ZDR does not cover image generation or editing.
- `POST /api/v1/images` (JSON only): `model`, `prompt`, `n` (`nImages` wins if both), `resolution`, `aspect_ratio`, `quality`, `output_format`, `seed`, `input_references` (image URL strings, data URLs or `image_url` objects). Mixing `input_references` with legacy image aliases answers `conflicting_image_inputs`. No streaming (`unsupported_stream`); a non-empty `provider` answers `unsupported_provider_options`.
- `GET /api/v1/images/models` (no key needed): `id`, `name`, `description`, `created`, `owned_by`, `architecture.{input,output}_modalities`, `supported_parameters`, `supports_streaming` (always `false`), `endpoints` URL, `capabilities {image_generation, image_to_image, inpainting, nsfw}`, `category`.
- `GET /api/v1/images/models/{modelId}/endpoints`: one public endpoint per model with `provider_name`, `provider_slug`, `provider_tag` (`null`), `supported_parameters`, `allowed_passthrough_parameters` (empty), `supports_streaming`, `pricing`, `input_reference_constraints`.
- Legacy `GET /api/v1/image-models` (`detailed=true` default): `supported_parameters.{resolutions, max_images, rendering_speed, fixed_image_count}`, `capabilities`, `pricing`, `tags`.
- OpenAI-compatible `POST /v1/images/generations`: `prompt` (required), `model`, `n` (default 1), `size`, `response_format` (`b64_json` default, `url`), `user`, `imageDataUrl`, `imageDataUrls`, `maskDataUrl`, `strength`, `guidance_scale`, `num_inference_steps`, `kontext_max_mode`, `seed`, and for GPT Image models `quality`, `output_format`, `output_compression`, `background`. Each `data[i]` holds `b64_json` or `url`, never both; a `url` request may fall back to `b64_json`. Signed URLs expire after 24 hours. Input images must be base64 data URLs, 4 MB or smaller after encoding.
- Image edits take multipart (`image`, `image[]`, `mask`, `prompt`, `model`, `size`, `n`) or JSON with data URLs. Errors: `missing_image_input`, `image_input_too_large`, `invalid_multipart_body`, `rate_limit_exceeded`.
- An output over roughly 3.5 MB comes back as a download `url` instead of `b64_json`. Docs \[/integrations/sillytavern]

## Batches

Docs \[/api-reference/endpoint/batches]

- File-backed (OpenAI-compatible, base `https://api.nano-gpt.com/api/v1`): `/files` and `/batches` with create, list, retrieve, cancel and delete. Inline (base `https://api.nano-gpt.com/api/beta`): `/batches` with the requests in the body, up to 10,000 requests, 20 MiB of input and 250,000 requested output tokens. Native Anthropic Message Batches: `/api/v1/messages/batches`, up to 100,000 requests for one Claude model.
- Row endpoints: `/v1/chat/completions`, `/v1/responses`, `/v1/embeddings`; one endpoint and one model per batch; no streaming; completion window `24h` only.
- Responses batches serve direct OpenAI models only and force `store: false`. Embeddings batches serve `text-embedding-3-small`, `-3-large` and `-ada-002` only, at 50% of the synchronous price.
- TEE, private-execution and zero-retention models, and ZDR keys or teams, cannot create batches.
- Statuses: `validating`, `in_progress`, `finalizing`, `completed`, `failed`, `expired`, `cancelling`, `cancelled`.
- Batches bill from balance, never from subscription tokens. Each model's `supported_batch_endpoints` in the detailed list names the batch routes it takes.

## Balance, usage and billing

- `POST /api/check-balance` answers `{usd_balance, nano_balance, nanoDepositAddress}`; both balances are strings. Rate limit 60 per minute per IP. OpenAPI, Docs \[/api-reference/miscellaneous/rate-limits]
- `GET /api/v1/api-keys/current` replaces OpenRouter's `GET /key`. Docs \[/migrate-from-openrouter]
- `GET /api/v1/usage?from&to&group_by=day|model|day,model` answers spend, refunds, requests and tokens for the calling key only, in UTC buckets (`totals`, `byDay`, `byModel`, `byDayModel`, each `{requests, costUsd, refundedUsd, netCostUsd, inputTokens, outputTokens, reasoningTokens, totalTokens}`). Cached up to 60 seconds. OpenAPI.
- `GET /api/v1/usage/requests/{request_id}` answers one recorded primary charge for an `X-Request-ID` for 24 hours: `cost` (exact decimal string), `currency` (`USD` or `XNO`), `usage {input_tokens, output_tokens, reasoning_tokens}` (possibly estimated). A `404` can mean pending; honor `Retry-After: 30`. `409 ambiguous_request_id` names several charges. OpenAPI, Docs \[/api-reference/endpoint/request-billing]
- `GET /api/subscription/v1/usage` answers subscription quotas (`dailyInputTokens`, `weeklyInputTokens`, `dailyImages`, each `{used, remaining, percentUsed, resetAt}`), `state` and `routing.recommendedMode`. OpenAPI.
- Pay-as-you-go requests reserve balance for the full output cap before they run; a large cap can answer `402 insufficient_balance` while some balance remains. Docs \[/integrations/deepseek-harness]
- There is no minimum fee per query. Docs \[/api-reference/miscellaneous/pricing]

## Rate limits

Docs \[/api-reference/miscellaneous/rate-limits]

- No global requests-per-second limit; limits depend on endpoint, billing and account. Handle every `429` by waiting for `Retry-After` when present.
- Per-key limits (daily, weekly, monthly; UTC calendar windows) on requests, USD, input token units and subscription input tokens. Reaching one answers `429` `rate_limit_error` with codes `api_key_rpd_limit`, `api_key_usd_limit`, `api_key_input_token_limit` and their weekly and monthly forms, plus `api_account_monthly_usd_limit`, `api_key_usage_unavailable` (`429`, retry after five seconds) and `account_usage_unavailable` (`503`).
- Endpoint defaults: embeddings, rerank and moderations 100 per second per IP and 3,000 per minute per caller; `count_tokens` 120 per minute; usage 60 per minute per key; check-balance 60 per minute per IP.
- Subscription traffic has concurrency and burst limits (16 at once, 60 a minute); free models have their own limits.

## Errors

Docs \[/api-reference/miscellaneous/error-handling]

| HTTP | Meaning | Client action |
| - | - | - |
| 400 | Invalid request | Fix it |
| 401 | Missing or invalid key | Fix the key |
| 402 | Insufficient balance | Add funds |
| 403 | Authenticated but not permitted | Change model, feature or permission |
| 404 | Not found | Check the id |
| 408, 504 | Timeout | Retry with backoff |
| 409 | Conflict | Resolve state |
| 413 | Payload too large | Shrink it |
| 429 | Rate limit, daily key cap, or authentication throttle | Wait `Retry-After` |
| 500 | Server error | Retry with backoff |
| 503 | Temporarily unavailable | Retry with backoff |

- OpenAI-compatible envelope on `/api/v1/*`: `{error: {message, type, code?, param?}}`; `error.code` is a string. Messages uses the Anthropic envelope. Some older `/api/*` routes answer `{error: <int>, message}` (the OpenAPI `Error` schema). `metadata` is not returned. Docs \[/api-reference/miscellaneous/error-handling, /migrate-from-openrouter], OpenAPI.
- Error types: `invalid_request_error`, `authentication_error`, `permission_denied_error` or `permission_error`, `not_found_error`, `rate_limit_error`, `server_error`, `service_unavailable`, `api_error`.
- Codes: request validation (`missing_required_parameter`, `invalid_parameter_value`, `invalid_json`, `invalid_json_schema`, `tool_choice_unsupported`, `image_input_not_supported`, `unsupported_input_modality`, `unsupported_batch_input`, moderation codes); content (`content_policy_violation`, `context_length_exceeded`, `empty_response`); routing (`model_not_found`, `model_not_allowed`, `model_not_available`, `all_fallbacks_failed`, `no_fallback_available`, `fallback_blocked_for_cache_consistency`, `native_web_search_unavailable`, `claude_request_declined` (403), `claude_route_temporarily_unavailable` (503)); balance (`memory_balance_required`, `webSearch_balance_required`, `both_balance_required`); rate limiting (see "Rate limits"; `authentication_rate_limited`). Key codes `invalid_api_key` and `missing_api_key` sit on 401. Docs \[/api-reference/miscellaneous/error-handling, /api-reference/endpoint/responses]
- Every 403 code the docs name is a policy refusal, not a bad key: `api_key_ip_not_allowed`, `api_key_origin_not_allowed`, `claude_request_declined`, `request_logging_enabled`, and a ZDR conflict. Docs \[/authentication, /api-reference/miscellaneous/error-handling, /api-reference/endpoint/responses, /migrate-from-openrouter]
- `authentication_rate_limited`: `429`, type `authentication_error`, `Retry-After`, and `x-nanogpt-auth-rate-limit-reason` (`credential_blocked`, `ip_restricted`, `missing_credential_throttled`). It throttles a repeatedly rejected credential, up to 15 minutes; retrying with the same key does not shorten it.
- An unavailable provider answers `400` (OpenRouter answers `404`); a ZDR conflict answers `403`. Docs \[/migrate-from-openrouter]
- Retry `408`, `429`, `500`, `503`; do not retry `400`, `401`, `402`, `403`, `404`, `409`, `413`.
- `content_policy_violation` is a 400 and is not charged. A `content_filter` finish after output started bills input and the output so far. `empty_response` is not charged.
- A stream failure does not settle whether a charge was recorded; use the request billing lookup.

## x402 and accountless payment

- The docs carry no x402 page: `/api-reference/miscellaneous/x402` redirects to the introduction. The chat and Responses pages still name "accountless payment" only as a case the Advisor excludes. Docs \[/api-reference/endpoint/chat-completion, /api-reference/endpoint/responses], Probe.
- `GET https://api.nano-gpt.com/api/v1/x402/endpoints` answers `404 route_not_available` ("This route is not available on the standalone API"); the website host answers `404` too. Probe.
- No row or route reads a payment flow.

## Agent capabilities manifest

- `GET /api/v1/agent-capabilities` answers without a key. The hosted tool search page points at its `toolSearch` member for the current tool-search contract. Docs \[/api-reference/miscellaneous/hosted-tool-search], Probe.
- Probe: top-level members `object` (`agent_capabilities.manifest`), `version`, `baseUrl` (the website host), `auth` (bearer and `x-api-key` headers, `https://nano-gpt.com/auth.md`, OAuth metadata URLs), `standards` (MCP target, A2A), `mcp` (`@nanogpt/mcp`), `toolSearch` (`status: pilot`, `supportedApis: [responses]`, `incompatibleApis: [chat_completions, messages]`, `defaultMaxResults` 5, `maximumMaxResults` 50), `groups`, `adapters`, `capabilities` (one entry per API: `endpoint`, `method`, `mcpTool`, `mcpStatus`, `inputSchemaSummary`, `auth`, `catalogUrl`, `asyncBehavior`) and `meta`.
- Probe: the `capabilities` list names chat completions, responses, Anthropic messages, the model catalogs, embeddings, image, video, audio, search, scraping, moderation and detection. It has no rerank entry.
