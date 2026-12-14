---
kind: law
status: active
updated: 2026-12-06
---

# Anthropic API surface — vendor facts for every route

The vendor surface of the Claude API (`https://api.anthropic.com`) and of the Claude Agent SDK: models, routes, fields, values, limits, prices, error codes and documented interactions. This doc is the citation home for the measured rows in `packages/inference/src/capability/sources/measured/anthropic.ts`. Per-model capability rulings live in that file and in `packages/inference/src/capability/sources/curated/anthropic.ts`; transport behavior lives in the file headers of `packages/inference/src/backends/anthropic-messages/` and `packages/inference/src/backends/agent-sdk/`. This doc states vendor facts, not our rulings.

This doc holds the request side. Replies, usage, streaming, errors, prices, beta headers, deprecations and the Agent SDK live in `docs/law/anthropic-api-surface-replies.md`.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://platform.claude.com/docs/en> (per-page path below; the `.md` variant of each page is the vendor's own markdown) | What the vendor promises |
| SDK docs | <https://code.claude.com/docs/en/agent-sdk> (per-page path below) | What the Agent SDK promises |
| Probe | A live call with the operator probe key, read through `tooling/src/floor/process/operator-keys.ts` | What the vendor does |
| Package | `@ai-sdk/anthropic` and `@anthropic-ai/claude-agent-sdk` at the pins in `pnpm-workspace.yaml` | What the SDK sends, strips or renames |

Probe outranks Docs, and Docs outrank Package. The SDK strips or rewrites some fields before sending (see "Package cross-check" in `docs/law/anthropic-api-surface-replies.md`), so only a raw request shows the API answer. A `Docs [/x]` cite means `https://platform.claude.com/docs/en/x`; a `SDK docs [/x]` cite means `https://code.claude.com/docs/en/agent-sdk/x`.

## Routes, auth and API versions

| Route | Path | Notes | Source |
| - | - | - | - |
| Messages | `POST /v1/messages` | Chat, tools, thinking, structured output, streaming | Docs \[/api/messages/create] |
| Token counting | `POST /v1/messages/count_tokens` | Free; own RPM limit | Docs \[/api/messages/count_tokens, /build-with-claude/token-counting] |
| Message Batches | `POST /v1/messages/batches`, `GET /v1/messages/batches`, `GET /v1/messages/batches/{message_batch_id}`, its `/results` and `/cancel`, `DELETE` on the batch | 50% discount, asynchronous | Docs \[/api/messages/batches] |
| Models | `GET /v1/models`, `GET /v1/models/{model_id}` | Capability and limit facts per model | Docs \[/api/models/list, /api/models/retrieve] |
| Files | `POST /v1/files`, `GET /v1/files`, `GET /v1/files/{file_id}`, `GET /v1/files/{file_id}/content`, `DELETE /v1/files/{file_id}` | Out of beta; the old `files-api-2025-04-14` header still works and returns the beta shapes | Docs \[/api/files, /build-with-claude/files] |

