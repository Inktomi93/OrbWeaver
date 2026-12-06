---
kind: law
status: active
updated: 2026-12-06
---

# OpenAI API surface — vendor facts for every route

The vendor surface of the direct OpenAI API (`https://api.openai.com/v1`): models, routes, fields, values, limits, usage, caching, pricing and error codes. This doc is the citation home for capability work and for a probe against OpenAI proper. Per-model capability rulings live in `packages/inference/src/capability/sources/curated/openai.ts`, the provider row in `packages/contracts/src/inference/builtin-providers.ts`, and the SDK surface in `docs/law/ai-sdk-surface.md`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://developers.openai.com/api/docs> guides; every page has a Markdown twin at `<page>.md` | What the vendor promises |
| Ref | <https://developers.openai.com/api/reference> method pages, the request and response schemas field by field | What the vendor promises, per field |
| Probe | A live call with the operator probe key, read through `tooling/src/floor/process/operator-keys.ts` | What the vendor does |
| Package | Published source of `@ai-sdk/openai`, pinned in `pnpm-workspace.yaml` | What our transport sends |

Probe outranks Docs and Ref. A Docs path below hangs off `https://developers.openai.com/api/docs`; a Ref path hangs off `https://developers.openai.com/api/reference/resources`. The reference pages print `platform.openai.com/docs` links, which redirect to the same host.

## Routes, auth and base path

| Route | Method and path | Notes | Source |
| - | - | - | - |
| Responses | `POST /responses` | The vendor's recommended route; built-in tools, reasoning items, background mode, conversations | Ref \[/responses/methods/create] |
| Chat Completions | `POST /chat/completions` | Supported; some newer models gate features to Responses | Ref \[/chat/subresources/completions/methods/create] |
| Embeddings | `POST /embeddings` | Text only | Ref \[/embeddings/methods/create] |
| Images | `POST /images/generations`, `POST /images/edits` | GPT Image models only | Ref \[/images/methods/generate, /images/methods/edit] |
| Models | `GET /models`, `GET /models/{model}` | Lists what the key's project can call | Ref \[/models/methods/list] |
| Response helpers | `GET`, `DELETE`, `POST .../cancel` on `/responses/{id}`; `POST /responses/compact`; `POST /responses/input_tokens`; `GET /responses/{id}/input_items` | Stored responses only, except compact and the token count | Ref \[/responses] |
| Conversations | `/conversations` CRUD and items | Server-side history for Responses | Ref \[/conversations/methods/create] |
| Completions (legacy) | `POST /completions` | Older models only | Ref \[/completions/methods/create] |

- Auth is `Authorization: Bearer <key>`. `OpenAI-Organization` and `OpenAI-Project` headers pick the organization and project. Docs \[/guides/rate-limits, /guides/data-residency]
- Key kinds: a user-owned project key, a project service-account key, and an Admin API key for the Admin endpoints only. A key's scopes can restrict it but never widen its owner's permissions. Docs \[/guides/api-keys]
- Every response carries `x-request-id`; the vendor asks for it when a request fails. Docs \[/guides/rate-limits]
- A model missing from `GET /models` is a project access matter, not a rate-limit tier matter; the request answers `model_not_found`. Docs \[/guides/rate-limits]

## Models

The model list names a model by id with no capability data. The capability source is each model page at `/models/<id>`.

