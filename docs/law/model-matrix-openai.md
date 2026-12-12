---
kind: law
status: active
updated: 2026-12-06
---

# OpenAI model fact matrix — every current model, per route

One table per axis group for every model the direct OpenAI API lists that serves a chat, reasoning or embedding turn. Each cell names the vendor value, its source tag, and our resolved state on that route. The vendor-level surface (fields, errors, cache table, prices) lives in `docs/law/openai-api-surface.md`; this doc does not restate it. The probe request ids are in `docs/law/model-matrix-openai-2.md`. Our cells report the rows under `packages/inference/src/capability/sources/`. Those rows are the truth, and no checker compares this doc with them.

A field such as `window` or `implicitCache` is a field of `OpenAiModelFacts` in `packages/inference/src/capability/sources/models/openai.ts`.

## Tags and states

| Tag | Source |
| - | - |
| SDK | `@ai-sdk/openai` `4.0.130` dist, its `openaiModelDefinitions` table and request builders, cited as `sdk:<line>` of the package's published dist bundle |
| DOCS | A model page at `https://developers.openai.com/api/docs/models/<id>.md` or a guide, cited by path |
| LIST | The live `GET /v1/models` answer for the operator probe key |
| PROBE | A live request, id in `docs/law/model-matrix-openai-2.md` |

| State | Meaning |
| - | - |
| MATCH | Our resolved cell states the vendor value |
| MISSING | No row states it, so `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` or the tools default applies |
| WRONG | A row states a different value |

A bare `openaiRows` means the curated rows in `packages/inference/src/capability/sources/curated/openai.ts`. The direct row offers two routes on one key, Chat (`/chat/completions`) and Responses (`/responses`) (`BUILTIN_PROVIDER_ROWS` in `packages/contracts/src/inference/builtin-providers.ts`). The OpenRouter route reads the advertised tier from OpenRouter's own list plus every curated row spelled `(openai/)?`; the rows that carry `provider: "openai"` (the Chat tool strikes, `requiresReasoningOff`, samplers-at-`none`, turns, cache keys, prices) are direct only.

## Model inventory

Rows group ids that share every page fact. A dated snapshot resolves to its alias row through the model key.

| Group | Ids (LIST) | Shutdown (LIST) | Routes (DOCS, PROBE) |
| - | - | - | - |
| G1 | `gpt-6.2-astra`, `gpt-6.2-sol` | none | Chat, Responses |
| G2 | `gpt-6.1-sol` | none | Chat, Responses |
| G3 | `gpt-6-astra` | none | Chat, Responses |
| G4 | `gpt-6.1-terra` | none | Chat, Responses |
| G5 | `gpt-6-sol`, `gpt-6-luna` | none | Chat, Responses |
| G6 | `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna` | none | Chat, Responses |
| G7 | `gpt-5.5` | none | Chat, Responses |
| G8 | `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.4-nano` | `gpt-5.4-nano` `2027-04-01` | Chat, Responses |
| G9 | `gpt-5.2` | none | Chat, Responses |
| G10 | `gpt-5.1` | `2027-04-01` | Chat, Responses |
| G11 | `gpt-5`, `gpt-5-mini`, `gpt-5-nano` | `2026-12-11` | Chat, Responses |
| G12 | `o3` | `2026-12-11` | Chat, Responses |
| G13 | `gpt-5.5-pro`, `gpt-5.4-pro`, `gpt-5.2-pro`, `gpt-5-pro` | `gpt-5-pro` `2026-12-11` | Responses only; Chat answers 404 |
| G14 | `gpt-5.3-codex` | `2027-04-01` | Responses only; Chat answers 404 |
| G15 | `chat-latest` | none | Chat, Responses |
| G16 | `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini` | `2027-01-14` | Chat, Responses |
| G17 | `gpt-6.2-astra-healthcare`, `gpt-6.2-sol-healthcare`, `gpt-6-astra-healthcare`, `gpt-6.1-sol-healthcare` | none | Responses only (DOCS `/changelog`) |
| G18 | `gpt-audio-1.5`, `gpt-audio`, `gpt-audio-mini` | `gpt-audio`, `gpt-audio-mini` `2027-01-20` | Chat only; a turn without audio answers 400 |
| G19 | `text-embedding-3-large`, `text-embedding-3-small`, `text-embedding-ada-002` | none | Embeddings |

