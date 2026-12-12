---
kind: law
status: active
updated: 2026-12-06
---

# OpenAI API surface — usage, prices, other routes, errors and probes

The usage and price side of the direct OpenAI API, its routes beside chat, its errors and the probe record. Routes, models, the request and response fields, reasoning, tools, structured output, caching, the Sources and authority table and the citation tags live in `docs/law/openai-api-surface.md`. This doc states vendor facts, not our rulings.

## Usage and cost fields

| Route | Fields |
| - | - |
| Chat | `prompt_tokens`, `completion_tokens`, `total_tokens`; `prompt_tokens_details {cached_tokens, cache_write_tokens, audio_tokens, image_tokens, text_tokens}`; `completion_tokens_details {reasoning_tokens, audio_tokens, text_tokens, accepted_prediction_tokens, rejected_prediction_tokens}` |
| Responses | `input_tokens`, `output_tokens`, `total_tokens`; `input_tokens_details {cached_tokens, cache_write_tokens, cache_write_tokens_details {ttl_30m_tokens, ttl_12h_tokens}}`; `output_tokens_details {reasoning_tokens}`; `tool_usage` beside it |
| Embeddings | `prompt_tokens`, `total_tokens` |
| Images | `input_tokens`, `input_tokens_details {image_tokens, text_tokens}`, `output_tokens`, `output_tokens_details {image_tokens, text_tokens}`, `total_tokens`; `svg_usage` for SVG authoring |

- Probe: Chat and Responses report `cached_tokens` and `cache_write_tokens` on a prefix of about 2,350 tokens with no cache field sent. The first send writes the prefix and the second reads all but the last few tokens, which write again. Responses splits the write by lifetime in `cache_write_tokens_details`. `chat-latest` omits `cache_write_tokens`.
- Rejected prediction tokens bill as completion tokens. Ref \[/chat/subresources/completions/methods/create]
- The API returns no cost in money; cost is usage times the price table. Docs \[/guides/prompt-caching]

## Pricing

Standard tier, USD per 1M tokens. Short context is at most 272K input tokens. A longer prompt pays the long rates for the whole request: 2x input and cache, 1.5x output. Docs \[/pricing, /models/gpt-6.1-terra]

| Model | Input | Cached | 30m write | 12h write | Output | Long input, output |
| - | - | - | - | - | - | - |
| `gpt-6.2-astra` | 8 | 0.40 | 10 | 20 | 40 | 16, 60 |
| `gpt-6.2-sol` | 2 | 0.10 | 2.50 | 5 | 10 | 4, 15 |
| `gpt-6-astra` | 10 | 1 | 12.50 | 25 | 50 | 20, 75 |
| `gpt-6.1-sol` | 2 | 0.10 | 2.50 | 5 | 10 | 4, 15 |
| `gpt-6.1-terra` | 1 | 0.05 | 1.25 | 2.50 | 5 | 2, 7.50 |
| `gpt-6-sol` | 2 | 0.20 | 2.50 | 5 | 10 | 4, 15 |
| `gpt-6-luna` | 0.10 | 0.01 | 0.125 | 0.25 | 0.50 | 0.20, 0.75 |
| `gpt-5.6-sol` | 5 | 0.50 | 6.25 | 12.50 | 30 | 10, 45 |
| `gpt-5.6-terra` | 2 | 0.20 | 2.50 | 5 | 12 | 4, 18 |
| `gpt-5.6-luna` | 0.20 | 0.02 | 0.25 | 0.50 | 1.20 | 0.40, 1.80 |
| `gpt-5.5` | 5 | 0.50 | | | 30 | 10, 45 |
| `gpt-5.4` | 2.50 | 0.25 | | | 15 | 5, 22.50 |
| `gpt-5.5-pro`, `gpt-5.4-pro` | 30 | | | | 180 | 60, 270 |
| `chat-latest` | 5 | 0.50 | | | 30 | |
| `text-embedding-3-small`, `-3-large`, `ada-002` | 0.02, 0.13, 0.10 | | | | | |

- Flat-priced models (`gpt-5.4-mini`, `gpt-5.4-nano`, `gpt-5.2`, `gpt-5.1`, `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`, `o3`, the older `-pro` ids) are listed on the same page with one input, cached and output rate. Docs \[/pricing]
- Tiers: Batch and Flex are 50% of Standard; Fast is 2x Standard; Ultrafast is a multiple of Standard per model. Regional processing adds 10% on newer models, and Private Inference adds 40%. Docs \[/pricing]
- GPT Image models price text and image tokens apart: image input 8, image output 30, text input 5, cached image input 2, cached text input 1.25. Image cached rates apply only to images generated through Responses. Docs \[/pricing]
- Built-in tools: web search 10 USD per 1,000 calls plus content tokens at model rates (`web_search_preview` on non-reasoning models: 25 USD per 1,000, content tokens free); file search 2.50 USD per 1,000 calls plus 0.10 USD per GB-day of storage; containers per 20-minute session by memory size. Docs \[/pricing]