| Id | Window, max input, max output | Effort values (default) | Routes | Notes | Source |
| - | - | - | - | - | - |
| `gpt-6.2-astra` | 1,050,000; 922,000; 128,000 | `low` to `max`; `none` answers 400 | Chat, Responses | Tool calling requires Responses | Docs \[/models/gpt-6.2-astra, /guides/reasoning] |
| `gpt-6.2-sol` | 1,050,000; 922,000; 128,000 | `low` to `max`; `none` answers 400 | Chat, Responses | Tool calling requires Responses | Docs \[/models/gpt-6.2-sol] |
| `gpt-6.1-sol` | 1,050,000; 922,000; 128,000 | `low` to `max` (`medium`); no `none`, no `minimal` | Chat, Responses | Tool calling requires Responses | Docs \[/models/gpt-6.1-sol] |
| `gpt-6.1-terra` | 1,050,000; 922,000; 128,000 | `none`, `low` to `max` (`medium`) | Chat, Responses | Tool calling requires Responses, except Chat at effort `none` | Docs \[/models/gpt-6.1-terra], Probe |
| `gpt-6-astra` | 1,050,000; 922,000; 128,000 | `low` to `max`; `none` answers 400 | Chat, Responses | Chat has no function calling | Docs \[/models/gpt-6-astra, /guides/reasoning] |
| `gpt-6-sol`, `gpt-6-luna` | 1,050,000; 922,000; 128,000 | `none`, `low` to `max` (`medium`) | Chat, Responses | Chat function calling only at effort `none` | Docs \[/models/gpt-6-sol, /models/gpt-6-luna] |
| `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna` | 1,050,000; 922,000; 128,000 | `none`, `low` to `max` (`medium`) | Chat, Responses | | Docs \[/models/gpt-5.6-sol] |
| `gpt-5.5`, `gpt-5.4` | 1,050,000; not stated; 128,000 | `none`, `low` to `xhigh`; `gpt-5.5` defaults `medium`, `gpt-5.4` `none` | Chat, Responses | | Docs \[/models/gpt-5.5, /models/gpt-5.4] |
| `gpt-5.5-pro`, `gpt-5.4-pro`, `gpt-5.2-pro`, `gpt-5-pro`, `o3-pro` | per page | per page | Responses only | Chat Completions not supported; only `gpt-5.5-pro` read | Docs \[/models/gpt-5.5-pro] |
| `chat-latest` | 400,000; 272,000; 128,000 | none | Chat, Responses | The ChatGPT Instant model; its Chat usage carries no `cache_write_tokens` | Docs \[/models/chat-latest], Probe |
| `gpt-audio-1.5` | 128,000; 16,384 out | none | Chat only | Text and audio in, text and audio out | Docs \[/models/gpt-audio-1.5] |
| `text-embedding-3-large`, `text-embedding-3-small`, `text-embedding-ada-002` | 8,192 input tokens | none | Embeddings | Native widths 3072 and 1536; ada-002 has no `dimensions` | Docs \[/guides/embeddings] |
| `gpt-image-2.6-sunburst`, `gpt-image-2.6-flare`, `gpt-image-2.5-*`, `gpt-image-2`, `gpt-image-1.5`, `gpt-image-1-mini`, `chatgpt-image-latest` | | | Images; the Responses `image_generation` tool | Default `gpt-image-2.6-sunburst`; `gpt-image-1` is shut down | Ref \[/images/methods/generate] |

- Every latest model takes text and image input and gives text output. Docs \[/models]
- The model list also carries realtime, live, audio, transcription, speech, moderation and specialised models (`gpt-realtime-*`, `gpt-live-*`, `gpt-transcribe`, `whisper-1`, `tts-1`, `omni-moderation-*`, `*-cyber`, `*-healthcare`, `*-law`, `gpt-rosalind-research`). None serves Chat Completions text turns. On Chat, a `-pro`, realtime or transcription id answers 404 `This is not a chat model`, and `gpt-audio*` answers 400 unless audio is in the input or the output modalities. Docs \[/models/all, /pricing], Probe
- A dated snapshot (`gpt-5.5-2026-04-23`) pins behavior; the bare alias moves. Docs \[/models/gpt-5.5-pro]

### `GET /models` row

| Field | Meaning |
| - | - |
| `id` | The model id |
| `object` | Always `model` |
| `created` | Unix seconds |
| `owned_by` | `openai`, `system` or the owning organization |
| `shutdown_date` | ISO date the model shuts down, or `null` when none is announced |