- `gpt-5-search-api` is listed and has no model page; it is a search-only Chat model and is out of this matrix.
- Our curated rows still name `o1`, `o3-mini`, `o4-mini` and `gpt-4.1-nano`. The vendor shut them down at `2026-10-23` (DOCS `/deprecations`) and LIST no longer carries them, so no direct connection resolves them. The rows stay because they are spelled `(openai/)?` and also serve a router that still lists the ids. MATCH: closed, no change.
- The SDK table lists `gpt-5.6` (`sdk:762`), which LIST does not carry, and lacks `gpt-5.5-pro` and `chat-latest`.

## Context and output limits

Window, max input, max output. The GPT-5 class states input as window less output (`derive: ["input-limit"]`).

| Group | Vendor (tag) | Ours | State |
| - | - | - | - |
| G1-G7 | 1,050,000; 922,000; 128,000 (DOCS; `gpt-5.5` states no input cap) | `openaiRows` | MATCH |
| G8 `gpt-5.4` | 1,050,000; none stated; 128,000 (DOCS) | `openaiRows` | MATCH |
| G8 `-mini`, `-nano` | 400,000; 272,000; 128,000 (DOCS) | `openaiRows` | MATCH |
| G9-G11, G14 | 400,000; 272,000; 128,000 (DOCS) | `openaiRows` | MATCH |
| G12 | 200,000; none; 100,000 (DOCS) | `openaiRows` | MATCH |
| G13 `gpt-5.4-pro`, `gpt-5.5-pro` | 1,050,000; none; 128,000 (DOCS) | the `gpt-5.4-pro` and `gpt-5.5-pro` window row | MATCH |
| G13 `gpt-5.2-pro` | 400,000; none; 128,000 (DOCS) | the `gpt-5.2-pro` window row | MATCH |
| G13 `gpt-5-pro` | 400,000; none; 272,000 (DOCS) | the `gpt-5-pro` window row | MATCH |
| G15 | 400,000; 272,000; 128,000 (DOCS) | the `window` `chat-latest` row | MATCH |
| G16 | `gpt-4.1*` 1,047,576; 32,768. `gpt-4o*` 128,000; 16,384 (DOCS) | `openaiRows`, `openaiRows` | MATCH |
| G17 | the base model's limits (DOCS `/pricing`) | the `window` `gpt-5-long` row takes each `healthcare` model's `-healthcare` id | MATCH |

- Responses `max_output_tokens` takes no value under 16 (`docs/law/openai-api-surface.md`, Probe). Every row states `min: 1`.
- No beta or header raises a limit on OpenAI.

## Input and output modalities

| Group | Input (tag) | Output | Ours | State |
| - | - | - | - | - |
| G1-G16 | text, image (DOCS); PDF file parts on both routes (DOCS `/guides/file-inputs`, PROBE `chat-pdf-file-gpt-6-luna`) | text | text, image; `file` on the direct row only (`openai.ts`, the direct PDF row) | MATCH. `tests/inference/backends/openai-compat/openai-pdf-input.int.test.ts` reads the PDF part in the Chat and Responses bodies. OpenRouter states no `file`: its PDF input runs through its own parser, unmeasured. |
| G15 | text, image (DOCS) | text | the `window` `chat-latest` row | MATCH |
| G18 | text, audio (DOCS) | text, audio | no row | MATCH: closed, out of chat scope until an audio turn exists |
| G19 | text, 8,192 tokens (DOCS) | vector | `packages/inference/src/capability/sources/curated/embedders.ts` per model: `-3-large` 3072 dims, `mrl: true`; `-3-small` 1536, `mrl: true`; `ada-002` 1536, `mrl: false` | MATCH |

The SDK's Chat model takes `image/*` URLs only (`sdk:4001`); a PDF rides as data.

## Tools

Every current GPT id takes `auto`, `none`, `required` and a named function, `parallel_tool_calls` defaults `true` and `false` is honoured, and a request takes at most 128 tools (PROBE `chat-129-tools-gpt-6-luna`: 400 `array_above_max_length`, `param: tools`). The table holds the route cells that differ.

