---
kind: law
status: active
updated: 2026-12-06
---

# Anthropic API surface — replies, errors, prices and the Agent SDK

The reply side of the Claude API and the Claude Agent SDK surface: server tools, inputs, reply and usage fields, streaming, errors, rate limits, prices, beta headers and deprecations. The request side, the Sources and authority table and the citation tags live in `docs/law/anthropic-api-surface.md`. This doc states vendor facts, not our rulings.

## Server tools

Anthropic runs these tools; the response carries a `server_tool_use` block (`srvtoolu_` id) and a result block. Docs \[/agents-and-tools/tool-use/server-tools]

| Tool | Types | Price | Source |
| - | - | - | - |
| Web search | `web_search_20250305`, `web_search_20260209`, `web_search_20260318` | 10 USD per 1,000 searches plus tokens; a failed search is not billed | Docs \[/agents-and-tools/tool-use/web-search-tool, /about-claude/pricing] |
| Web fetch | `web_fetch_20250910`, `web_fetch_20260209`, `web_fetch_20260309`, `web_fetch_20260318` | Tokens only; `max_content_tokens` caps a fetch | Docs \[/agents-and-tools/tool-use/web-fetch-tool, /about-claude/pricing] |
| Code execution | `code_execution_20250522`, `code_execution_20250825`, `code_execution_20260120`, `code_execution_20260521` | Free with a `_20260209` or later web tool; else 1,550 free hours a month, then 0.05 USD per container hour, 5 minute minimum | Docs \[/agents-and-tools/tool-use/code-execution-tool, /about-claude/pricing] |
| Tool search | `tool_search_tool_regex_20251119`, `tool_search_tool_bm25_20251119` | Tokens | Docs \[/agents-and-tools/tool-use/tool-search-tool] |
| Advisor | `advisor_20260301`, beta `advisor-tool-2026-03-01` | A sub-inference billed at the advisor model's rates, reported as `advisor_message` rows in `usage.iterations[]` and not in the top-level totals | Docs \[/agents-and-tools/tool-use/advisor-tool] |

- Web tool settings: `max_uses` (a failed search counts; the overflow is a `max_uses_exceeded` result error), `allowed_domains` or `blocked_domains` (not both), `user_location`. Docs \[/agents-and-tools/tool-use/web-search-tool, /agents-and-tools/tool-use/server-tools]
- The `_20260209` and later web tools run dynamic filtering through code execution and default `allowed_callers` to the code execution caller; `["direct"]` turns it off. Docs \[/agents-and-tools/tool-use/server-tools]
- A long server loop can stop with `pause_turn`. Send the paused response back unchanged with the same `tools` (and the `container` id) to continue. Docs \[/agents-and-tools/tool-use/server-tools]
- Anthropic-schema client tools: `bash_20250124`, `text_editor_20250728`, `memory_20250818`, `computer_20251124`, `computer_toolset_20260801`, `browser_toolset_20260801`. Docs \[/agents-and-tools/tool-use/tool-reference]
- `usage.server_tool_use` counts `web_search_requests` and `web_fetch_requests`. Docs \[/api/messages/create]
- A replayed `server_tool_use` and `web_search_tool_result` pair in an `assistant` message answers 200 when the request declares no web search tool. Probe, on Haiku 5.5 with an error-shaped result; see "Probe capture".

## Multimodal input, documents and citations

| Input | Limits | Source |
| - | - | - |
| Image (`image` block: base64, URL or file source) | JPEG, PNG, GIF, WebP; 8000x8000 px; 10 MB base64 each; 100 per request on 200K-window models, 600 otherwise; more than 20 images tightens the per-image size | Docs \[/build-with-claude/vision] |
| Image resolution | Claude 4.7 and later: 2,576 px long edge, 4,784 visual tokens; other models 1,568 px and 1,568; one visual token per 28x28 px patch | Docs \[/build-with-claude/vision] |
| PDF (`document` block: base64, URL or file source) | 600 pages per request, 100 when the request's window is under 1M; no password or encryption | Docs \[/build-with-claude/pdf-support] |
| Plain text and custom content documents | `document` with text or content source | Docs \[/build-with-claude/citations] |
| Search results | `search_result` blocks in user content and tool results | Docs \[/build-with-claude/search-results] |
| Files | Upload once, reference by `file_id` | Docs \[/build-with-claude/files] |