Ref \[/models/methods/list]

### Deprecations

The vendor gives notice before a shutdown and lists each one at `/deprecations` with the replacement. Entries that touch ids our curated rows name, as `shutdown, ids, replacement`:

```text
2026-12-11  gpt-5, gpt-5-mini, gpt-5-nano, gpt-5-pro, o3, o3-pro  -> gpt-6.2-sol, gpt-6.1-terra, gpt-6-luna
2027-01-14  gpt-4o, gpt-4o-mini, gpt-4.1, gpt-4.1-mini (dated snapshots)  -> gpt-6-luna
2027-02-10  gpt-image-2  -> gpt-image-2.6-sunburst or gpt-image-2.6-flare
2027-04-01  gpt-5.3-codex, gpt-5.4-nano, gpt-5.1  -> gpt-6.2-sol, gpt-6-luna
2027-01-11  EU data residency with service_tier fast or priority on gpt-5.2, gpt-5.4, gpt-5.4-mini
```

Docs \[/deprecations]

## Chat Completions request

Body fields. `messages` is required with at least one row. Ref \[/chat/subresources/completions/methods/create]

| Field | Values and limits |
| - | - |
| `messages[]` | Roles `developer`, `system`, `user`, `assistant`, `tool`, and the deprecated `function`. `developer` replaces `system` from o1 on. Every row takes an optional `name` |
| user content parts | `text`; `image_url {url, detail: auto\|low\|high\|original}`; `input_audio {data, format: wav\|mp3}`; `file {file_data\|file_id, filename}`. Every part takes `prompt_cache_breakpoint` |
| assistant row | `content` (text parts or one `refusal` part), `refusal`, `tool_calls[]` of `function` or `custom` calls, `audio {id}`, deprecated `function_call` |
| `tool` row | `tool_call_id`, text `content` |
| `model` | A string |
| `audio` | `{format: wav\|aac\|mp3\|flac\|opus\|pcm16, voice}`; required with `modalities: ["audio"]` |
| `modalities` | `["text"]` default; `["text","audio"]` on audio models |
| `max_completion_tokens` | Cap on visible and reasoning tokens together. A cap that leaves room for no visible token answers 400 `Could not finish the message because max_tokens or model output limit was reached`, not a `length` finish: `1` on `gpt-6-luna` at its default effort and at effort `none`, and `1` on `gpt-6.1-sol` at `low`. A cap of `4` at effort `none` returns text with `length`, and `16` answers a ping with `stop` (Probe) |
| `max_tokens` | Deprecated; not compatible with o-series models |
| `temperature` | 0 to 2, default 1 |
| `top_p` | 0 to 1, default 1 |
| `frequency_penalty`, `presence_penalty` | -2 to 2, default 0 |
| `logit_bias` | Token id to -100..100 |
| `seed` | Beta; best effort determinism, watch `system_fingerprint` |
| `stop` | A string or up to 4 strings; not supported on `o3` and `o4-mini` |
| `n` | 1 to 128, default 1; newer models reject an explicit `n`, even `n=1` |
| `logprobs`, `top_logprobs` | Boolean; 0 to 20, needs `logprobs: true` |
| `reasoning_effort` | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; default `medium`; per model subset |
| `verbosity` | `low`, `medium`, `high`; default `medium` |
| `response_format` | `text`, `json_object`, `json_schema {name, description, schema, strict}` |
| `tools[]` | `function {name, description, parameters, strict}` or `custom {name, description, format: text\|grammar(lark\|regex)}`; `function.name` is `a-zA-Z0-9_-`, at most 64 chars |
| `functions[]` | Deprecated; at most 128 |
| `tool_choice` | `none`, `auto`, `required`, `{type: allowed_tools, allowed_tools {mode: auto\|required, tools}}`, a named `function`, a named `custom` tool |
| `parallel_tool_calls` | Default `true` |
| `prediction` | `{type: content, content}` for Predicted Outputs |
| `prompt_cache_key` | Cache routing and accounting key; replaces `user` for caching |
| `prompt_cache_options` | `{mode: implicit\|explicit, ttl: 30m}`; GPT-5.6 and later; `30m` is the only Chat value; `12h` answers 400 `invalid_value` on `prompt_cache_options.ttl` (Probe) |
| `prompt_cache_retention` | Deprecated; `in_memory` or `24h` |
| `safety_identifier` | At most 128 chars; a stable hashed end-user id |
| `user` | Deprecated in favor of `safety_identifier` and `prompt_cache_key` |
| `service_tier` | `auto`, `default`, `flex`, `scale`, `priority`, `fast` |
| `store` | Default `false`; stores the completion for distillation and evals |
| `metadata` | Up to 16 pairs; key at most 64 chars, value at most 512 |
| `moderation` | `{model, policy {input {mode: score\|block}, output {mode}}}` |
| `web_search_options` | `{search_context_size: low\|medium\|high, user_location}`; search models only |
| `stream`, `stream_options` | `stream_options {include_usage, include_obfuscation}` only with `stream: true` |