- Request headers: `anthropic-version` (required), the key in `x-api-key` or `Authorization: Bearer`, optional `anthropic-beta` (comma list, or the header repeated), optional `anthropic-workspace-id`. Docs \[/api/versioning, /api/beta-headers], [migration guide](https://platform.claude.com/docs/en/api/migration-2026-10-21)
- `anthropic-workspace-id` is required on every request made with a personal key scoped to the organization. Without it the API answers 400 `invalid_request_error`. A key scoped to one workspace may omit it; if sent it must name that workspace. Docs \[/manage-claude/api-keys]
- Key types: personal key, service account key, workspace key (legacy). An expired key answers 401 `authentication_error`. Other credentials: CLI sign-in, Workload Identity Federation and App Attest issue short-lived bearer tokens. Docs \[/manage-claude/api-keys, /manage-claude/authentication]
- Response headers: `request-id`, `anthropic-organization-id`, `anthropic-workspace-id`, the rate-limit family (see "Errors and rate limits" in `docs/law/anthropic-api-surface-replies.md`). Docs \[/api/overview]
- Request size limits: Messages 128 MB, token counting 128 MB, Batches 256 MB, Files 500 MB. Docs \[/api/errors]

### API versions

| Version | Differences | Source |
| - | - | - |
| `2023-06-01` | SSE named events, incremental text, no `data: [DONE]` | Docs \[/api/versioning] |
| `2026-10-21` | `temperature`, `top_p` and `top_k` answer 400 on every model, even at the default; a `document` block directly in an `assistant` message answers 400; a `text` block with non-empty `citations` in a `user` message answers 400 | Docs \[/api/versioning], [migration guide](https://platform.claude.com/docs/en/api/migration-2026-10-21) |

- `@anthropic-ai/sdk` 1.0.0 is the first TypeScript SDK on `2026-10-21` and sends the key as `Authorization: Bearer`. The API accepts the key in either header. Docs [migration guide](https://platform.claude.com/docs/en/api/migration-2026-10-21)
- Under a version, Anthropic may add optional inputs, output values and enum variants such as new stream event types. Docs \[/api/versioning]

## Models

| Id | Context | Max output | Thinking | Default effort | Source |
| - | - | - | - | - | - |
| `claude-fable-5-2`, `claude-mythos-5-2` | 1M | 128K | Adaptive, always on | `high` | Docs \[/models/overview, /build-with-claude/thinking] |
| `claude-fable-5-1`, `claude-mythos-5-1` | 1M | 128K | Adaptive, always on | `high` | Docs \[/models/overview, /build-with-claude/effort] |
| `claude-fable-5`, `claude-mythos-5` | 1M | 128K | Adaptive, always on | `high` | Docs \[/models/overview, /build-with-claude/effort] |
| `claude-opus-5-5` | 1M | 128K | Adaptive, always on | `medium` | Docs \[/models/overview] |
| `claude-opus-5` | 1M | 128K | Adaptive, on by default; `disabled` at effort `high` or below | `high` | Docs \[/build-with-claude/thinking] |
| `claude-opus-4-8`, `claude-opus-4-7` | 1M | 128K | Off unless `adaptive` is sent | `high` | Docs \[/build-with-claude/thinking] |
| `claude-opus-4-6` | 1M | 128K | Off unless sent; `adaptive`, or `enabled` (deprecated) | `high` | Docs \[/build-with-claude/thinking] |
| `claude-opus-4-5-20251101` (alias `claude-opus-4-5`) | 200K | 64K | Off unless sent; `enabled` only | `high` | Docs \[/build-with-claude/thinking] |
| `claude-sonnet-5-5` | 1M | 128K | Adaptive, on by default; `between_tools` at effort `high` or below; `disabled` answers 400 | `high` | Docs \[/build-with-claude/thinking] |
| `claude-sonnet-5` | 1M | 128K | Adaptive, on by default; `disabled` turns it off | `high` | Docs \[/build-with-claude/thinking] |
| `claude-sonnet-4-6` | 1M | 128K | Off unless sent; `adaptive`, or `enabled` (deprecated) | `high` | Docs \[/build-with-claude/thinking] |
| `claude-haiku-5-5` | 1M | 128K | Adaptive, on by default; `disabled` at effort `high` or below | `medium` | Docs \[/models/haiku-5-5/overview, /build-with-claude/effort] |
| `claude-haiku-4-5-20251001` (alias `claude-haiku-4-5`) | 200K | 64K | Off unless sent; `enabled` only | none | Docs \[/build-with-claude/thinking] |
| `claude-mythos-preview` (deprecated) | 1M | 128K | Adaptive or `enabled` | Not stated | Docs \[/build-with-claude/thinking, /about-claude/pricing] |

- Every current model takes text and image input and returns text. Docs \[/models/overview]
- From the 4.6 generation on, a dateless id is its own pinned snapshot; before it, the alias points at a dated id. Docs \[/models/overview]
- For every model with a 1M window, 1M is the default: no beta header. A 1M-window request can generate up to 128K output tokens. Docs \[/build-with-claude/context-windows]
- On Claude 4.5 and newer, input plus `max_tokens` past the window is accepted and stops with `model_context_window_exceeded`; earlier models answer a validation error unless the `model-context-window-exceeded-2025-08-26` beta is sent. Docs \[/build-with-claude/context-windows]
- On the Batches API, Opus 5.5, Opus 5, Sonnet 5.5, Sonnet 5, Haiku 5.5, Opus 4.8, Opus 4.7, Opus 4.6 and Sonnet 4.6 take up to 300K output with the `output-300k-2026-03-24` beta. Docs \[/models/overview, /build-with-claude/thinking]
- Claude 4.7 and later, Fable, Mythos and Haiku 5.5 use a newer tokenizer that produces about 30% more tokens for the same text. Docs \[/about-claude/pricing, /build-with-claude/token-counting]
- The Mythos models are limited access: an organization must be verified through an Anthropic program. Docs \[/about-claude/pricing]

## Models API

`GET /v1/models` lists the newest models first. Query: `after_id`, `before_id`, `limit` (default 20, range 1 to 1000), `lifecycle` (any of `active`, `deprecated`, `retired`; default `active` and `deprecated`). Envelope: `data`, `first_id`, `last_id`, `has_more`. Docs \[/api/models/list]

| `ModelInfo` field | Meaning | Source |
| - | - | - |
| `id`, `type: "model"`, `display_name` | Identity | Docs \[/api/models/list] |
| `created_at` | Release time, RFC 3339; may be an epoch value | Docs \[/api/models/list] |
| `lifecycle` | `active`, `deprecated` (callable by existing users, closed to new adopters) or `retired` (inference fails) | Docs \[/api/models/list] |
| `deprecated_at`, `retires_at` | RFC 3339 or null; a past `retires_at` on a `deprecated` model means retirement is overdue | Docs \[/api/models/list] |
| `line` | `haiku`, `sonnet`, `opus`, `fable`, `mythos` or null; the docs say to read it, not infer it from `id` | Docs \[/api/models/list, /models/overview] |
| `max_input_tokens`, `max_tokens` | The window and the `max_tokens` ceiling | Docs \[/api/models/list] |
| `capabilities.batch`, `citations`, `image_input`, `pdf_input`, `structured_outputs` | `{ supported: boolean }` each | Docs \[/api/models/list] |
| `capabilities.code_execution` | Whether code in the code execution tool may call the request's other tools (programmatic tool calling) | Docs \[/api/models/list] |
| `capabilities.server_tools` | `supported`, `web_search`, `code_execution`; web fetch is not covered | Docs \[/api/models/list, /models/overview] |
| `capabilities.context_management` | `supported`, `clear_thinking_20251015`, `clear_tool_uses_20250919`, `compact_20260112` | Docs \[/api/models/list] |
| `capabilities.effort` | `supported`, `low`, `medium`, `high`, `max`, `xhigh` | Docs \[/api/models/list] |
| `capabilities.thinking` | `supported`, `types.adaptive`, `types.enabled`, `types.disabled`, `types.between_tools`; `disabled.supported` is false exactly when `disabled` answers 400, and true on a model without thinking | Docs \[/api/models/list, /models/overview] |

- Every capability key is always present for every known capability. Docs \[/api/models/list]
- The live list agrees with the "Models" table on window, output and thinking types: Haiku 5.5, Opus 4.6 and Sonnet 4.6 report `max_input_tokens` 1000000 and `max_tokens` 128000. Opus 4.6 and Sonnet 4.6 report `effort.xhigh` unsupported. The probe key's whole list fits the default page (`has_more: false`), and `limit=1000` answers 200. Mythos ids are absent from the list and answer 404, so Mythos 5.2 forced tool choice cannot be measured with this key (`claude-mythos-5-2` answers 404 `model: claude-mythos-5-2` on a forced `get_weather` call, req_011Chmbi9vMfFKEtNgdEpya4). Probe.
- Opus 4.7 and Opus 4.8 answer a request with no `thinking` field with a text block only, to `Reply with the word ok.` (req_011ChmbhyubjJJzoUUUn9r7G, req_011Chmbi27YyP7wVPjN7uSrR on 4.7; req_011Chmbi4e7Hx8tvZhYVXVPr, req_011Chmbi7Dt2q93gb4CPB4WM on 4.8) and to a multiplication-and-primality prompt (req_011Chmc3oJg4x5qWnM982UPR, req_011Chmc3rBZWGJruDkSGPaiC; req_011Chmc3uAemFKJKBMe3x5xT, req_011Chmc41MieieveT614gk9u), where Haiku 5.5 answers the same prompt with a `thinking` block (req_011Chmc3eaJpyrSHa9XeYdA3, req_011Chmc3j5RktT7iGzfDiPeL). So 4.7 and 4.8 think only when asked. Probe.
- From `2026-10-21`, the non-beta Models methods take no `anthropic-beta`; the beta methods return `BetaModelInfo`. Docs [migration guide](https://platform.claude.com/docs/en/api/migration-2026-10-21)

## Request fields

`POST /v1/messages` body. Docs \[/api/messages/create]

| Field | Values | Notes |
| - | - | - |
| `model` | A model id | Required |
| `max_tokens` | Integer ≥ 0 | Required. `0` pre-warms the cache and returns no content; refused with `stream`, `enabled` thinking, `output_config.format` or a forced `tool_choice`, and inside a batch. With server tools, `usage.output_tokens` can exceed it |
| `messages` | `user` and `assistant` turns; a `system` role row is accepted on supported models | Required. At most 100,000 messages. Consecutive same-role turns combine. A trailing `assistant` row is a prefill |
| `system` | String or `text` blocks | Blocks take `cache_control` |
| `cache_control` | `{ type: "ephemeral", ttl?: "5m" \| "1h" }` | Top level: automatic caching on the last cacheable block |
| `thinking` | `adaptive`, `enabled` (+`budget_tokens` ≥ 1024 and below `max_tokens`), `disabled`, `between_tools` | `display: "summarized" \| "omitted"` on `adaptive` and `enabled` |
| `output_config` | `effort: low \| medium \| high \| xhigh \| max`, `format: { type: "json_schema", schema }` | See "Effort" and "Structured output" |
| `tools`, `tool_choice` | See "Tools and tool_choice" | |
| `stop_sequences` | Array of strings | A match ends with `stop_reason: "stop_sequence"` |
| `stream` | Boolean | SSE |
| `metadata.user_id` | Opaque id, at most 512 chars | Used for abuse detection; no name, email or phone |
| `service_tier` | `auto`, `standard_only` | Priority capacity when available |
| `speed` | `standard`, `fast` | Some models need the `fast-mode-2026-02-01` beta |
| `inference_geo` | String, for example `us` or `global` | Defaults to the workspace's `default_inference_geo`; models before Claude 4.6 answer 400 |
| `container` | Id string, or `{ id?, skills? }` with at most 20 skills | Code execution and skills |
| `diagnostics.previous_message_id` | A prior `msg_` id or null, at most 256 chars | The response then carries `diagnostics.cache_miss_reason` |
| `temperature`, `top_p`, `top_k` | See "Sampler fields per model" | Absent from the current reference; answer 400 on every model under `2026-10-21` |

- Optional request headers on this route: `anthropic-user-profile-id` (bill or attribute to a user profile) and `anthropic-workspace-id`. Docs \[/api/messages/create]
- Consecutive same-role turns answer 200 on Haiku 4.5 in all three spellings: two `user` messages with string content (req_011ChoQzZ1bCUf83w5hpSPUR), two `user` messages with one text block each (req_011ChoQzavgTvtTeDcPbeE8a), and one `user` message with two text blocks (req_011ChoQzckKfYYhsbjUPqBjN). Probe; see "Probe capture" in `docs/law/anthropic-api-surface-replies.md`.

## Sampler fields per model

| Models | `temperature` | `top_p` | `top_k` | `stop_sequences` | Pair rule |
| - | - | - | - | - | - |
| `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-opus-4-5`, `claude-haiku-4-5` | 0 to 1; 1.5 answers 400 `temperature: range: 0..1` | 0 to 1; 1.5 answers 400 `top_p: range: 0..1` | 0, 40 and 100000 answer 200 | 200 | `temperature` with `top_p` answers 400 `cannot both be specified for this model` |
| `claude-opus-4-7`, `claude-opus-4-8`, `claude-opus-5`, `claude-opus-5-5`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-haiku-5-5` | 400 `` `temperature` is deprecated for this model``; the default 1 answers 200 | 400 deprecated | 400 deprecated | 200 | none applies |

The probe sends one field per request on a `max_tokens: 4` request with the user text `Say hi.`. A 200 shows the API took the field. It does not show the field changed the reply.

The docs state the same split: on Claude 4.7 and later, Fable, Mythos and Haiku 5.5 a non-default `temperature`, `top_p` or `top_k` answers 400; the `top_p` default there is 0.99, so `top_p: 1` answers 400, and so does sending `temperature` with `top_p` even at their defaults. On older models before `2026-10-21` the restriction applies only with thinking on. Docs \[/build-with-claude/thinking]

The deprecations page states the same 400 for a non-default `temperature`, `top_p` or `top_k` on Claude Mythos Preview, which the probe key cannot reach. Its row takes the stop list alone, like the Mythos models. Docs \[/about-claude/model-deprecations, read `2026-12-13`]

The pair rule and the samplers refused beside thinking belong to the model, so its curated row states them on every route that serves it. The `@ai-sdk/anthropic` Messages converter also drops `top_p` beside `temperature` on any `claude-` id, so a curated row states the pair on the Messages wire for every Claude id. Source \[`@ai-sdk/anthropic@4.0.119` `prepareRequest`]

## Sampler probe capture

The capture holds every request of the probe: the model, the sampler fields sent, the status, the `request-id` header, the error message and the token usage. The models are the key's own `GET /v1/models` list.

```jsonl
{"dated":"2026-12-05","endpoint":"https://api.anthropic.com/v1/messages","anthropicVersion":"2023-06-01","maxTokens":4}
{"model":"claude-fable-5-2","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iH5N55PMSPRnSAUpH","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iHsVNb4Dq15kYVqiA","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-2","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iLUkcUw6D3LMuzgBH","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5-2","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iLyGTueUq3v6C7u4o","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iMWGEXA6VxnvEGQ27","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iN31uSYM2ryuq2Agq","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-2","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2iQEioMqLiJy8CXAo8","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iQkEa47bMBDVxR5By","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iRFFQLwk1Kq3TrXAd","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-haiku-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iUPWYbuqu4NVKPdvi","error":"temperature: range: 0..1","usage":null}
{"model":"claude-haiku-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iUxVJHTJ94ZAgj8ra","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iVUVPpZz58ckQcLww","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iW2EPCKaJySDJhMDc","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-haiku-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2iYjhUR5Y2DfQXUAad","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iZHwGy4d97CXqCASv","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iZqRkakzJwj6eV3DQ","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-sonnet-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2ieUEKJ9RhSngCXkPC","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iezyx2aHVhduTzprw","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2ifXUwkouYZV7iusPZ","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2ig4UjPEcTp6N6KvYX","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-sonnet-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2imJFKwwaM9J1FgCxb","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2imnX9LZEvvqUEPgBo","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2inHXoBJjssCWxhbmm","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-opus-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2ipNnnY8Hz7Le4Eown","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2ipuJ2LmFfKitRc1oT","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iqQJLhoyKcTEGUdaF","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iqvZ4p6sU61dRsM44","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-opus-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2it8m8JG3g2irq2Vfo","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2itkxsnNVEA3dWf4G9","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iuJTddEcKMbo1eVrm","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-1","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iwaso2Cit2YfgKoUd","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5-1","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2ix7NkSdC51tz59Dfp","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"top_k":40},"status":400,"requestId":"req_011Chj2ixf7gnkLBw4GW1n4h","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iyBNY2SWTNAydfDrS","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-1","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2j1ggj47LuHjNTmuCh","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2j2CwTKDr3bJiY2MMe","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2j2oexTcThzaiSL1UE","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2j86eUg8WVnMxQ5AVa","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2j8fdQqHDrKpnkJCUg","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2j9AtbVTioEtUJ4kJY","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2j9hPXM7QnV9CrmvWt","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jFEGZBjhHssRDwbim","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jFiXtpD6bawtboWfL","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jGEJAizZXcpM7QtPf","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-sonnet-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jLDQbL7T3r4Uidwop","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jLjQnp28Wqew31H8r","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jMERQUW7m65DgAYtv","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jMjSC3DrtW4kB5um9","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-sonnet-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jRVQQrV4BtcMvTHR2","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jS1umeXxFnSzn2kyi","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jSZQR7Sp6dwbCMsRT","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-fable-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jZBWvfW9L7wWLUVWu","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jZfHfaWqwJ2NavAY5","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jaAYgLznG4RAh2f7o","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jag4S36nku39tkGUK","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-fable-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jgYXN3dkzrCKM8AmG","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jh6mNHEh4VZpdXrDJ","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jhdWsHaPkPmKfYaki","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-4-8","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jkQhFcBgBKYruHTHt","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-8","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jm2uDsbESmpKSGP4b","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jn69gkB3zdt4tLNsc","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2joF6ytnscG8YS26Xn","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-4-8","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jrQMnYHXN9vrgWAU7","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jrv7RWWh5a2FzL567","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jsVb6MKg6xWDDvZ8d","error":null,"usage":{"input_tokens":16,"output_tokens":4}}
{"model":"claude-opus-4-7","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2juzAMRDjHkEeZQmMa","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-7","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jvvxd5e1sHDjXXPQo","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jxA8P385iQem9WBYm","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jxo5htiGDEtZLbVay","error":null,"usage":{"input_tokens":16,"output_tokens":4}}
{"model":"claude-opus-4-7","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2k11nGhMrUBpCufGZx","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-4-6","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2k1VJeBpkFK46TYdvE","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":1},"status":200,"requestId":"req_011Chj2k3EEQ8TPJdWXhh6d9","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2k4UtBR64LeA8WBfGc","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-4-6","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2k5191UwfYegRCTzq5","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":40},"status":200,"requestId":"req_011Chj2k6jpSfQDeMQdFBq43","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2k8XURC4Uwx9PFH4M2","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kA6UkA16QGAyLnZL6","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-opus-4-6","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kAa17JaNJjbAaMdCF","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":1},"status":200,"requestId":"req_011Chj2kH1xBC45edjH9aymG","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2kP6KRXrXVneQeYfiw","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-6","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2kPbLN8pFyHADqQfRT","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":40},"status":200,"requestId":"req_011Chj2kWEC7xw4at84pN58N","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2kc6fGHWvTvCVcKSDN","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kipiqdbKQHSjrKAeC","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kjLUiZiSkj5NvXYgC","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":1},"status":200,"requestId":"req_011Chj2knPHWCPRFbwu8CWpV","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2kq2HaGCZAiEcuSVF2","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2kqXoHrKwARdG2QA4c","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":40},"status":200,"requestId":"req_011Chj2ktPwmHGpzhXAuVLzY","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2kwKoNoS3ibH3TKi1x","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kymQ45SB7dfQMu8cU","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kzLsr1KTrdDKeCXYY","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":1},"status":200,"requestId":"req_011Chj2m27Y7SFYhKPoECJ4G","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2m3xQmdShPYFPwrkkd","error":"temperature: range: 0..1","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2m4Tg9S7YoM2JvysXd","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":40},"status":200,"requestId":"req_011Chj2m6A83Zy5s82MwNC6n","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2m83E6jZNEwxgAP9he","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2m9yowN8Fice4KJGVk","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-sonnet-4-6","request":{"temperature":0},"status":200,"requestId":"req_011Chj2nJ9DwdQvxtkWm2cmn","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2nKz6r6w8YShC2fPfT","error":"top_p: range: 0..1","usage":null}
{"model":"claude-sonnet-4-6","request":{"top_p":0},"status":200,"requestId":"req_011Chj2nLc4M8EH75YCaWZH8","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":0},"status":200,"requestId":"req_011Chj2nNWesCGSbQus6U4Vn","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2nPwE7B1mtGqnLiPbZ","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2nRrKNGhzzHSt7jX6u","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":0},"status":200,"requestId":"req_011Chj2nTYXB6Kqu6MrnVTg7","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2na2Sk62mrdvrsjYPG","error":"top_p: range: 0..1","usage":null}
{"model":"claude-opus-4-6","request":{"top_p":0},"status":200,"requestId":"req_011Chj2nag98wvyafrGPeEJW","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":0},"status":200,"requestId":"req_011Chj2ngUtayMehYrD7v6aj","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2nnhwY5fheM9ehyErQ","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2ntq3Z1eaHWVweZ3oK","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0},"status":200,"requestId":"req_011Chj2o1m1QiUpBasoS9LRC","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2o4tGxghyCRfterWLr","error":"top_p: range: 0..1","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"top_p":0},"status":200,"requestId":"req_011Chj2o5Q2ys8XUbhr3959i","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":0},"status":200,"requestId":"req_011Chj2o851zmynTehodfK5V","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2oAhXVjKoTH74wDup6","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2oD1Rqa28m2SWZcfmr","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0},"status":200,"requestId":"req_011Chj2oGJNgsmd1P1QWnvuf","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2oJ9zkj4ing5G1f9jM","error":"top_p: range: 0..1","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":0},"status":200,"requestId":"req_011Chj2oJhyvet2ufkZPguw6","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":0},"status":200,"requestId":"req_011Chj2oLMTMMcbVLocc944E","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2oN6P4JyPuxB8bGXZN","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2oPmqBSBD3q4pF9mkt","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
```

## Thinking

Docs \[/build-with-claude/thinking]

| Model | No `thinking` field | `adaptive` | `enabled` + `budget_tokens` | `between_tools` | `disabled` |
| - | - | - | - | - | - |
| Opus 5.5 | Adaptive | Adaptive | 400 | 400 | 400 |
| Sonnet 5.5 | Adaptive | Adaptive | 400 | Up-front thinking off at effort `high` or below | 400 |
| Haiku 5.5 | Adaptive | Adaptive | 400 | 400 | Off at effort `high` or below |
| Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Fable 5, Mythos 5 | Adaptive | Adaptive | 400 | 400 | 400 |
| Opus 5 | Adaptive | Adaptive | 400 | 400 | Off at effort `high` or below |
| Sonnet 5 | Adaptive | Adaptive | 400 | 400 | Off |
| Opus 4.8, Opus 4.7 | Off | Adaptive | 400 | 400 | Off |
| Mythos Preview | Adaptive | Adaptive | Extended | 400 | 400 |
| Opus 4.6, Sonnet 4.6 | Off | Adaptive | Extended (deprecated) | 400 | Off |
| Opus 4.5, Sonnet 4.5, Haiku 4.5 | Off | 400 | Extended | 400 | Off |

- `display` takes `summarized`, `omitted`, or `updates` under the `thinking-display-updates-2026-08-18` beta. `omitted` is the default on Claude 4.7 and later, Fable, Mythos and Haiku 5.5; `summarized` is the default on Opus 4.6, Sonnet 4.6 and earlier. `omitted` still bills the full thinking and streams one empty `thinking_delta` then a `signature_delta`. `display` is invalid with `disabled` and with `between_tools`. Docs \[/build-with-claude/thinking]
- `between_tools` takes no other field: `display`, `budget_tokens` or `block_binding` beside it answers 400. Docs \[/build-with-claude/thinking]
- Progress updates: Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Opus 5.5, Sonnet 5.5 and Fable 5 can write a `thinking` block with its own `signature` before a tool call. Docs \[/build-with-claude/thinking]
- Thinking tokens count toward `max_tokens`. `budget_tokens` is at least 1024 and below `max_tokens`. Docs \[/api/messages/create]
- Prior-turn thinking blocks stay in context on Opus 4.5 and later Opus, Sonnet 4.6 and later Sonnet, Haiku 5.5, and every Fable and Mythos model; earlier models strip them. Docs \[/build-with-claude/thinking]
- Preserved thinking: Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Opus 5.5, Sonnet 5.5 and Haiku 5.5 run a prefix check on replayed thinking blocks. An edit to `system`, `tools` or an earlier message fails every later block and can answer 400. Blocks of some models work only in the producing account or a linked one. The `thinking-binding-controls-2026-08-01` beta adds `block_binding` controls and an `input_transformations` array on the message. Docs \[/build-with-claude/thinking, /build-with-claude/preserved-thinking/prefix-checks]
- A model reads only some other models' thinking blocks; the API drops unreadable ones without billing them. Docs \[/build-with-claude/thinking]
- `redacted_thinking` blocks carry encrypted `data` and must be replayed unchanged with tools. The `signature` is opaque and identical whatever `display` is. Docs \[/build-with-claude/thinking]
- Claude 4.6 and later and Mythos Preview reject a prefilled final `assistant` turn with 400, thinking or not. Docs \[/build-with-claude/thinking, /api/errors]

## Effort

Set `output_config.effort`. Omitting it, or sending the model's default, behaves the same. Docs \[/build-with-claude/effort]

| Level | Models |
| - | - |
| `max` | Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Fable 5, Mythos 5, Mythos Preview, Opus 5.5, Opus 5, Opus 4.8, Opus 4.7, Opus 4.6, Sonnet 5.5, Sonnet 5, Sonnet 4.6, Haiku 5.5 |
| `xhigh` | Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Fable 5, Mythos 5, Opus 5.5, Opus 5, Opus 4.8, Opus 4.7, Sonnet 5.5, Sonnet 5, Haiku 5.5 |
| `high`, `medium`, `low` | Every model that supports effort, Opus 4.5 included |

- The default is `medium` on Opus 5.5 and Haiku 5.5 and `high` on every other model that supports effort. Haiku 4.5 does not support effort. Docs \[/build-with-claude/effort]
- Effort applies to every output token, text and tool calls included, with or without thinking. Docs \[/build-with-claude/effort]
- Per-message effort: a `role: "system"` message carrying `output_config.effort` changes the level mid-conversation and keeps the prompt cache. With `disabled` (Haiku 5.5) or `between_tools` (Sonnet 5.5), a per-message effort at a different level answers 400. Docs \[/build-with-claude/effort, /build-with-claude/effort-per-message]
- Changing effort can invalidate message cache blocks, and on some models tool and system caches too. Docs \[/build-with-claude/prompt-caching]

## Tools and tool_choice

| Fact | Source |
| - | - |
| Tool `name` matches `^[a-zA-Z0-9_-]{1,128}$`; fields `name`, `description`, `input_schema`, optional `input_examples`, `cache_control`, `strict`, `defer_loading`, `allowed_callers` | Docs \[/agents-and-tools/tool-use/define-tools] |
| `tool_choice`: `auto`, `any`, `tool` (+`name`), `none`; `auto`, `any` and `tool` take `disable_parallel_tool_use` | Docs \[/api/messages/create] |
| Fable 5.2, Mythos 5.2, Opus 5.5, Sonnet 5.5, Fable 5.1 and Mythos 5.1 answer 400 to `any` and `tool` on every request. Probe: Fable 5.2 and Opus 5.5 answer 400 `tool_choice: type "tool" and "any" are not supported for this model.`; Haiku 5.5 answers 200 with the tool call | Docs \[/agents-and-tools/tool-use/define-tools, /build-with-claude/thinking], Probe |
| Forced tool use is incompatible with `enabled` thinking and works with adaptive thinking; where accepted, the response starts with the tool call and has no `thinking` block | Docs \[/build-with-claude/thinking] |
| Tool use adds a system prompt per request; on current models 286 to 675 tokens for `auto`/`none` and 406 to 804 for `any`/`tool` | Docs \[/about-claude/pricing] |
| `strict: true` on a tool validates its input against the schema; at most 20 strict tools per request | Docs \[/agents-and-tools/tool-use/strict-tool-use, /build-with-claude/structured-outputs] |
| A streamed `tool_use` input arrives as `input_json_delta` partial JSON; the API buffers each key and value until complete | Docs \[/build-with-claude/streaming] |
| A `role: "system"` message can carry `tool_addition` and `tool_removal` blocks under the `inline-tools-2026-09-15` beta | Docs \[/build-with-claude/mid-conversation-system-messages] |

## Structured output

- `output_config.format: { type: "json_schema", schema }` constrains the reply. `strict: true` on a tool constrains its input. Both share one grammar subset and one complexity budget. Docs \[/build-with-claude/structured-outputs]
- Limits per request across every strict schema: 20 strict tools, 24 optional parameters, 16 parameters with union types (`anyOf` or a type array). Past internal limits: 400 `Schema is too complex for compilation`; compilation times out at 180 seconds. Docs \[/build-with-claude/structured-outputs]
- Supported: every basic type, `enum` and `const` of scalars, `anyOf`, `allOf`, `$ref`, `$defs`, `definitions`, `default`, `required`, `additionalProperties: false`, string formats `date-time`, `time`, `date`, `duration`, `email`, `hostname`, `uri`, `ipv4`, `ipv6`, `uuid`, array `minItems` 0 or 1, simple `pattern` regexes. Docs \[/build-with-claude/structured-outputs]
- Not supported (400): recursive schemas, `oneOf`, `not`, `anyOf` in the same object as `type` or `properties`, conflicting `allOf`, `allOf` of two or more schemas when one holds `$ref`, `anyOf` or `allOf`, complex enum members, external `$ref`, numeric and string length bounds, other array bounds, `additionalProperties` other than `false`; regex backreferences, lookaround and `\b`. Docs \[/build-with-claude/structured-outputs]
- Probe on Haiku 5.5: `not` answers 400 "Schema keyword 'not' is not supported"; `anyOf` beside `type` and `properties` answers 400 "For 'anyOf', 'additionalProperties, properties, type' is not supported". See "Probe capture" in `docs/law/anthropic-api-surface-replies.md`.
- Output puts required properties first, then optional ones, each in schema order. Enum and `const` casing is not guaranteed. Docs \[/build-with-claude/structured-outputs]
- A compiled grammar is cached for 24 hours from last use. Changing `output_config.format` invalidates the prompt cache. Docs \[/build-with-claude/structured-outputs]
- Incompatible with citations (400) and with prefill. A refusal or `max_tokens` stop can break the schema. Docs \[/build-with-claude/structured-outputs]
- `capabilities.structured_outputs` on the Models API states support per model. Docs \[/api/models/list]

## Prompt caching

Docs \[/build-with-claude/prompt-caching]

- The cached prefix runs `tools`, then `system`, then `messages`, up to and including a block with `cache_control`. `ephemeral` is the only type.
- TTL: `5m` (default) or `1h`. The lifetime runs from the start of the request that reads or writes the entry, and a read refreshes it at no cost. A `1h` entry must come before any `5m` entry.
- At most 4 breakpoints per request. Top-level automatic caching takes one of them; with 4 explicit breakpoints present, or a different TTL on the last block, it answers 400.
- Reads look back at most 20 block positions per breakpoint; a run of consecutive `tool_use` or `tool_result` blocks is one position.
- Minimum cacheable prompt: 512 tokens on Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Opus 5.5, Opus 5, Sonnet 5.5, Fable 5, Mythos 5 and Haiku 5.5; 1,024 on Opus 4.8, Sonnet 5, Sonnet 4.6, Opus 4.1, Opus 4 and Sonnet 4; 2,048 on Mythos Preview and Opus 4.7; 4,096 on Opus 4.6, Opus 4.5 and Haiku 4.5. A shorter prefix is processed uncached with no error.
- Not cacheable directly: thinking blocks (they cache with their turn), citation sub-blocks, empty text blocks.
- Invalidation: a tool definition change invalidates everything; web search, citations and `speed` toggles invalidate system and messages; `tool_choice` and images invalidate messages; thinking and effort settings are model-specific.
- Pricing: a `5m` write costs 1.25x base input, a `1h` write 2x, a read 0.1x, except 0.025x on Fable and Mythos 5.1 and 5.2 and 0.05x on Opus 5.5 and Sonnet 5.5. With mixed TTLs the bill splits into reads up to the last hit, `1h` writes, then `5m` writes.
- Usage: `cache_creation_input_tokens`, `cache_read_input_tokens`, and `cache_creation.ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens`, which sum to the creation total.
- An entry is readable only after the writing response starts.
- `diagnostics.previous_message_id` returns `diagnostics.cache_miss_reason` on a miss. Docs \[/api/messages/create, /build-with-claude/cache-diagnostics]