| Group | Chat (tag) | Responses (tag) | Ours, Chat | Ours, Responses | State |
| - | - | - | - | - | - |
| G1, G2 | none at any effort (DOCS, SDK `chatFunctionToolsWithReasoning: false`, PROBE `chat-tools-low-gpt-6.2-sol`) | yes with reasoning (PROBE) | `tools: null` `openaiRows` | `openaiRows` | MATCH |
| G3 | none: tools need effort `none` and `none` is refused (PROBE `chat-tools-low-gpt-6-astra`, `chat-tools-none-gpt-6-astra`) | yes (DOCS) | `tools: null` | `tools.parallel` | MATCH |
| G4, G5 | only at effort `none` (DOCS, PROBE) | yes with reasoning (PROBE) | `requiresReasoningOff` `openaiRows` | family | MATCH |
| G6, G7, G8 | only at effort `none`, the default effort included (PROBE `chat-tools-low-gpt-5.4-nano`, `-gpt-5.4-mini`, `-gpt-5.5`, `-gpt-5.6-luna`, `chat-tools-default-gpt-5.6-luna`; SDK `sdk:762-1028`) | yes with reasoning (PROBE `resp-tools-low-gpt-5.4-nano`) | `requiresReasoningOff` | family | MATCH |
| G9, G10, G11, G12 | yes with reasoning (PROBE `chat-tools-low-gpt-5.2`, `-gpt-5.1`, `-gpt-5-nano`) | yes | family | family | MATCH |
| G13, G14 | route refused (404) | yes (DOCS) | `RESPONSES_ONLY_FAMILIES`: no Chat output | family | MATCH |
| G15 | yes, `required` honoured (PROBE `chat-tools-chat-latest`) | yes (DOCS) | the `window` `chat-latest` row | same | MATCH |
| G16 | yes | yes | `openaiRows`, `maxToolDefinitions: 128` `openaiRows` | same | MATCH |
| G17 | route refused | yes (DOCS) | `RESPONSES_ONLY_FAMILIES`: no Chat output | family | MATCH |

- Every direct chat model states `maxToolDefinitions: 128` (PROBE `chat-tools-129-gpt-5.4-nano`, `chat-tools-129-gpt-6-luna`: 400 `array_above_max_length`). MATCH.
- Through an aggregator the ceiling differs. NanoGPT holds the 128-tool ceiling on every probed OpenAI id, so its rows state `maxToolDefinitions: 128` (PROBE `nanogpt-chat-tools-129-gpt-4o`, `nanogpt-chat-tools-129-gpt-4.1`: 400 `too_many_tools`; the 128-tool controls answer 200). LiteRouter serves 129 tools on gpt-4o and the gpt-4o-mini variants and does not serve gpt-4.1, so its rows state no ceiling (PROBE `literouter-chat-tools-129-gpt-4o`, `literouter-chat-tools-129-gpt-4o-mini-payg`).
- The Chat refusal reads `Function tools with reasoning_effort are not supported for <id> in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.` with `param: reasoning_effort`.
- On G4-G8 a Chat tool turn that thinks, an unset effort included, is refused by the `reasoning-forbids-tools` conflict, so an `auto` connection sends it on Responses with the effort kept (`tests/inference/route/openai-tool-effort-routes.int.test.ts`).
- On G1-G3 the same SDK line throws `UnsupportedFunctionalityError` before the send, because the model has no `none`.

## Structured output

| Group | Chat (tag) | Responses (tag) | Ours | State |
| - | - | - | - | - |
| G1-G14, G16 | `json_schema` strict and `json_object` (DOCS, PROBE `chat-json-object-low-gpt-6.2-sol`) | `text.format` `json_schema` and `json_object` (DOCS, PROBE `resp-schema-low-gpt-6.2-sol`) | `structured: ["schema"]`, `structuredLimitsFrom: "strict-compatible"` | MATCH. `json-object` closed: the structured planner picks `schema` wherever it is stated, so a `json-object` cell changes no request. |
| G15 | `json_schema` (DOCS) | same | the `window` `chat-latest` row | MATCH |

The schema subset and ceilings are the Structured Outputs subset in `docs/law/openai-api-surface.md`; `strict-compatible` carries them.

## Thinking