- File parts on Chat Completions take PDF only, by `file_data` or `file_id`; other file types need Responses. Docs \[/guides/file-inputs]
- Audio input parts take `wav` or `mp3`, on the audio models. Ref \[/chat/subresources/completions/methods/create]
- Reasoning models drop `temperature`, `top_p` and `top_logprobs` unless the effort is `none`. Docs \[/guides/latest-model]

## Chat Completions response and stream

| Field | Values |
| - | - |
| `id`, `object: chat.completion`, `created`, `model`, `system_fingerprint` | |
| `choices[].finish_reason` | `stop`, `length`, `tool_calls`, `content_filter`, `function_call` (deprecated) |
| `choices[].message` | `content`, `refusal`, `tool_calls`, `annotations[]` of `url_citation {start_index, end_index, title, url}`, `audio {id, data, expires_at, transcript}` |
| `choices[].logprobs` | `content[]` and `refusal[]` of `{token, bytes, logprob, top_logprobs[]}`; `-9999.0` marks a token outside the top 20 |
| `service_tier` | The tier that served the request; `fast` reads back as `priority` |
| `moderation` | `{input, output}` results or an error object, when requested |
| `usage` | See "Usage and cost fields" |

- The stream is `chat.completion.chunk` frames ending with `data: [DONE]`. With `stream_options.include_usage`, one extra chunk with empty `choices` carries the usage before `[DONE]`, and every other chunk carries `usage: null`. An interrupted stream can lose that chunk. Ref \[/chat/subresources/completions/streaming-events]
- Each delta carries an `obfuscation` string by default; `include_obfuscation: false` drops it. Ref \[/chat/subresources/completions/streaming-events]

## Responses request

Body fields. Ref \[/responses/methods/create]