## Service tiers

| `service_tier` | Behavior | Source |
| - | - | - |
| `auto` | The project's setting, `default` unless configured | Ref |
| `default` | Standard price and speed | Ref |
| `flex` | 50% off, slower, may answer 429 `Resource Unavailable` (not billed); not on GPT-6.2; being wound down, no new models. `gpt-6-luna` serves and reports it | Docs \[/guides/flex-processing], Probe |
| `fast`, `priority` | Fast mode, up to 2.5x faster at 2x price. The docs say the response reports `priority`; on Chat it reports `fast`, and Probe outranks Docs | Docs \[/guides/fast-mode], Probe |
| `ultrafast` | Access-controlled; GPT-6.2 Astra, GPT-6.2 Sol, GPT-6 Astra, GPT-6.1 Sol; separate rate limits; Responses only | Docs \[/guides/ultrafast-mode] |
| `scale` | Scale Tier contract capacity | Ref |

- A tier not allowed for the project answers 400 `Invalid service_tier argument`. Docs \[/guides/error-codes]
- The response's `service_tier` states the tier that actually served the request. Ref \[/responses/methods/create]

## Embeddings

- Input: a string, a string array, a token array or an array of token arrays; at most 2,048 items. Each input is at most 8,192 tokens and never empty. All inputs together are at most 300,000 tokens per request; past that the request answers 400 with `code` and `type` `max_tokens_per_request`. Ref \[/embeddings/methods/create], Probe
- `dimensions` shortens the vector on `text-embedding-3` and later; `encoding_format: float|base64`; `user`. On `text-embedding-ada-002` it answers 400 `This model does not support specifying dimensions.`, and the width is 1536. Ref \[/embeddings/methods/create], Probe
- Response `data[] {embedding, index, object}`, `model`, `usage {prompt_tokens, total_tokens}`. Ref \[/embeddings/methods/create]

## Images

- `POST /images/generations`: `model`, `prompt` (at most 32,000 chars), `n` 1 to 10, `size` (`auto`, `1024x1024`, `1536x1024`, `1024x1536`, or `WIDTHxHEIGHT` on GPT Image 2 and 2.5), `quality` (`auto`, `low`, `medium`, `high`; `xhigh` and `max` on 2.5), `background`, `output_format` (`png`, `webp`, `jpeg`, `gif`, `svg`), `output_compression`, `moderation: auto|low`, `partial_images` 0 to 3, `stream`, `complexity`, `frame_count`, `frame_duration_ms`, `svg`, `safety_identifier`. Ref \[/images/methods/generate]
- Arbitrary sizes need width and height divisible by 16 and an aspect ratio between 1:3 and 3:1. A size off the grid answers 400 with type `image_generation_user_error`, not `invalid_request_error`. Ref \[/images/methods/generate], Probe
- A `low` quality 1024x1024 edit on `gpt-image-2.6-flare` reports 824 output image tokens. Probe
- GPT Image models always return base64 and take no `response_format` or `style`. Ref \[/images/methods/generate]
- `POST /images/edits` takes up to 16 `images[]` as `{file_id}` or `{image_url}`, a `mask`, and `input_fidelity`. The endpoint takes all three spellings: a JSON body with `images[]`, and a multipart form with `image[]` or `image`. All three return the same usage. A JSON `image_url` takes a base64 data URL. Ref \[/images/methods/edit], Docs \[/guides/image-generation], Probe

## Built-in tools (Responses)

| Tool | Request shape | Notes |
| - | - | - |
| `web_search` | `{filters {allowed_domains}, search_context_size, user_location, external_web_access}` | Sources need `include: web_search_call.action.sources`; `web_search_preview` is the legacy form; on `gpt-5` it needs effort above `minimal` |
| `file_search` | `{vector_store_ids, filters, max_num_results 1..50, ranking_options}` | Needs vector stores; results need `include: file_search_call.results` |
| `code_interpreter` | `{container: id or {type: auto, file_ids, memory_limit: 1g\|4g\|16g\|64g, network_policy}}` | Outputs need `include: code_interpreter_call.outputs` |
| `image_generation` | `{model, action: generate\|edit\|auto, size, quality, background, output_format, partial_images 0..3, input_image_mask, moderation, complexity}` | Default model `gpt-image-2.6-sunburst`; `complexity` overrides the outer effort |
| `mcp` | `{server_label, server_url\|connector_id\|tunnel_id, allowed_tools, require_approval, headers, authorization}` | `connector_id` is deprecated for newer models |