| Group | Efforts, Chat (tag) | Efforts, Responses (tag) | Default (DOCS) | Off | Ours | State |
| - | - | - | - | - | - | - |
| G1, G2, G3 | `low` to `xhigh` (PROBE error lists) | `low` to `max` (DOCS, PROBE `resp-tools-low-gpt-6-astra-validate`) | `medium` | none; `none` answers 400 | `low`..`max` `openaiRows`, `mandatory` `openaiRows`, `openaiRows` | levels per route below |
| G4, G5, G6 | `none` to `xhigh` (PROBE `chat-effort-max-gpt-6-luna`) | `none` to `max` (PROBE `resp-effort-max-gpt-6-luna`) | `medium` | `none` | `low`..`max`, off by `none` `openaiRows` | levels per route below |
| G7 | `none` to `xhigh` (DOCS, PROBE) | same | `medium` | `none` | `openaiRows` | MATCH |
| G8 | `none` to `xhigh` (DOCS, PROBE `resp-effort-max-gpt-5.4-nano`) | same | `none` | `none` | `openaiRows` | MATCH. Default closed: an unset effort sends none, so the vendor default runs. The tools conflict counts an unset effort as thinking, so a tool turn with no effort goes to Responses, which carries it. |
| G9 | `none` to `xhigh` (DOCS, PROBE) | same | `none` | `none` | `openaiRows` | MATCH. Default closed as G8. |
| G10 | `none`, `low`..`high` (DOCS, PROBE) | same | `none` | `none` | `openaiRows` | MATCH. Default closed as G8. |
| G11 | `minimal`..`high` (DOCS, PROBE) | same | `medium` | none | `mandatory` `openaiRows` | MATCH |
| G12 | `low`..`high` (SDK `sdk:2203`) | same | `medium` | none | `mandatory` `openaiRows` | MATCH |
| G13 | route refused | `gpt-5.4-pro`, `gpt-5.2-pro` `medium`..`xhigh`; `gpt-5-pro` `high` only (DOCS, SDK `sdk:917`, `sdk:1055`, `sdk:1235`) | `medium`; `gpt-5.5-pro` `high`; `gpt-5-pro` `high` | none | `medium`..`xhigh` `mandatory`; `gpt-5-pro` `high` | MATCH |
| G14 | route refused | `low`..`xhigh` (DOCS) | not stated | none | `openaiRows` | MATCH |
| G15 | `medium` only (PROBE `chat-effort-chat-latest`) | same (SDK on the older `-chat-latest` ids) | `medium` | none | `mode: none` | MATCH: we send no effort, and the vendor runs its only level |
| G16 | none | none | | | no reasoning row | MATCH |
| G17 | route refused | base model's set (DOCS) | | | the base model's effort rows take `-healthcare` | MATCH |

### Execution mode

`reasoning.mode` takes `standard` or `pro` and is independent of the effort. A `-pro` id is served in pro mode already and states no choice.

| Group | Chat | Responses (tag) | Ours | State |
| - | - | - | - | - |
| G1-G6 | no field | `standard`, `pro` (DOCS `/guides/reasoning`, PROBE `resp-mode-pro-gpt-6-luna`: 200, echoed `mode: "pro"`) | `executionModes: ["standard", "pro"]` on the direct Responses route, `openaiRows` | MATCH |
| G7-G12, G14 | no field | refused (PROBE `resp-mode-pro-gpt-5.5`: 400 `reasoning.mode` is not supported with this model) | none stated; the mode drops by name where a route states modes | MATCH |
| G13 | no field | served in pro mode by the id | none stated | MATCH |
| G17 | no field | not named by DOCS; no probe | the row's id pattern matches the `-healthcare` ids | UNPROBED |

- `max` exists only on Responses for G1-G6. Chat answers 400 `unsupported_value` and lists `xhigh` as the top. The OpenAI Responses route sets `effortMaxLiteral`, so Responses receives `max` and Chat `xhigh`. MATCH.
- Thinking text is hidden on both routes. Responses returns a summary on request and an `encrypted_content` item for replay; Chat carries neither (`docs/law/openai-api-surface.md`). Our `replay: "signed"` row, the GPT-5, GPT-6 and o-series reasoning-family row of `openaiRows` in `packages/inference/src/capability/sources/curated/openai.ts`, names no api.
- A forced tool choice with thinking on is accepted on Responses: named and `required` on G5 and G1 (PROBE `resp-forced-named-low-gpt-6-luna`, `resp-forced-required-low-gpt-6-luna`, `resp-forced-named-low-gpt-6.2-sol`). On Chat the forced form follows the Tools table: allowed only where tools are allowed.

## Combinations