| Field | Values and limits |
| - | - |
| `input` | A string or an item list (see the item table below) |
| `instructions` | A system or developer message; not carried by `previous_response_id`. From GPT-6.2 it is placed after `input` and billed uncached on every request |
| `model` | A string |
| `max_output_tokens` | Minimum 16, below it 400 `integer_below_min_value` (Probe); counts reasoning tokens |
| `temperature`, `top_p`, `top_logprobs` | 0 to 2; 0 to 1; 0 to 20 |
| `reasoning` | `{effort, summary: auto\|concise\|detailed, mode: standard\|pro, context: auto\|current_turn\|all_turns}`; `generate_summary` is deprecated |
| `text` | `{format: text\|json_object\|json_schema {name, schema, description, strict}, verbosity: low\|medium\|high}` |
| `tools[]` | `function`, `custom`, `namespace`, `file_search`, `web_search`, `web_search_preview`, `code_interpreter`, `image_generation`, `mcp`, `computer`, `computer_use_preview`, `shell`, `local_shell`, `apply_patch`, `tool_search`, `programmatic_tool_calling` |
| `tool_choice` | `none`, `auto`, `required`, `allowed_tools`, a hosted tool type, a named `function`, `mcp` or `custom`, `apply_patch`, `shell`, `programmatic_tool_calling` |
| `parallel_tool_calls` | Default `true` |
| `max_tool_calls` | Cap across all built-in tool calls |
| `include[]` | `web_search_call.action.sources`, `web_search_call.results`, `code_interpreter_call.outputs`, `computer_call_output.output.image_url`, `file_search_call.results`, `message.input_image.image_url`, `message.output_text.logprobs`, `reasoning.encrypted_content` |
| `store` | Default `true`; a stored response is kept for at least 30 days |
| `previous_response_id`, `conversation` | Server-side history; the two exclude each other |
| `prompt_cache_key` | As on Chat |
| `prompt_cache_options` | `{mode: implicit\|explicit, ttl: 30m\|12h, prewarm, comparison_response_id}`; GPT-5.6 and later |
| `prompt_cache_retention` | Deprecated; `in_memory` or `24h` |
| `truncation` | `disabled` (default; an over-window input answers 400) or `auto` (drops items from the start) |
| `context_management[]` | `{type: compaction, compact_threshold >= 1000}` |
| `background`, `background_options` | Run in the background; `completion_window: soonest\|2h\|8h`, the last two discounted, Standard tier and no stream |
| `service_tier` | `auto`, `default`, `flex`, `scale`, `priority`, `fast`, `ultrafast` |
| `safety_identifier`, `user`, `metadata`, `moderation` | As on Chat |
| `access_programs` | `{cyber: standard\|daybreak_blue\|daybreak_red}`; missing Daybreak access answers 403 |
| `image` | `{context_compression: auto\|enabled\|disabled}` |
| `storage_routing` | `{routing_key}` for customer-hosted storage |
| `prompt` | A saved prompt reference; deprecated, with saved prompts scheduled for shutdown |
| `stream`, `stream_options` | `stream_options {include_obfuscation}` |

### Responses input items

| Item | Purpose |
| - | - |
| `message` | Roles `user`, `assistant`, `system`, `developer`; parts `input_text`, `input_image {image_url\|file_id, detail: low\|high\|auto\|original}`, `input_file {file_data\|file_id\|file_url, filename, detail: auto\|low\|high}`; an assistant message takes `phase: commentary\|final_answer` |
| `reasoning` | `{id, summary[], content[] of reasoning_text, encrypted_content, status}` |
| `function_call`, `function_call_output`, `custom_tool_call`, `custom_tool_call_output` | Client tool rounds |
| `configuration_update` | `{reasoning {effort}, text {format}}`; changes effort or format mid-conversation on GPT-6 and later without changing the cached prefix |
| `compaction`, `compaction_trigger` | Compacted history; explicit compaction |
| `item_reference` | An id of a stored item |
| Hosted-tool items | `web_search_call`, `file_search_call`, `code_interpreter_call`, `image_generation_call`, `computer_call(_output)`, `shell_call(_output)`, `local_shell_call(_output)`, `apply_patch_call(_output)`, `mcp_list_tools`, `mcp_approval_request`, `mcp_approval_response`, `mcp_call`, `tool_search_call`, `tool_search_output`, `additional_tools`, `program`, `program_output` |

- `phase` matters for GPT-5.4 and later in tool-heavy flows: drop it and a preamble can read as the final answer. Resend each original `phase` on replay. Docs \[/guides/reasoning]
- `input_file` takes PDF, document, text, code and spreadsheet types. A PDF yields text and page images; other documents yield text only; spreadsheets read the first 1,000 rows per sheet. Each file is under 50 MB and all files together under 50 MB. Docs \[/guides/file-inputs]
- PDF `detail: auto` means `high` on GPT-5.6 and later and `low` before. Docs \[/guides/file-inputs]