Ref \[/responses/methods/create], Docs \[/guides/tools-web-search, /pricing]

## Logprobs and `n`

- Chat: `logprobs` and `top_logprobs` 0 to 20. Responses: `top_logprobs` plus `include: message.output_text.logprobs`. Ref \[/chat/subresources/completions/methods/create, /responses/methods/create]
- Reasoning models refuse `top_logprobs` unless the effort is `none`. Docs \[/guides/latest-model]
- `n` exists on Chat only; newer models reject any explicit `n`. Ref \[/chat/subresources/completions/methods/create]

## Errors and rate limits

| HTTP | Code or cause | Meaning | Retry |
| - | - | - | - |
| 400 | `invalid_request_error`, `Invalid service_tier argument` | Malformed request or a tier the project lacks | No |
| 401 | Invalid authentication, incorrect key, no organization, IP not allowlisted | The key or the caller | No |
| 403 | Unsupported country or region; Daybreak access missing; a key without the endpoint's scope (`Missing scopes: <scope>`) | Not the key | No |
| 404 | `model_not_found` | The project cannot reach the model | No |
| 429 | `rate_limit_exceeded`, `slow_down` | Temporary; follow `Retry-After` | Yes |
| 429 | `credit_balance_exhausted`, `organization_spend_limit_exceeded`, `project_spend_limit_exceeded`, `api_key_spend_limit_exceeded`, `organization_usage_limit_exceeded` | Billing or a limit; needs user action | No |
| 429 | Flex `Resource Unavailable` | No capacity; not billed | Later |
| 500 | Server error | Transient | Yes |
| 503 | `server_is_overloaded` (`service_unavailable_error`) | Transient; follow `Retry-After` | Yes |

Docs \[/guides/error-codes, /guides/rate-limits, /guides/flex-processing]

- Error body: `{error: {message, type, param, code}}`. A missing-scope 403 sends `error` as a bare string. Docs \[/guides/error-codes], Probe
- Billing 429s share the status with rate limits and differ only in `error.code`. The billing `error.type` can be `insufficient_quota`; `slow_down` has type `rate_limit_error`. Read `error.code` to tell them apart. Docs \[/guides/error-codes, /guides/spend-limits]
- `OPENAI_SPEND_CODES` in `packages/inference/src/backends/http/error-classify.ts` holds the billing codes the classifier reads. `tests/inference/backends/http/spend-codes-sourced.repo.int.test.ts` refuses a member this doc does not name.
- `Retry-After` appears only on a temporary 429 and a 503 overload. It never marks a quota, billing or user-action error as retryable. Docs \[/guides/rate-limits]
- Rate-limit headers: `x-ratelimit-limit-requests`, `-tokens`; `x-ratelimit-remaining-requests`, `-tokens`; `x-ratelimit-reset-requests`, `-tokens` as Go durations (`1s`, `6m0s`); `x-ratelimit-limit-project-tokens`, `-remaining-project-tokens`, `-reset-project-tokens` when a project cap applies. Docs \[/guides/rate-limits]
- Limits are RPM, RPD, TPM, TPD, IPM and audio minutes per model, per usage tier (Build, Launch, Grow), shared within a listed model family. A ramp-rate limit (`slow_down`) applies past about 1M TPM. Docs \[/guides/rate-limits]
- Official SDKs default to a 10 minute timeout and retry 408, 429 and 503. Docs \[/guides/flex-processing, /guides/rate-limits]

## Data retention

- A stored response is kept at least 30 days. ZDR forces `store: false` on Responses and Chat Completions. Docs \[/guides/your-data]
- Prompt-cache KV tensors may sit in GPU-local storage up to 24 hours; every caching feature is ZDR-compatible. Docs \[/guides/prompt-caching]
- An audio reply on Chat expires at `audio.expires_at`. Ref \[/chat/subresources/completions/methods/create]

## Endpoints not modelled

These share the key and base. No route or capability row reads them.

