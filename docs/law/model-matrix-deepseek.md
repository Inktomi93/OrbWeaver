---
kind: law
status: active
updated: 2026-12-06
---

# DeepSeek model matrix — per-model facts on each route

One row per current DeepSeek model, one table per axis group, with the vendor's value and what we resolve on each route. The vendor-level surface (fields, errors, prices, prefill and reasoning seeds) lives in `docs/law/deepseek-api-surface.md`; this doc does not restate it. Our cells report the rows under `packages/inference/src/capability/sources/`. Those rows are the truth, and no checker compares this doc with them.

## Routes, tags and the Ours column

The `deepseek` provider row in `packages/contracts/src/inference/builtin-providers.ts` states four routes. The curated rows match chat on the plain base and chat on `/beta` with one row, so the two share every cell below except where a row says otherwise.

| Route | Path | Notes |
| - | - | - |
| Chat | `/v1/chat/completions` | `prefix` continue answers `400` here |
| Chat beta | `/beta/v1/chat/completions` | `prefix` continue and strict tools |
| Responses | `/v1/responses` | stateless |
| Anthropic | `/anthropic/v1/messages` | DeepSeek ids or `claude-*` names |

| Tag | Source |
| - | - |
| SDK | none: `@ai-sdk/deepseek` is not installed; the surface doc quotes its published sources where it matters |
| DOCS | `https://api-docs.deepseek.com` pages, path in brackets |
| LIST | live `GET /models` |
| PROBE | live call with the operator key; `deepseek-flash` for family facts, thinking off where the cell allows |

Ours reads `packages/inference/src/capability/sources/curated/deepseek.ts` (D below) and `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` (FLOOR). Line numbers name the tree this matrix was built on. MATCH: we state the vendor's value. MISSING: no row states it, so the floor applies. WRONG: a row states a different value.

## Models in scope

| Id | Status | Served by | Source |
| - | - | - | - |
| `deepseek-flash` | current (DeepSeek-V4.1-Flash) | itself | LIST, DOCS \[/quick_start/pricing] |
| `deepseek-v4-pro` | current (DeepSeek-V4-Pro) | itself | LIST, DOCS |
| `deepseek-v4-flash`, `deepseek-v4-flash-vision-exp` | legacy names, billed at the Flash price | `deepseek-flash` | DOCS |
| `deepseek-chat`, `deepseek-reasoner` | discontinued in the docs; still answer | `deepseek-flash` | DOCS \[/updates], PROBE |

The list names only the two current ids. D:18 matches all six, and D:14 gives the legacy ids the Flash cells.

## Limits

| Model | Vendor | Ours, every route |
| - | - | - |
| every id | window `1,048,576` total, max output `393,216`; default output `8K` off, `64K` thinking, `128K` at `max` (LIST, DOCS \[/api/create-chat-completion]) | MATCH, D:85-92 |

## Modalities

| Model | Vendor | Ours |
| - | - | - |
| `deepseek-flash` and its legacy names | input text, image (LIST); documents only as an uploaded `file_id` on all three protocols, never inline (DOCS \[/guides/document_parsing]); Anthropic route takes a `document` block with a `text` source inline (DOCS \[/guides/anthropic_api]); output text | image MATCH, D:127; documents MATCH: `file` in the same row, and the provider row's `documentUpload` sends each PDF as a parsed upload's `file_id` on all three protocols (`packages/inference/src/roles/document-upload.ts`) |
| `deepseek-v4-pro` | input text; an image is accepted and dropped (LIST, surface doc PROBE); the Anthropic route replaces it with `[Unsupported Image]` (DOCS) | MATCH, D:139-141 |

## Tools

| Route | Vendor | Ours |
| - | - | - |
| Chat, Chat beta | `auto`, `none`, `required`, named; `required` and named hold with thinking off; with thinking on, `required` and named answer `200` and the model replies in text (PROBE). Parallel calls come unasked; `parallel_tool_calls: false` is ignored. No declaration cap: 129 functions answer `200` (PROBE). Strict tools on `/beta` only | MATCH, D:167-173, plus `forcedToolNeedsReasoningOff` and `parallelToolControl: "none"` on the route; no cap stated MATCH |
| Responses | as chat; `required` and named under thinking answer `400` "Thinking mode does not support this tool_choice" (surface doc PROBE); `parallel_tool_calls` ignored (DOCS) | MATCH, D:206-212 and the route features |
| Anthropic | `auto`, `none`, `any`, `tool`; `disable_parallel_tool_use` ignored (DOCS). `any` with thinking on and client tools answers `200` and the model replies in text, where DOCS say `400` (PROBE) | MATCH, D:239-245; `forcedToolNeedsReasoningOff` covers both answers |

## Structured output

| Route | Vendor | Ours |
| - | - | - |
| Chat, Chat beta | `json_object` (DOCS) and `json_schema` strict enforced in both thinking modes (surface doc PROBE) | `["schema", "json-object"]` MATCH, D:175 |
| Responses | `text.format` `json_schema` with the strict grammar in the surface doc (DOCS, PROBE) | MATCH, D:213-216 |
| Anthropic | `output_config` takes `effort` only (DOCS); an `output_config.format` schema answers `200` with plain text, ignored (surface doc PROBE) | MATCH, D:258: the route states the empty set, so a schema turn composes on the chat route, which is first in row order; the only enforcing carrier here is a forced tool with thinking off |

## Thinking

| Model | Vendor | Ours |
| - | - | - |
| every id | efforts `low`, `high`, `max` (default `high`) (LIST); on by default; off by `reasoning_effort: "none"` or `thinking.type: "disabled"`; aliases `minimal`, `medium`, `xhigh` map server-side (DOCS). Returned on chat as `reasoning_content`, on Responses as `reasoning_text` items, on Anthropic as `thinking` blocks | MATCH, D:104-112; `replay: none` MATCH by the surface doc PROBE |