## Responses output, status and stream

| Field | Values |
| - | - |
| `status` | `completed`, `failed`, `in_progress`, `cancelled`, `queued`, `incomplete` |
| `incomplete_details.reason` | `max_output_tokens`, `max_messages`, `content_filter`, `steered` |
| `error.code` | `server_error`, `rate_limit_exceeded`, `invalid_prompt`, `data_residency_mismatch`, `bio_policy`, `misalignment_policy_violation`, `vector_store_timeout`, and the `image_*` and `invalid_image*` family |
| `output[]` | `message` (`output_text` with `annotations`, or `refusal`), `reasoning`, `function_call`, `custom_tool_call`, `compaction`, and the hosted-tool items |
| `reasoning.context` | The effective reasoning context mode |
| `input_transformations[]` | `{id, action, reason, type}`; why the API removed an input item |
| `prompt_cache_diagnostics` | `cache_hit`, `cache_miss {cache_missed_tokens, reason}`, `comparison_response_not_found`, `unavailable`; requested through `prompt_cache_options.comparison_response_id` |
| `tool_usage` | `{image_gen {input_tokens, output_tokens, ...}, web_search {num_requests}}` |
| `usage` | See "Usage and cost fields" |

- A cache miss reason is one of `model_changed`, `prompt_cache_key_changed`, `tools_changed`, `text_format_changed`, `reasoning_effort_changed`, `verbosity_changed`, `context_compacted`, `input_changed`, `service_tier_changed`. Ref \[/responses/methods/create]
- Stream events: `response.created`, `response.in_progress`, `response.queued`, `response.completed`, `response.failed`, `response.incomplete`, `response.output_item.added|done`, `response.content_part.added|done`, `response.output_text.delta|done`, `response.output_text.annotation.added`, `response.refusal.delta|done`, `response.function_call_arguments.delta|done`, `response.custom_tool_call_input.delta|done`, `response.reasoning_summary_part.added|done`, `response.reasoning_summary_text.delta|done`, `response.reasoning_text.delta|done`, the per-tool `*_call.*` progress events, `response.audio.*`, `response.compaction.compacting`, `response.shell_call_*`, and `error`. Ref \[/responses/streaming-events]
- A stream has no `[DONE]`; it ends with `response.completed`, `response.incomplete` or `response.failed`. Usage rides the terminal event. Ref \[/responses/streaming-events]

## Reasoning