| Endpoint | Path | Note |
| - | - | - |
| Batch | `/batches` with a `.jsonl` file of `/v1/responses`, `/v1/chat/completions`, `/v1/embeddings`, `/v1/completions`, `/v1/moderations`, `/v1/images/generations` lines | 50% off, done within 24 hours, its own queued-token limit |
| Realtime and Live | `/realtime` (WebSocket, WebRTC, SIP), `/realtime/client_secrets`, `/live/sessions` | Speech-to-speech sessions; `OpenAI-Safety-Identifier` header |
| Audio | `/audio/speech`, `/audio/transcriptions`, `/audio/translations` | `/audio/translations` is scheduled for shutdown |
| Moderations | `/moderations` | Free |
| Files and uploads | `/files`, `/uploads` | Purpose `user_data` for model inputs |
| Vector stores, containers, conversations, evals, fine-tuning, videos, Agents API, Admin | their own paths | |

Docs \[/guides/batch, /guides/realtime, /deprecations]

## Shared SDK transport (@ai-sdk/openai, pinned in `pnpm-workspace.yaml`)

The direct row builds both chat routes with `@ai-sdk/openai` (`packages/inference/src/backends/openai-compat/model.ts`). These are the package's standing behaviors. Package.

- Chat emits every documented body field except `audio`, `modalities`, `moderation`, `n` and `web_search_options`. Its `serviceTier` enum lacks `scale`, and its `promptCacheOptions.ttl` takes only `30m`, matching the Chat route.
- Responses emits every documented body field except `access_programs`, `background`, `background_options`, `image`, `moderation`, `storage_routing` and `stream_options`.
- On an id its catalog calls a reasoning model, Chat drops `temperature`, `top_p` and `logprobs` unless the effort is `none`, with a warning per field. It moves `max_tokens` to `max_completion_tokens`, and drops a `flex` tier on a model its table says lacks it.
- Responses sets `reasoning.summary: detailed` whenever an effort other than `none` is set and no summary is given.
- Responses adds `include: ["reasoning.encrypted_content"]` itself when `store` is `false` on a model it calls reasoning. It adds `message.output_text.logprobs`, web search sources and code interpreter outputs when the matching option or tool is present.
- Responses `store` defaults to `true` in the package as on the vendor.
- Usage: both converters subtract `cache_write_tokens` from the uncached input and carry the raw frame. The Responses converter types `cache_write_tokens_details` but folds both lifetimes into one write count.
- An assistant message's `phase` rides only when its provider options carry `phase`.

## Top-level `verbosity` on Chat Completions

The chat route sends the SDK option `textVerbosity` as the top-level body field `verbosity`, in both `@ai-sdk/openai` and `@ai-sdk/openai-compatible`. OpenAI reads the field on `/v1/chat/completions`:

- An unknown value answers 400 `Invalid value: 'bogus'. Supported values are: 'low', 'medium', and 'high'.`, so the server parses the field.
- On one prompt, `low` and `high` move the reply length in opposite directions from the request with no field.

A plain OpenAI-compatible server can take the same field and drop it in silence. `docs/law/deepseek-api-surface.md` records DeepSeek doing so.

The probe sends the prompt `Explain why the sky is blue.` to `gpt-5-nano` with `reasoning_effort: minimal`, once with no field and once per value. The capture holds each request body without its message, the status, the `x-request-id` header, the error, the usage and the reply length in characters.

```jsonl
{"dated":"2026-12-05","prompt":"Explain why the sky is blue."}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600},"status":200,"requestId":"req_16253342dc1d418dabe2dc7495d83597","error":null,"usage":{"prompt_tokens":13,"completion_tokens":182,"total_tokens":195,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":879}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"low"},"status":200,"requestId":"req_77edd283c47c4531a3480225f76203d3","error":null,"usage":{"prompt_tokens":13,"completion_tokens":143,"total_tokens":156,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":671}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"high"},"status":200,"requestId":"req_db1d61f7457b4cf99055430a92617397","error":null,"usage":{"prompt_tokens":13,"completion_tokens":270,"total_tokens":283,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":1342}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"bogus"},"status":400,"requestId":"req_6b407de41dc842e7a72eeb74f138b014","error":"Invalid value: 'bogus'. Supported values are: 'low', 'medium', and 'high'.","usage":null,"replyChars":null}
```

## Probe record for the route and error rows

The rows tagged Probe in this doc and in `docs/law/openai-api-surface.md` rest on this capture. Each request was a few tokens on the cheapest model that answers the question, with the operator probe key read in process. Each line keeps the status, the `x-request-id` header, the error code and the field the row rests on.