Replay with tools: DOCS say a missing prior `reasoning_content` answers `400`; the surface doc PROBE got `200`. The Anthropic guide says an omitted thinking block may be recovered from the tool-call ids and answers `400` when recovery fails (DOCS \[/guides/anthropic_api]).

## Combinations

All PROBE on `deepseek-flash` unless tagged.

| Combination | Chat | Responses | Anthropic | Ours |
| - | - | - | - | - |
| Forced tool + thinking | `200`, forced choice ignored, text reply | `400` | `200`, `any` ignored, text reply (surface doc PROBE) | MATCH: `forcedToolNeedsReasoningOff` on every route |
| Structured + thinking | `json_schema` enforced at `low` | enforced at `low` | no schema carrier | MATCH |
| Structured + tools, auto | `200`; the model answered schema JSON (thinking off and `low`); `json_object` beside tools also `200` | `200`; at effort `none` the model called a tool and answered text, cut at the cap; at `low` it answered schema JSON | no schema carrier | MATCH |
| Structured + forced tool | `200`; the forced call wins over the schema (thinking off) | `200`; the forced call wins (effort `none`) | not applicable | MATCH: no refusal to state |
| All three | as forced tool + thinking: the forced choice is dropped | `400` | `200`, choice ignored | MATCH |

## Turns and roles

| Fact | Vendor | Ours |
| - | - | - |
| System row mid-history | served on chat, Responses and Anthropic (surface doc PROBE). LIST states `system_prompt_update: leading-only` for `deepseek-v4-pro` on Anthropic; a mid-history system row there was still obeyed (PROBE, one sample); on chat `deepseek-v4-pro` obeyed one 3/3 (PROBE `ds-v4pro-midsystem`: request ids `853f216b-359b-48c4-97cc-3dec2d91490e`, `5d854828-c4de-4b27-b3ee-b9c213eabdc8`, `298c6635-177c-4fb5-8b9d-989a6c0e9b8f`) | `true` on every route, D:31-32, MATCH |
| `developer` role | chat accepts and obeys it (PROBE) | no cell exists: no route sends a developer row |
| First turn from the assistant | chat `200` (PROBE) | MATCH: `roleHandlingFloor: "merge"`, D:35, does not require a user row first |
| Consecutive user rows | chat `200` (PROBE) | `roleHandlingFloor: "merge"`, D:35 |
| Trailing assistant continue | `/beta` with `prefix: true`; plain chat `400`; Anthropic continues natively; Responses offers none (surface doc) | MATCH: chat D:177 with the route's `prefill` feature, Responses D:217 `false`, Anthropic D:246 `true` |
| `latest_reminder` role | chat extension; anywhere but directly before its user row answers `400` (DOCS) | never sent |
| Tool set changes mid-conversation | Anthropic only: `tool_update` `addition-only` on Flash, `leading-only` on V4 Pro (LIST) | no cell exists: each turn sends its whole tool set, and no turn edits the set inside one request; recorded, no axis to state it on |

## Samplers

| Route | Vendor | Ours |
| - | - | - |
| Chat, Chat beta | `temperature` `[0, 2]`, inert under thinking; `top_p` `(0, 1]`, clamped per model and mode; penalties inert under thinking; `stop` at most `16` (PROBE: `17` answers `400` "Stop string array too long: 17") | MATCH, D:178-183: the ranges, and `maxStopSequences` `16`, so the funnel keeps the first 16 and names the rest |
| Responses | as chat; `stop` silently ignored (surface doc PROBE) | MATCH, D:218-222 |
| Anthropic | `temperature` `[0, 2]` with thinking off and on (surface doc PROBE: `2.5` answers `400`); `top_p` `(0, 1]`; `top_k` accepted and ignored; `stop_sequences` at most `16` (PROBE: `17` answers `400`) | MATCH, D:252-258, with one narrowing: `temperature` is stated as `[0, 1]`, because `@ai-sdk/anthropic` clamps it to 1 and `createAnthropic` has no option to raise that. `top_k` is absent, so the funnel drops it by name |

## Caching

| Route | Vendor | Ours |
| - | - | - |
| every route | automatic, account-wide, no request knob; no minimum, unit or TTL stated (DOCS \[/guides/kv_cache]). A repeat of an identical prompt hit nothing at `256` prompt tokens and below, then `124` of `258`, `128` of `276`, `256` of `420` and `384` of `624` (surface doc PROBE) | `providerImplicitPromptCache` MATCH, D:36; `cacheMinTokens` `257` MATCH, D:26-28: the shortest prompt measured to hit is `258` |

## Request fields that answer 400

| Field | Where | Ours |
| - | - | - |
| `stop` or `stop_sequences` past `16` | chat, Anthropic (PROBE) | clipped to 16 with one named warning, D:183 and D:257 |
| `temperature` outside `[0, 2]`, `top_p` of `0` | chat, Responses, Anthropic (PROBE) | clamped, D:178-183 and D:20-21 |
| `prefix: true` on the plain base | chat (surface doc PROBE) | never sent: the route feature is `uncarried` |
| `required` or named `tool_choice` under thinking | Responses (surface doc PROBE) | dropped by `forcedToolNeedsReasoningOff` |
| `stream_options` without `stream` | chat (DOCS) | never sent: `@ai-sdk/openai-compatible` sets `stream_options` only in `doStream`, beside `stream: true` |
| `thinking.type` outside `enabled` and `disabled` | chat, `422` (surface doc PROBE) | never sent |
| An image in an assistant message | Anthropic (DOCS) | not checked here |