- Reasoning tokens bill as output tokens and fill the window. A response that hits the window or `max_output_tokens` ends `incomplete` with `max_output_tokens`, possibly before any visible text. The vendor suggests reserving at least 25,000 tokens when starting. Docs \[/guides/reasoning]
- Effort support differs per model; see the Models table. Docs \[/guides/reasoning]
- `reasoning.mode: pro` exists on GPT-5.6 and GPT-6 in Responses. It bills more tokens at the standard rates. The older `-pro` ids keep their own behavior and prices. Docs \[/guides/reasoning]
- `reasoning.context`: `all_turns` renders earlier turns' reasoning into the next sample. GPT-5.6 defaults to it, and GPT-6.1 Sol supports it. Earlier models default to `current_turn`. Docs \[/guides/reasoning]
- Reasoning carries only within one model family. Docs \[/guides/reasoning]
- Stateless replay: with `store: false` or ZDR, reasoning items carry `encrypted_content` by default. `include: ["reasoning.encrypted_content"]` is still accepted but no longer required. Replay every output item in order; take `encrypted_content` from `response.output_item.done`, because the `added` event's copy can be incomplete. Docs \[/guides/reasoning], Ref \[/responses/methods/create]
- The API removes a replayed reasoning item for a switched model family or a less capable model (`model_mismatch`), and for another organization (`organization_mismatch`). It also removes earlier-turn items under `current_turn` (`turn_boundary`). From GPT-6.2 it removes an item whose prefix changed (`prefix_mismatch`, for example an edited earlier message). It also removes one whose `safety_identifier` differs from the creating request's (`end_user_mismatch`). `input_transformations` reports each removal. Probe on `gpt-6.2-sol`: an unchanged replay and a replay without the item `id` are both kept. An edited earlier message removes the item with `prefix_mismatch` and still answers 200. A tampered `encrypted_content` answers 400 `invalid_encrypted_content`. Docs \[/guides/reasoning], Probe
- Reasoning summaries are opt-in through `reasoning.summary`. `auto` picks the most detailed summarizer the model has; `concise` is for computer-use and post-GPT-5 reasoning models. The latest models may require organization verification for summaries. The operator organization gets summary text on `gpt-6-luna` and `gpt-5.4-nano`. A turn that does not reason returns no reasoning item at all. The response echoes `reasoning.summary: detailed` for `auto`. Docs \[/guides/reasoning], Probe
- Raw reasoning text is never returned for OpenAI's own models. Docs \[/guides/reasoning]
- Chat Completions takes only `reasoning_effort`; it has no summary, mode, context or encrypted replay. Docs \[/guides/reasoning]

## Tool calling

- Function names are `a-zA-Z0-9_-`, at most 64 chars on Chat; at most 128 with pattern `^[a-zA-Z0-9_-]+$` inside a Responses `namespace`. Ref \[/chat/subresources/completions/methods/create, /responses/methods/create]
- `strict: true` on a function holds the arguments to the schema, under the Structured Outputs subset. On Chat `strict` defaults to `false`. In a Responses namespace an omitted `strict` means strict when the schema fits, else non-strict. Ref \[/responses/methods/create]
- `tool_choice: none` and `allowed_tools` keep the tool list, and with it the cached prefix, stable. Docs \[/guides/prompt-caching]
- Tool calling on Chat: GPT-6.2 Astra, GPT-6.2 Sol and GPT-6.1 Sol need Responses. GPT-6 Astra has no Chat function calling. GPT-6 Sol, GPT-6 Luna and GPT-6.1 Terra call functions on Chat only at effort `none`. Docs \[/models/\*, /guides/reasoning], Probe
- With a function tool present, JSON mode is always on. Docs \[/guides/structured-outputs]

## Structured output