- `GET /models` rows carry `id`, `object`, `created`, `owned_by` and `shutdown_date`. `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `o3` carry `2026-12-11`.
- A tool turn on `gpt-6.1-terra` over Chat answers 400 with `param: reasoning_effort` at any effort but `none`. At `none` it calls the tool. On Responses it calls the tool at `low`.
- A key without an endpoint's scope answers 403 with `Missing scopes: <scope>` in a bare-string `error`. A wrong key answers 401 `invalid_api_key`.
- `/images/edits` takes a JSON body and both multipart spellings; a bad size answers the same 400 to each.
- A Chat `n: 1` is accepted.

```jsonl
{"dated":"2026-12-06"}
{"probe":"terra-chat-tools-effort-low","status":400,"id":"req_20cdde8cbf69489cb8577b9943e75d26","code":"invalid_request_error","param":"reasoning_effort"}
{"probe":"terra-chat-tools-effort-none","status":200,"id":"req_b017ec510b3b499097bf4a8d25b9d168","toolCall":true}
{"probe":"terra-responses-tools","status":200,"id":"req_ab2e237ba73a4d70a4fec9a9be60211f","toolCall":true}
{"probe":"project-key-on-admin-endpoint","status":403,"id":"6a97f7c6-66f4-4254-96b4-86f8d752258e","error":"Missing scopes: api.management.read"}
{"probe":"summary-auto-gpt-6-luna","status":200,"id":"req_6016a4bff9b74f8ca13f2afec3930003","reasoningTokens":86,"summaryText":[true]}
{"probe":"replay-unchanged","status":200,"id":"req_d10090ea22e149af8d12239952583fc7","removed":[]}
{"probe":"replay-noId","status":200,"id":"req_e9487ac35b1e4190bf92495b1988f379","removed":[]}
{"probe":"replay-editedPrefix","status":200,"id":"req_e63fd2e4bfea452e930edcb0294fc588","removed":["prefix_mismatch"]}
{"probe":"replay-forgedEncrypted","status":400,"id":"req_a26c0af9719644f486a4e6bb25b63e5e","code":"invalid_encrypted_content"}
{"probe":"cache-chat-1","status":200,"id":"req_ef55355609c3447d9f7b26773a4d6757","cache":{"cached_tokens":0,"cache_write_tokens":2351,"audio_tokens":0}}
{"probe":"cache-chat-2","status":200,"id":"req_803491f99e9a4a0a9755f3810ec596e3","cache":{"cached_tokens":2343,"cache_write_tokens":8,"audio_tokens":0}}
{"probe":"cache-chat-ttl12h","status":400,"id":"req_afe2394e21214c49b0e42732f712ed0b","code":"invalid_value"}
{"probe":"cache-resp-12h-2","status":200,"id":"req_79683dcc07e14001a273d640739af060","cache":{"cache_write_tokens":8,"cache_write_tokens_details":{"ttl_12h_tokens":8,"ttl_30m_tokens":0},"cached_tokens":2348}}
{"probe":"ping-max1-gpt-6-luna-default-effort","status":400,"id":"req_f2c719ad114940f9b439850189fd2f01","code":"invalid_request_error","param":null}
{"probe":"ping-max1-gpt-6-luna-effort-none","status":400,"id":"req_090b0e00c43c4046bc0c67230be5eb0a","code":null}
{"probe":"ping-max16-gpt-6-luna-effort-none","status":200,"id":"req_fce8eccd2c07420aa13bd2ed0f8c5d55","finish":"stop"}
{"probe":"essay-max4-gpt-6-luna-effort-none","status":200,"id":"req_c7abe466a7064774a790ed21d58febb0","finish":"length"}
{"probe":"ping-max1-gpt-6.1-sol-effort-low","status":400,"id":"req_9124acc19ae64ad08f3e99bb5a47eb83","code":null}
{"probe":"tier-fast-gpt-6-luna","status":200,"id":"req_0b0225a008094c2180324a969339a7bb","serviceTier":"fast"}
{"probe":"embed-128x2400","status":400,"id":"req_66c11b9d070d4253a494bd30982ff0ad","code":"max_tokens_per_request"}
{"probe":"edit-json-real","status":200,"id":"req_0292817fc3cd435099c539637b49e212","outputImageTokens":824}
{"probe":"edit-multipart-image-real","status":200,"id":"req_0d51efc5d98c45f7965f0b27c2881a4a","outputImageTokens":824}
{"probe":"chat-on-gpt-5.5-pro","status":404,"id":"req_5b2f2d7801f14ecd89a594c42887a4ba","code":"invalid_request_error"}
```