- An `image` block inside an `assistant` turn answers 400. Probe: recorded in the file header of `packages/inference/src/backends/anthropic-messages/chat.ts`.
- Citations: set `citations: { enabled: true }` on a document or search result. Response citations are `char_location`, `page_location`, `content_block_location`, `search_result_location` and `web_search_result_location`, streamed as `citations_delta`. Docs \[/build-with-claude/citations, /api/messages/create]
- Under `2026-10-21`, a `document` block directly in an `assistant` message and a user `text` block with non-empty `citations` answer 400. Docs [migration guide](https://platform.claude.com/docs/en/api/migration-2026-10-21)
- Anthropic offers no embedding model and no rerank route; the docs point at Voyage AI. Docs \[/build-with-claude/embeddings]

## Response, stop reasons and usage

Docs \[/api/messages/create]

- `Message`: `id`, `type: "message"`, `role: "assistant"`, `model`, `content`, `stop_reason`, `stop_sequence`, `stop_details`, `usage`, `container`, `diagnostics`.
- Content block types: `text`, `thinking`, `redacted_thinking`, `tool_use`, `server_tool_use`, `web_search_tool_result`, `web_fetch_tool_result`, `code_execution_tool_result`, `bash_code_execution_tool_result`, `text_editor_code_execution_tool_result`, `tool_search_tool_result`, `container_upload`.
- Input content block types: those plus `image`, `document`, `search_result` and `tool_result`. A message role is `user`, `assistant` or `system`.

| `stop_reason` | Meaning | Source |
| - | - | - |
| `end_turn` | Natural end | Docs \[/build-with-claude/handling-stop-reasons] |
| `max_tokens` | `max_tokens` reached | Same |
| `stop_sequence` | A `stop_sequences` entry matched | Same |
| `tool_use` | Client tool calls wait | Same |
| `pause_turn` | A server tool loop paused; resend to continue | Same |
| `refusal` | A classifier refused; HTTP 200; tokens before it bill | Same |
| `model_context_window_exceeded` | The window filled | Same |

- `stop_details` on a refusal: `type: "refusal"`, `category` (`cyber`, `bio`, `frontier_llm`, `reasoning_extraction`, `general_harms` or null), `explanation`. Docs \[/api/messages/create]
- A refused request can usually be retried on another model (Fable 5.2, Fable 5.1, Fable 5, Opus 5.5, Opus 5, Sonnet 5.5, Haiku 5.5), except a `reasoning_extraction` refusal. Server-side fallback is beta: `fallbacks: "default"` or a list of at most three models under `server-side-fallback-2026-07-01`. Docs \[/build-with-claude/handling-stop-reasons, /build-with-claude/refusals-and-fallback]

| `usage` field | Meaning |
| - | - |
| `input_tokens` | Uncached input; total input is this plus both cache fields |
| `output_tokens` | Billed output, thinking included; non-zero even for an empty reply |
| `output_tokens_details.thinking_tokens` | Raw reasoning tokens, at most `output_tokens`, even when the returned thinking is a summary |
| `cache_creation_input_tokens`, `cache_read_input_tokens` | Cache write and read |
| `cache_creation.ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens` | Writes by TTL |
| `server_tool_use.web_search_requests`, `web_fetch_requests` | Server tool calls |
| `service_tier` | `standard`, `priority` or `batch` |
| `speed` | `standard` or `fast` |
| `inference_geo` | The region that ran inference |

Docs \[/api/messages/create]

- A plain response carries every field above except `server_tool_use`, which appears only when a server tool ran. The two TTL fields sum to `cache_creation_input_tokens`: a 1h and a 5m breakpoint in one request report their writes apart. Probe.
- With server-side fallback or context editing, the beta reference adds `usage.iterations[]`, one billed row per sampling iteration. Docs \[/api/beta/messages/create, /build-with-claude/refusals-and-fallback]

## Streaming

Docs \[/build-with-claude/streaming]

- Event order: `message_start` (a `Message` with empty `content`), per block `content_block_start`, `content_block_delta`, `content_block_stop`, then one or more `message_delta`, then `message_stop`. `ping` and `error` events may appear anywhere.
- Delta types: `text_delta`, `input_json_delta`, `citations_delta`, `thinking_delta`, `signature_delta`. `redacted_thinking`, server tool results and the beta `fallback` block arrive whole, with no deltas.
- `message_delta.usage` is cumulative.
- An error after the 200 arrives as an `error` event, for example `overloaded_error`. New event types may be added; a client must skip unknown ones.
- Recovery: on Claude 4.5 and earlier, resend the partial reply as an assistant prefill; on Claude 4.6 and later, resend it inside a user message that asks the model to continue. Tool use and thinking blocks cannot be partially recovered.

## Errors and rate limits

Errors are JSON with `error.type`, `error.message`, optional `error.details.error_code`, and a top-level `request_id`. Docs \[/api/errors]

| HTTP | `error.type` | Notes |
| - | - | - |
| 400 | `invalid_request_error` | Also when usage reaches a spend limit the organization or workspace set |
| 401 | `authentication_error` | Bad, revoked or expired credential; a 401 starting `CORS requests are not allowed` is an org setting, not the key |
| 402 | `billing_error` | Billing or payment |
| 403 | `permission_error` | The key may not use the resource, for example a workspace role without Messages |
| 404 | `not_found_error` | Resource or workspace not found |
| 409 | `conflict_error` | Concurrent change |
| 413 | `request_too_large` | Past the request size limit |
| 429 | `rate_limit_error` | A rate limit, the tier's monthly spend cap, a ramp limit, or a Claude Code workspace spend limit |
| 500 | `api_error` | Internal; do not retry when `x-should-retry: false` |
| 504 | `timeout_error` | Also on other statuses |
| 529 | `overloaded_error` | Temporary overload |

Docs \[/api/errors]

- Messages `error.details.error_code` values include `enforced_spend_limit_reached` (429, tier spend cap: no `retry-after`, fails until access resumes), `contract_spend_limit_reached` (429), `ramp_limit_exceeded` (429, honors `retry-after`), `organization_on_hold` (400), `image_dimensions_too_large` (400), `thread_*` and `compaction_*` (400) and `compaction_unavailable` (529). An unknown or absent code is handled by `type` or status. Docs \[/api/messages/create, /api/errors, /api/rate-limits]
- `ANTHROPIC_SPEND_CODES` in `packages/inference/src/backends/http/error-classify.ts` holds the spend-cap codes the classifier reads. `tests/inference/backends/http/spend-codes-sourced.repo.int.test.ts` refuses a member this doc does not name.
- Retries: the SDK follows `x-should-retry` when present; otherwise it retries connection errors, timeouts, 408, 409, 429 and 500+, waiting `retry-after` or backing off 0.5 to 8 seconds, two retries by default. Docs \[/api/errors]
- Every 400 and 404 in the probe capture carried `x-should-retry: false`; no 200 carried the header. Probe.
- Named validation errors: prefill not supported, thinking blocks cannot be modified, extended thinking not supported, adaptive thinking not supported, thinking cannot be disabled, forced tool use not supported, block bound to a different conversation. Docs \[/api/errors]
- Rate limits are RPM, ITPM and OTPM per model class; cache hits are not deducted against the rate limit. Token counting and Batches have their own limits. Docs \[/api/rate-limits, /build-with-claude/prompt-caching]
- Rate-limit response headers: `retry-after`; `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-{limit,remaining,reset}` (reset in RFC 3339, remaining tokens rounded to the thousand); `anthropic-priority-{input,output}-tokens-{limit,remaining,reset}` on Priority Tier. The `tokens-*` set shows the most restrictive limit in effect. Docs \[/api/rate-limits]
- Monthly spend caps by tier: Start 500 USD, Build 1,000 USD, Scale 200,000 USD, Custom none. Docs \[/api/rate-limits]

## Pricing

USD per 1M tokens. Docs \[/about-claude/pricing]

| Model | Input | 5m write | 1h write | Cache read | Output |
| - | - | - | - | - | - |
| Fable 5.2, Mythos 5.2 | 8 | 10 | 16 | 0.20 | 40 |
| Fable 5.1, Mythos 5.1 | 10 | 12.50 | 20 | 0.25 | 50 |
| Fable 5, Mythos 5 | 10 | 12.50 | 20 | 1 | 50 |
| Opus 5.5 | 4 | 5 | 8 | 0.20 | 20 |
| Opus 5, 4.8, 4.7, 4.6, 4.5 | 5 | 6.25 | 10 | 0.50 | 25 |
| Sonnet 5.5 | 2 | 2.50 | 4 | 0.10 | 10 |
| Sonnet 5 | 2 | 2.50 | 4 | 0.20 | 10 |
| Sonnet 4.6 | 3 | 3.75 | 6 | 0.30 | 15 |
| Haiku 5.5, prompt up to 100,000 tokens | 0.10 | 0.125 | 0.20 | 0.01 | 0.50 |
| Haiku 5.5, prompt over 100,000 tokens | 0.50 | 0.625 | 1 | 0.05 | 2.50 |
| Haiku 4.5 | 1 | 1.25 | 2 | 0.10 | 5 |

- Haiku 5.5 prices by the whole prompt, cache reads and writes included; a request over the threshold pays the higher rates on every token. Every other Claude 4.6 and later model bills the full 1M window at the base rate. Docs \[/about-claude/pricing]
- `inference_geo: "us"` multiplies every token category by 1.1 on Claude 4.6 and later; `global` is the base rate. Docs \[/about-claude/pricing]
- Fast mode (`speed: "fast"`) input / output per 1M: Fable 5.2 and Mythos 5.2 16 / 80, Opus 5.5 8 / 40, Opus 5 10 / 50 (research preview). Cache and residency multipliers apply on top. Not available on Batches or with a Priority Tier commitment. Docs \[/about-claude/pricing, /build-with-claude/fast-mode]
- Probe outranks Docs: the docs say a model without fast mode runs at standard speed under the beta header. Haiku 5.5 with `speed: "fast"` and the beta header answers 400 "does not support the `speed` parameter". Opus 5.5 takes `speed: "fast"` with or without the beta header and reports `usage.speed: "fast"`. Probe.
- The response states no price. A fast or `us` turn shows only in `usage.speed` and `usage.inference_geo`; the token counts match a standard turn. Probe.
- `inference_geo: "us"` on Haiku 4.5 answers 400 "does not support inference_geo". Probe.
- Batches cost half of input and output. Docs \[/about-claude/pricing]
- Priority Tier is closed to new purchases; existing commitments run to their contract end. Docs \[/api/service-tiers]

## Token counting, batches and files

- `POST /v1/messages/count_tokens` takes the Messages body and returns an estimate. Server tools other than the advisor, the MCP connector, and `url` or `file` image and document sources answer `invalid_request_error`. It is free, runs no cache logic, and has its own RPM: Start 5,000, Build 10,000, Scale 20,000. Docs \[/build-with-claude/token-counting]
- A batch holds at most 100,000 requests or 256 MB. Results are ready when all finish or after 24 hours; unfinished requests expire unbilled; results stay downloadable for 29 days. Each request needs `max_tokens` ≥ 1. Docs \[/build-with-claude/batch-processing]
- The Files API is out of beta; a request that still sends `files-api-2025-04-14` keeps the beta shapes. Docs \[/build-with-claude/files]

## Beta headers

Send `anthropic-beta` with comma-separated names; an unknown or unavailable name answers 400. Docs \[/api/beta-headers]

| Header | Enables | Source |
| - | - | - |
| `fast-mode-2026-02-01` | `speed: "fast"` on models that need it | Docs \[/build-with-claude/fast-mode] |
| `thinking-display-updates-2026-08-18` | `display: "updates"` | Docs \[/build-with-claude/thinking] |
| `thinking-binding-controls-2026-08-01` | `block_binding`, `input_transformations` | Docs \[/build-with-claude/preserved-thinking/prefix-checks] |
| `mid-conversation-system-clear-at-2026-08-21` | `clear_at` on a `system` row | Docs \[/build-with-claude/mid-conversation-system-messages] |
| `inline-tools-2026-09-15` | `tool_addition` / `tool_removal` and tools defined in messages | Same |
| `mcp-client-2026-09-15` | The MCP connector | Docs \[/agents-and-tools/mcp-connector] |
| `server-side-fallback-2026-07-01` | `fallbacks` default routing and list form | Docs \[/build-with-claude/refusals-and-fallback] |
| `task-budgets-2026-03-13` | Task budgets | Docs \[/build-with-claude/task-budgets] |
| `compact-2026-09-04` | Server-side compaction | Docs \[/build-with-claude/compaction] |
| `output-300k-2026-03-24` | 300K output on Batches | Docs \[/models/overview] |
| `model-context-window-exceeded-2025-08-26` | That stop reason on models before 4.5 | Docs \[/build-with-claude/context-windows] |
| `advisor-tool-2026-03-01` | The advisor tool | Docs \[/agents-and-tools/tool-use/advisor-tool] |

- Mid-conversation `system` messages are stable on Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Fable 5, Mythos 5, Opus 5.5, Opus 5, Sonnet 5.5, Haiku 5.5 and Opus 4.8. Probe: Sonnet 5 also answers 200 (see `packages/inference/src/capability/sources/curated/anthropic.ts`). Docs \[/build-with-claude/mid-conversation-system-messages]
- Haiku 5.5 and Fable 5.2 answer 200 to a tail `system` row and to a mid-array row after a `user` row. Sonnet 4.6 answers 400 "role 'system' is not supported on this model". Probe.
- Haiku 5.5 obeys a tail `system` row 'reply with only the word PELICAN' 11 times in 25 on the direct wire (3/5 req_011ChmFvdNreLUSy1EHQTy9N, req_011ChmFvi4tRDHXpua2573Pj; 8/20 req_011ChmbmxSeeV9aEEyan1ScJ, req_011Chmbn6mDCZHDiLHKkwYZe, req_011ChmbnF42pfg3jMDgBAqeg, at effort low and `max_tokens` 1024) and answers the preceding question the rest of the time; Fable 5.2 obeys it 3/3. Probe.
- `clear_at: "next_user_message"` on a `[user, system, assistant, user]` row under the beta `mid-conversation-system-clear-at-2026-08-21` is gone at the next user message on Haiku 5.5 (reply NONE, req_011ChmbpUB8NArTKztr9q24g) and Fable 5.2 (req_011Chmbpa8ZFKVYr7FMY3k22); the same row without it stays visible (PELICAN, req_011ChmbpX5FW6vfbkHkWotfx, req_011ChmbpdFpvWNnDqWwDTmKp). Probe.
- OpenRouter (stream, `debug.echo_upstream_body`) forwards a `[user, system, assistant, user]` row to Haiku 5.5 and Fable 5.2 as upstream roles `user,system,assistant,user` and both obey it 3/3 (gen-1796611713-lPUzbJkF1ifShDLRbnFd, gen-1796611714-k6FzeIf5KdT87Gh06msx); a tail row obeys 5/5 on Fable 5.2 and 3/5 on Haiku 5.5 (gen-1796611675-p7SZb1g4su0RZxXmjjcZ, gen-1796611663-sFEL9EWM5fAJ6A2oMmPw). Probe.
- A `system` row directly after an `assistant` row answers 400: it must follow a `user` row or an `assistant` row that ends in a server tool result. A directive-only row (`content: []` with `output_config`) may sit anywhere. Probe, on Haiku 5.5 and Fable 5.2.

## Probe capture

The capture holds every request of the probe leg that both docs cite: the model, the fields that differ from a plain request, the status, the `request-id` header, the error message and the usage. Usage keeps the fields the rows above cite.

```jsonl
{"dated":"2026-12-06","endpoint":"https://api.anthropic.com/v1/messages","anthropicVersion":"2023-06-01","maxTokens":"8 to 32"}
{"model":"claude-fable-5-2","request":{"tool_choice":{"type":"tool"}},"status":400,"requestId":"req_011ChkwzXMDyrVVrJ3oUL89c","error":"tool_choice: type \"tool\" and \"any\" are not supported for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"tool_choice":{"type":"tool"}},"status":400,"requestId":"req_011ChkwzYh5xZgTeEGVX61QS","error":"tool_choice: type \"tool\" and \"any\" are not supported for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"tool_choice":{"type":"tool"}},"status":200,"requestId":"req_011ChkwzZGKcwnYDV8NX2AXm","error":null,"usage":{"input_tokens":496,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":32,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-mythos-5-2","request":{"tool_choice":{"type":"tool"}},"status":404,"requestId":"req_011ChkwzY77tYPCGPdVyx31A","error":"model: claude-mythos-5-2","usage":null}
{"model":"claude-opus-5-5","request":{"speed":"fast","anthropic-beta":"fast-mode-2026-02-01"},"status":200,"requestId":"req_011Chkwzdse2UmBEucvgMQxD","error":null,"usage":{"input_tokens":13,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":6,"service_tier":"standard","inference_geo":"global","speed":"fast"}}
{"model":"claude-opus-5-5","request":{"speed":"fast"},"status":200,"requestId":"req_011ChkwzfUNwLQTDLx5MZXCy","error":null,"usage":{"input_tokens":13,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":6,"service_tier":"standard","inference_geo":"global","speed":"fast"}}
{"model":"claude-haiku-5-5","request":{"speed":"fast","anthropic-beta":"fast-mode-2026-02-01"},"status":400,"requestId":"req_011Chkwzh1eVHbzLQc7p9FTF","error":"'claude-haiku-5-5' does not support the `speed` parameter. This feature is only available on supported models.","usage":null}
{"model":"claude-haiku-5-5","request":{"inference_geo":"us"},"status":200,"requestId":"req_011ChkwzhZ9FpKSz66AVNqwU","error":null,"usage":{"input_tokens":13,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":6,"service_tier":"standard","inference_geo":"us","speed":"standard"}}
{"model":"claude-haiku-4-5","request":{"inference_geo":"us"},"status":400,"requestId":"req_011Chkwzo3YFNSZpaJthYSHA","error":"'claude-haiku-4-5-20251001' does not support inference_geo.","usage":null}
{"model":"claude-haiku-5-5","request":{"assistant":["server_tool_use","web_search_tool_result"],"tools":null},"status":200,"requestId":"req_011ChkwzoZYdjZZ1V1wGZ8Xb","error":null,"usage":{"input_tokens":120,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":6,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-haiku-5-5","request":{"assistant":["server_tool_use","web_search_tool_result"],"tools":["web_search_20250305"]},"status":200,"requestId":"req_011Chkwzrg4yWbCvLqNs1SZH","error":null,"usage":{"input_tokens":2936,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":16,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-haiku-5-5","request":{"system":[{"cache_control":{"ttl":"1h"}},{"cache_control":{"ttl":"5m"}}]},"status":200,"requestId":"req_011ChkwzutJd5hzxtoyBec85","error":null,"usage":{"input_tokens":11,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":3999,"ephemeral_1h_input_tokens":4162},"output_tokens":4,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-haiku-5-5","request":{"system":"same as cache-write"},"status":200,"requestId":"req_011Chkwzyrg3KmU99Kc6kNo5","error":null,"usage":{"input_tokens":11,"cache_read_input_tokens":8161,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":4,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-haiku-5-5","request":{"messages":["user","assistant","user","system"]},"status":200,"requestId":"req_011Chkx2wMf5vkiraeRbt4VE","error":null,"usage":{"input_tokens":34,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":32,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-haiku-5-5","request":{"messages":["user","system","assistant","user"]},"status":200,"requestId":"req_011Chkx2zYQDwT7HiKWQj5Xv","error":null,"usage":{"input_tokens":33,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":32,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-fable-5-2","request":{"messages":["user","assistant","user","system"]},"status":200,"requestId":"req_011Chkx34LMYEknFy9PW5Vux","error":null,"usage":{"input_tokens":34,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":32,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-fable-5-2","request":{"messages":["user","system","assistant","user"]},"status":200,"requestId":"req_011Chkx37jVnSnKE4HAkUCA9","error":null,"usage":{"input_tokens":33,"cache_read_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},"output_tokens":32,"service_tier":"standard","inference_geo":"global","speed":"standard"}}
{"model":"claude-sonnet-4-6","request":{"messages":["user","assistant","user","system"]},"status":400,"requestId":"req_011Chkx3AtFXNKVnhqNBkCWa","error":"role 'system' is not supported on this model","usage":null}
{"model":"claude-haiku-5-5","request":{"messages":["user","assistant","system","user"]},"status":400,"requestId":"req_011Chkx13Sia1CjyUcXhKAME","error":"messages.2: role 'system' must follow a 'user' message or an 'assistant' message ending in a server tool result; the directive-only form (content: [] with output_config) is accepted at any position","usage":null}
{"model":"claude-fable-5-2","request":{"messages":["user","assistant","system","user"]},"status":400,"requestId":"req_011Chkx13wV9NXaE6Xv7b5zG","error":"messages.2: role 'system' must follow a 'user' message or an 'assistant' message ending in a server tool result; the directive-only form (content: [] with output_config) is accepted at any position","usage":null}
{"model":"claude-haiku-5-5","request":{"output_config.format.schema":"control"},"status":200,"requestId":"req_011ChkxQ6jJgVHYv16hkFova","error":null,"usage":{"input_tokens":196,"output_tokens":10}}
{"model":"claude-haiku-5-5","request":{"output_config.format.schema":"not"},"status":400,"requestId":"req_011ChkxQChUquJdrRntyG6Ua","error":"output_config.format.schema: Schema keyword 'not' is not supported","usage":null}
{"model":"claude-haiku-5-5","request":{"output_config.format.schema":"anyOfBesideType"},"status":400,"requestId":"req_011ChkxQDCjrx7YGuitkw7HD","error":"output_config.format.schema: For 'anyOf', 'additionalProperties, properties, type' is not supported","usage":null}
{"dated":"2026-12-07","endpoint":"https://api.anthropic.com/v1/messages","anthropicVersion":"2023-06-01","maxTokens":16}
{"model":"claude-haiku-4-5","request":{"messages":["user","user"],"content":"string"},"status":200,"requestId":"req_011ChoQzZ1bCUf83w5hpSPUR","error":null,"usage":{"input_tokens":25}}
{"model":"claude-haiku-4-5","request":{"messages":["user","user"],"content":"one text block each"},"status":200,"requestId":"req_011ChoQzavgTvtTeDcPbeE8a","error":null,"usage":{"input_tokens":25}}
{"model":"claude-haiku-4-5","request":{"messages":["user"],"content":"two text blocks"},"status":200,"requestId":"req_011ChoQzckKfYYhsbjUPqBjN","error":null,"usage":{"output_tokens":16}}
```

## Deprecations

`lifecycle`, `deprecated_at` and `retires_at` on the Models API carry the live schedule. The docs table, as published: Docs \[/about-claude/model-deprecations]

```text
model                        state       deprecated   retirement
claude-fable-5-2             active      -            not sooner than 2027-11-09
claude-mythos-5-2            active      -            not sooner than 2027-11-09
claude-fable-5-1             active      -            not sooner than 2027-09-01
claude-mythos-5-1            active      -            not sooner than 2027-09-01
claude-fable-5               active      -            not sooner than 2027-06-09
claude-mythos-5              active      -            not sooner than 2027-06-09
claude-mythos-preview        deprecated  2026-06-09   to be announced
claude-opus-5-5              active      -            not sooner than 2027-09-22
claude-opus-5                active      -            not sooner than 2027-07-24
claude-opus-4-8              active      -            not sooner than 2027-05-28
claude-opus-4-7              active      -            not sooner than 2027-04-16
claude-opus-4-6              active      -            not sooner than 2027-02-05
claude-opus-4-5-20251101     deprecated  2026-11-23   2027-01-22 (replacement claude-opus-5-5)
claude-opus-4-1-20250805     retired     2026-06-05   2026-08-05
claude-opus-4-20250514       retired     2026-04-14   2026-06-15
claude-sonnet-5-5            active      -            not sooner than 2027-09-28
claude-sonnet-5              active      -            not sooner than 2027-06-30
claude-sonnet-4-6            active      -            not sooner than 2027-02-17
claude-sonnet-4-5-20250929   retired     2026-09-30   2026-11-30
claude-sonnet-4-20250514     retired     2026-04-14   2026-06-15
claude-haiku-5-5             active      -            not sooner than 2027-10-07
claude-haiku-4-5-20251001    active      -            not sooner than 2026-10-15
```

## Package cross-check (`@ai-sdk/anthropic`)

The direct wire runs through `createAnthropic` (`packages/inference/src/backends/anthropic-messages/model.ts`). Package.

- The SDK sends `anthropic-version: 2023-06-01` and the key in `x-api-key`.
- It keeps its own per-model table (`getAnthropicModelCapabilities`): max output, thinking modes, whether thinking can be disabled, effort levels, sampler rejection and forced tool use. It knows `claude-haiku-5-5` (128K output, adaptive, `disabled` up to `high`) and `claude-fable-5-2` (no forced tool use).
- On a model it marks as rejecting forced tool use, `required` becomes `auto` and a named `tool` becomes `auto` over that one tool, each with an `unsupported` warning; no 400 is sent.
- It strips `temperature`, `top_p` and `top_k` on a model it marks as rejecting samplers, with a warning.
- Stop reasons map to finish reasons: `end_turn`, `stop_sequence` and `pause_turn` → `stop`; `refusal` → `content-filter`; `tool_use` → `tool-calls`; `max_tokens` and `model_context_window_exceeded` → `length`; anything else → `other`.
- Usage: `inputTokens.total` is input plus both cache fields; `outputTokens.reasoning` reads `output_tokens_details.thinking_tokens`; with `usage.iterations` and no fallback row it sums the `message` and `compaction` iterations. `server_tool_use`, `cache_creation`, `speed`, `service_tier` and `inference_geo` ride only `usage.raw`.
- The stream chunk schema is a closed union; an unknown event, block or delta type fails the parse. `packages/inference/src/backends/anthropic-messages/events.ts` screens them first.
- Beta headers it adds by feature include `fast-mode-2026-02-01`, `task-budgets-2026-03-13`, `mid-conversation-system-2026-04-07`, `mid-conversation-system-clear-at-2026-08-21`, `thinking-binding-controls-2026-08-01`, `thinking-display-updates-2026-08-18`, `server-side-fallback-2026-07-01`, `structured-outputs-2025-11-13` and `inline-tools-2026-09-15`.

## Claude Agent SDK surface

The `claude-sub` and `claude-api` rows run `@anthropic-ai/claude-agent-sdk`, which spawns the bundled Claude Code runtime (its `claudeCodeVersion` is in the package's `package.json`). It builds its own Messages requests, so no HTTP body is visible. Package, SDK docs \[/overview, /typescript].

### Options the backend sets

| Option | Meaning | Source |
| - | - | - |
| `model` | Model id or alias | SDK docs \[/typescript] |
| `systemPrompt` | String, string array, or a preset object | Package |
| `thinking` | `{ type: "adaptive" }`, `{ type: "enabled", budgetTokens?, display? }`, `{ type: "disabled" }` | Package |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | Package |
| `maxTurns`, `maxBudgetUsd`, `taskBudget` | Loop and spend caps; `maxBudgetUsd` counts only this call's spend | Package, SDK docs \[/cost-tracking] |
| `outputFormat` | Structured output schema | SDK docs \[/structured-outputs] |
| `tools`, `allowedTools`, `disallowedTools`, `mcpServers`, `strictMcpConfig`, `canUseTool`, `hooks` | Tool surface and permission seam | SDK docs \[/typescript, /permissions, /hooks, /mcp] |
| `settingSources`, `env`, `executable`, `pathToClaudeCodeExecutable` | Runtime isolation and spawn | Package |
| `resume`, `forkSession`, `sessionStore`, `persistSession` | Session continuation | SDK docs \[/sessions, /session-storage] |
| `includePartialMessages` | Stream `stream_event` partial frames | SDK docs \[/streaming-output] |
| `betas` | `SdkBeta`; the only member is `context-1m-2025-08-07` | Package |
| `fallbackModel` | Model on refusal fallback | Package |

### Messages and usage

- `SDKMessage` is a union of assistant, user, result, system, partial-assistant (`stream_event`), compact boundary, status, API retry, model refusal fallback and no-fallback, hook, task, tool progress, rate-limit and other frames. Package.
- `SDKResultMessage` subtypes: `success`, `error_during_execution`, `error_max_turns`, `error_max_budget_usd`, `error_max_structured_output_retries`. Fields include `duration_ms`, `duration_api_ms`, `ttft_ms`, `is_error`, `api_error_status`, `num_turns`, `stop_reason`, `terminal_reason`, `total_cost_usd`, `usage`, `modelUsage`, `permission_denials`, `errors`. Package.
- `usage` counts only the main loop and only the current turn. `modelUsage` and `total_cost_usd` include subagents and internal calls and are cumulative; a resumed or forked session continues from the totals its transcript saved; `/clear` resets them. Read the latest result, never a sum. SDK docs \[/cost-tracking], Package.
- `ModelUsage`: `inputTokens`, `outputTokens`, `thinkingTokens` (inside `outputTokens`), `cacheReadInputTokens`, `cacheCreationInputTokens`, `webSearchRequests`, `costUSD`, `contextWindow`, `maxOutputTokens`, `canonicalModel`, `provider`, `costBasis` (`list`, `managed` or `unknown`). Package.
- `total_cost_usd` and `costUSD` are client-side estimates from a price table bundled at build time, not billing. The SDK multiplies by 1.1 when a response reports `inference_geo: "us"`. Per-step assistant `output_tokens` is a placeholder; read output from the result. Assistant frames of one step share an id; count each id once. SDK docs \[/cost-tracking]
- `terminal_reason` values: `blocking_limit`, `rapid_refill_breaker`, `prompt_too_long`, `image_error`, `model_error`, `api_error`, `malformed_tool_use_exhausted`, `aborted_streaming`, `aborted_tools`, `stop_hook_prevented`, `hook_stopped`, `tool_deferred`, `max_turns`, `background_requested`, `completed`, `budget_exhausted`, `structured_output_retry_exhausted`, `tool_deferred_unavailable`, `turn_setup_failed`. Package.
- Assistant API error codes: `authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `verification_required`, `billing_error`, `rate_limit`, `overloaded`, `invalid_request`, `model_not_found`, `server_error`, `unknown`, `max_output_tokens`, `cloud_credential_error`. Package.
- `rate_limit_event` carries the subscription window: `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt`, `rateLimitType` (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `seven_day_overage_included`, `overage`), `utilization` and overage fields. Package.
- `supportedModels()` returns `ModelInfo`: `value`, `resolvedModel`, `displayName`, `description`, `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`, `supportsFastMode`, `supportsAutoMode`. Package.