- `json_schema` with `strict: true` is Structured Outputs; `json_object` is the older JSON mode and needs the word JSON in a message. Ref \[/chat/subresources/completions/methods/create]
- Subset: `string`, `number`, `boolean`, `integer`, `object`, `array`, `enum`, `anyOf`. Strings take `pattern` and `format` (`date-time`, `time`, `date`, `duration`, `email`, `hostname`, `ipv4`, `ipv6`, `uuid`). Numbers take `multipleOf`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`. Arrays take `minItems` and `maxItems`. Docs \[/guides/structured-outputs]
- The root is an object, never `anyOf`. Every property is `required`; emulate optional with a `null` union. Every object sets `additionalProperties: false`. Docs \[/guides/structured-outputs]
- Limits: 5,000 object properties, 10 nesting levels, 120,000 characters of names, definition names, enum and const values, 1,000 enum values. With more than 250 values, one string enum holds at most 15,000 characters. Docs \[/guides/structured-outputs]
- Not supported: `allOf`, `not`, `dependentRequired`, `dependentSchemas`, `if`, `then`, `else`. A strict request with an unsupported schema answers an error. Docs \[/guides/structured-outputs]
- A safety refusal does not follow the schema: Chat returns `message.refusal`, Responses a `refusal` content part. Docs \[/guides/structured-outputs]
- Keys come back in schema order. Docs \[/guides/structured-outputs]

## Prompt caching

Caching is on by default for supported models. Docs \[/guides/prompt-caching]

| Behavior | GPT-5.6 and later | GPT-5.5 and GPT-5.5 Pro | Earlier models |
| - | - | - | - |
| Implicit breakpoint | End of the latest eligible message | Every 2,048 tokens | Model-dependent intervals |
| Explicit breakpoints | `prompt_cache_breakpoint {mode: explicit, ttl}` on a content block; up to 4 writes per request | Not supported | Not supported |
| `prompt_cache_key` | Optional, for separate cache accounting | Routing key; keep it stable | Routing key; keep it stable |
| Minimum cacheable prefix | 1,024 visible input tokens | Varies with request settings | Varies with request settings |
| `cached_tokens` reporting | Exact boundary, hidden tokens excluded | Hidden tokens excluded, rounded down to 128 | Hidden tokens excluded, rounded down to 128 |
| Read price | 0.1x input; 0.05x on GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.1 Terra | Model cached-input rate | Model cached-input rate |
| Write price | 1.25x for `30m`; 2.5x for `12h` (Responses only) | None | None |
| Lifetime control | `prompt_cache_options.ttl` | `prompt_cache_retention: 24h` only | `prompt_cache_retention: in_memory\|24h` |
| Lifetime | Minimum 30 minutes or 12 hours; a read refreshes 30 minutes | About 30 minutes, up to 24 hours | `in_memory` 5 to 10 minutes idle, up to 1 hour; `24h` up to 24 hours |

- Extended `24h` retention models: `gpt-5.5`, `gpt-5.5-pro`, `gpt-5.4`, `gpt-5.2`, `gpt-5.1-codex-max`, `gpt-5.1`, `gpt-5.1-codex`, `gpt-5.1-codex-mini`, `gpt-5.1-chat-latest`, `gpt-5`, `gpt-5-codex`, `gpt-4.1`. Without ZDR the default is `24h`, with ZDR `in_memory`. Docs \[/guides/prompt-caching]
- `prompt_cache_options.mode: explicit` drops the implicit breakpoint; a request with no explicit breakpoint then caches nothing. In implicit mode the implicit breakpoint takes one of the four write slots. Docs \[/guides/prompt-caching]
- Implicit-mode eligible message ends are user messages, the last tool response in a run, and the last developer message of the leading developer block. Docs \[/guides/prompt-caching]
- Lookup boundaries on GPT-5.6 and later: the first 2 and latest 50 explicit breakpoints. In implicit mode, add the implicit breakpoint, up to 20 earlier eligible message ends, and the end of the leading developer block. Docs \[/guides/prompt-caching]
- A message extended in place loses its earlier cached end; append a new message instead. Docs \[/guides/prompt-caching]
- `prompt_cache_options.prewarm: true` writes the cache without generating, billed at the write rate. Responses only. Docs \[/guides/prompt-caching]
- Settings that move the cached prefix: `model`, `tools`, `parallel_tool_calls`, `text.format`, `reasoning.effort`, `text.verbosity`, `context_management`. A `configuration_update` item changes effort or format without moving it. Docs \[/guides/prompt-caching]
- Caches live per machine. Traffic above about 15 requests a minute per key can overflow to another machine. Caches are never shared across organizations or regions. Cached tokens count toward TPM limits. Manual clearing does not exist. Docs \[/guides/prompt-caching]
- Cost of input on GPT-5.6 and later = ordinary input × input price + `cached_tokens` × cached price + `ttl_30m_tokens` × 1.25 × input price + `ttl_12h_tokens` × 2.5 × input price. `cached_tokens` excludes tokens billed as writes. Docs \[/guides/prompt-caching]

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

The rows above tagged Probe rest on this capture. Each request was a few tokens on the cheapest model that answers the question, with the operator probe key read in process. Each line keeps the status, the `x-request-id` header, the error code and the field the row rests on.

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