| Combination | Chat | Responses | Ours | State |
| - | - | - | - | - |
| tools + thinking | G1-G8 refuse (400 `param: reasoning_effort`); G9-G12 allow (PROBE) | every group allows (PROBE) | Chat strikes on G1-G8 | MATCH |
| forced tool + thinking | as tools + thinking (PROBE `chat-forced-named-low-gpt-5.4-nano`) | allowed, named and `required` (PROBE) | no strike | MATCH where tools are allowed |
| structured + thinking | allowed (PROBE `chat-schema-low-gpt-6-luna`) | allowed (PROBE `resp-schema-low-gpt-6.2-sol`) | no strike | MATCH |
| structured + tools | allowed at effort `none` (PROBE `chat-schema-tools-none-gpt-6-luna`) | allowed (PROBE `resp-schema-tools-low-gpt-6-luna`) | no strike | MATCH |
| all three | refused where tools + thinking is refused (PROBE `chat-schema-tools-low-gpt-6-luna`) | allowed with a forced `required` choice (PROBE `resp-schema-tools-forced-low-gpt-6.2-sol`) | follows the tools cell | as tools + thinking |

Thinking is not stripped between tool calls on Responses when reasoning items are replayed; replay rules are in `docs/law/openai-api-surface.md`.

## Turn order and roles

| Group | Mid-history system | Same-role runs | Opens on assistant | Prefill | `developer` | Ours | State |
| - | - | - | - | - | - | - | - |
| G2, G3, G5-G12, G16 | yes | yes | yes | not reliable | yes | `SWEPT_TURNS`, `openaiRows` | MATCH |
| G1, G4, G15 | yes (PROBE `chat-turns-mid-system-*`) | yes (PROBE `chat-turns-user-user-*`, `chat-turns-assistant-assistant-*`) | yes (PROBE `chat-turns-opens-on-assistant-*`) | not probed | yes (PROBE) | `SWEPT_DIRECT_IDS` | MATCH |
| G13, G14, G17 | Responses accepts all four shapes (PROBE `resp-turns-*`) | | | | | not swept: `TURNS_FLOOR`, which is stricter than the vendor | MATCH: closed, the floor only merges rows the vendor would take |

- A trailing assistant row continued on `gpt-6-luna` (PROBE `chat-prefill-gpt-6-luna`). The sweep behind `SWEPT_TURNS` found other ids restart, so `assistantPrefill: false` stays.
- Our native shape sends `systemMessageMode: "system"` on Chat (`openAiNativeShape` in `packages/inference/src/backends/openai-compat/chat-shapes.ts`) and on Responses (`responsesOptions` in `packages/inference/src/backends/openai-compat/responses.ts`). Both routes accept `system` beside `developer` (PROBE).

## Samplers

| Group | Chat at reasoning on | Chat at effort `none` | Responses | Ours | State |
| - | - | - | - | - | - |
| G1, G2, G3 | `temperature` 400 `unsupported_value` (PROBE `chat-temp-low-gpt-6.2-sol`) | no `none` | `temperature` 400 `unsupported_parameter` (PROBE) | `sampling: {}` `openaiRows.generation` | MATCH |
| G4 | locked | `temperature`, `top_p` (PROBE `chat-temp-low-gpt-6.1-terra`, SDK `sdk:677`) | same | `temperature`, `topP` off-only | MATCH |
| G5 | locked; `seed` yes; `stop`, `frequency_penalty` 400 (PROBE) | `temperature`, `top_p`, `seed` yes; `stop`, `logit_bias` 400; `frequency_penalty`, `presence_penalty` answer 500 (PROBE) | `temperature` at `none` yes (PROBE `resp-temp-none-gpt-6-luna`) | `temperature`, `topP` off-only, `seed` | MATCH |
| G6 | locked | `temperature`, `top_p` (SDK `sdk:762-855`) | same | `temperature`, `topP` off-only | MATCH |
| G7 | locked | `temperature`, `top_p` | same | `openaiRows` | MATCH |
| G8 | locked; `stop` 400 at `none` (PROBE `chat-stop-none-gpt-5.4-nano`) | `temperature`, `top_p` (SDK), `frequency_penalty` yes (PROBE) | same | `temperature`, `topP` off-only on all three | MATCH |
| G9, G10 | locked | `temperature`, `top_p` | same | `openaiRows` | MATCH |
| G11, G12, G13, G14 | `temperature` default only (PROBE `chat-temp-gpt-5-nano-minimal`) | no `none` | same | `sampling: {}` | MATCH |
| G15 | `temperature` default only (PROBE `chat-schema-chat-latest`) | no `none` | same | no row: floor `sampling: {}` | MATCH |
| G16 | `temperature`, `top_p`, penalties, `seed`, `stop` (4), `logit_bias` | | same | `openaiRows` | MATCH |

- Every reasoning id refuses `max_tokens` and takes `max_completion_tokens` (PROBE `chat-max-tokens-gpt-6-luna`); the route's `outputCapField` sends the second.
- `n: 2` answers 200 on `gpt-6-luna` (PROBE `chat-n2-gpt-6-luna`). We never send `n`.

## Caching

The per-generation cache behaviour, minimum and lifetimes are in the "Prompt caching" table of `docs/law/openai-api-surface.md`.

| Group | Vendor | Ours, Chat | Ours, Responses | State |
| - | - | - | - | - |
| G1-G6 | explicit breakpoints, 1,024 tokens, `30m` on Chat, `30m` or `12h` on Responses | `EXPLICIT_CACHE` | the same rows, every api; `longCacheRetentionSeconds` 12h | MATCH |
| G7 | implicit, `24h` only | the `24h` row | the same row | MATCH |
| G8 `gpt-5.4`, G9-G12, G16 | implicit, `in_memory` or `24h` per the extended list | the implicit rows | the same rows | MATCH |
| G8 `-mini`, `-nano` | implicit (DOCS cached-input price) | `implicitCache` `direct-and-router` | the same row | MATCH |
| G15 | implicit; usage omits `cache_write_tokens` | `implicitCache` `direct-and-router` | the same row | MATCH |

## Other refused fields

| Field | Groups | Answer (tag) | Ours |
| - | - | - | - |
| `reasoning_effort: "minimal"` | G4-G10 | 400 `unsupported_value` (PROBE `chat-effort-minimal-gpt-6-luna`) | not listed: MATCH |
| `reasoning_effort: "max"` on Chat | G1-G6 | 400 `unsupported_value` (PROBE) | clamped to `xhigh` on the wire |
| `reasoning_effort` other than `medium` | G15 | 400 (PROBE) | no row |
| `stop` | every reasoning id | 400 `unsupported_parameter` (PROBE) | not offered |
| any Chat request | G13, G14, G17 | 404 (PROBE `chat-effort-bogus-gpt-5.3-codex`; `docs/law/openai-api-surface.md`) | Chat offered |
| more than 128 tools | every id | 400 `array_above_max_length` (PROBE) | G16 only |

## Efforts of o3-pro and the codex ids

These ids sit outside the inventory groups above. Each is Responses only (DOCS `/models/<id>`: Chat Completions "Not supported"). The OpenRouter route reads the same level set from the measured row. The probe key's direct Responses calls to `gpt-5.1-codex` and `gpt-5.2-codex` at effort `low` answered 404 (`req_42e98c5681004644addee0524ae46a72`, `req_5a37860d7b434b9a9dee1cd811ce74b3`), and direct `o3-pro` was not probed, so every direct cell below is read from the tags named, never measured on the direct route.

| Id | Efforts (tag) | Default | Off | Ours | State |
| - | - | - | - | - | - |
| `o3-pro` | `low`, `medium`, `high` (PROBE through OpenRouter: `xhigh` answers 400 `Supported values are: 'low', 'medium', and 'high'`, `gen-1796754136-v7oXB6jcGMyfVAOZxfci`) | not stated | none | curated row `openaiRows` and the OpenRouter-measured row `packages/inference/src/capability/sources/measured/openrouter.ts`: `low`..`high`, `mandatory` | MATCH |
| `gpt-5.1-codex`, `gpt-5.1-codex-mini` | `low`, `medium`, `high`, mandatory (OpenRouter list). The SDK lists `none` as well (`sdk:1135`, `sdk:1160`) | `medium` (OpenRouter list) | none | curated row in `openaiRows`: `low`..`high`, `mandatory`, `defaultEffort: medium` | MATCH to the OpenRouter list. `none` is stated by the SDK only and is unprobed, so no row offers it. |
| `gpt-5.1-codex-max` | `low`..`xhigh`, mandatory (OpenRouter list). The SDK lists `none` as well (`sdk:2360`); the model page states no efforts | `medium` (OpenRouter list) | none | curated row in `openaiRows`: `low`..`xhigh`, `mandatory`, `defaultEffort: medium` | MATCH to the OpenRouter list. `none` is stated by the SDK only and is unprobed. |
| `gpt-5.2-codex` | `low`, `medium`, `high`, `xhigh` (DOCS `/models/gpt-5.2-codex`, SDK `sdk:2385`, OpenRouter list) | `medium` (OpenRouter list) | none | curated row `openaiRows` | MATCH |

The OpenRouter list is the models list read through `reports/inference-reasoning-audit/2026-12-08-verified.md`, finding C5. `o1-pro` has no row, because no route that the probe key reaches serves it.
