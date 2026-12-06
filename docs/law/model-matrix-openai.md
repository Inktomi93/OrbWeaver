---
kind: law
status: active
updated: 2026-12-06
---

# OpenAI model fact matrix — every current model, per route

One table per axis group for every model the direct OpenAI API lists that serves a chat, reasoning or embedding turn. Each cell names the vendor value, its source tag, and our resolved state on that route. The vendor-level surface (fields, errors, cache table, prices) lives in `docs/law/openai-api-surface.md`; this doc does not restate it. The probe request ids are in `docs/law/model-matrix-openai-2.md`.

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
| MISSING | No row states it, so `GENERATION_FLOOR` (`packages/contracts/src/inference/capability/generation.ts:531`) or the tools default applies |
| WRONG | A row states a different value |

A bare line number such as `:363` points into `packages/inference/src/capability/sources/curated/openai.ts`. The direct row offers two routes on one key, Chat (`/chat/completions`) and Responses (`/responses`) (`packages/contracts/src/inference/builtin-providers.ts:150-176`). The OpenRouter route reads the advertised tier from OpenRouter's own list plus every curated row spelled `(openai/)?`; the rows that carry `provider: "openai"` (the Chat tool strikes, `requiresReasoningOff`, samplers-at-`none`, turns, cache keys, prices) are direct only.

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
- Our curated rows still name `o1`, `o3-mini`, `o4-mini` and `gpt-4.1-nano` (`:12`, `:401-467`, `:559-594`). The vendor shut them down at `2026-10-23` (DOCS `/deprecations`) and LIST no longer carries them.
- The SDK table lists `gpt-5.6` (`sdk:762`), which LIST does not carry, and lacks `gpt-5.5-pro` and `chat-latest`.

## Context and output limits

Window, max input, max output. The GPT-5 class states input as window less output (`derive: ["input-limit"]`).

| Group | Vendor (tag) | Ours | State |
| - | - | - | - |
| G1-G7 | 1,050,000; 922,000; 128,000 (DOCS; `gpt-5.5` states no input cap) | `:521-539` | MATCH |
| G8 `gpt-5.4` | 1,050,000; none stated; 128,000 (DOCS) | `:521-539` | MATCH |
| G8 `-mini`, `-nano` | 400,000; 272,000; 128,000 (DOCS) | `:540-558` | MATCH |
| G9-G11, G14 | 400,000; 272,000; 128,000 (DOCS) | `:540-558` | MATCH |
| G12 | 200,000; none; 100,000 (DOCS) | `:559-576` | MATCH |
| G13 `gpt-5.4-pro`, `gpt-5.5-pro` | 1,050,000; none; 128,000 (DOCS) | no row | MISSING: floor 8,192 window and 4,096 output |
| G13 `gpt-5.2-pro` | 400,000; none; 128,000 (DOCS) | no row | MISSING |
| G13 `gpt-5-pro` | 400,000; none; 272,000 (DOCS) | no row | MISSING |
| G15 | 400,000; 272,000; 128,000 (DOCS) | no row | MISSING |
| G16 | `gpt-4.1*` 1,047,576; 32,768. `gpt-4o*` 128,000; 16,384 (DOCS) | `:577-612` | MATCH |
| G17 | the base model's limits (DOCS `/pricing`) | no row | MISSING |

- Responses `max_output_tokens` takes no value under 16 (`docs/law/openai-api-surface.md`, Probe). Every row states `min: 1`.
- No beta or header raises a limit on OpenAI.

## Input and output modalities

| Group | Input (tag) | Output | Ours | State |
| - | - | - | - | - |
| G1-G16 | text, image (DOCS); PDF file parts on both routes (DOCS `/guides/file-inputs`, PROBE `chat-pdf-file-gpt-6-luna`) | text | `:615-628` text, image | `file` MISSING |
| G15 | text, image (DOCS) | text | no row | MISSING: floor text only |
| G18 | text, audio (DOCS) | text, audio | no row | MISSING; out of chat scope until an audio turn exists |
| G19 | text, 8,192 tokens (DOCS) | vector | `packages/inference/src/capability/sources/curated/embedders.ts:55-92` for `-3-*` | MATCH; `ada-002` MISSING (width 1536, no `dimensions`, SDK `sdk:2623`) |

The SDK's Chat model takes `image/*` URLs only (`sdk:4001`); a PDF rides as data.

## Tools

Every current GPT id takes `auto`, `none`, `required` and a named function, `parallel_tool_calls` defaults `true` and `false` is honoured, and a request takes at most 128 tools (PROBE `chat-129-tools-gpt-6-luna`: 400 `array_above_max_length`, `param: tools`). The table holds the route cells that differ.

| Group | Chat (tag) | Responses (tag) | Ours, Chat | Ours, Responses | State |
| - | - | - | - | - | - |
| G1, G2 | none at any effort (DOCS, SDK `chatFunctionToolsWithReasoning: false`, PROBE `chat-tools-low-gpt-6.2-sol`) | yes with reasoning (PROBE) | `tools: null` `:380-388` | `:389-400` | MATCH |
| G3 | none: tools need effort `none` and `none` is refused (PROBE `chat-tools-low-gpt-6-astra`, `chat-tools-none-gpt-6-astra`) | yes (DOCS) | family `tools.parallel` `:200`, no strike | family | Chat WRONG |
| G4, G5 | only at effort `none` (DOCS, PROBE) | yes with reasoning (PROBE) | `requiresReasoningOff` `:362-370` | family | MATCH |
| G6, G7, G8 | only at effort `none`, the default effort included (PROBE `chat-tools-low-gpt-5.4-nano`, `-gpt-5.4-mini`, `-gpt-5.5`, `-gpt-5.6-luna`, `chat-tools-default-gpt-5.6-luna`; SDK `sdk:762-1028`) | yes with reasoning (PROBE `resp-tools-low-gpt-5.4-nano`) | family, no `requiresReasoningOff` | family | Chat MISSING |
| G9, G10, G11, G12 | yes with reasoning (PROBE `chat-tools-low-gpt-5.2`, `-gpt-5.1`, `-gpt-5-nano`) | yes | family | family | MATCH |
| G13, G14 | route refused (404) | yes (DOCS) | family offers Chat | family | Chat WRONG |
| G15 | yes, `required` honoured (PROBE `chat-tools-chat-latest`) | yes (DOCS) | no row | no row | MISSING |
| G16 | yes | yes | `:217-238`, `maxToolDefinitions: 128` `:231` | same | MATCH |
| G17 | route refused | yes (DOCS) | family offers Chat | family | Chat WRONG |

- `maxToolDefinitions` is stated only on G16 (`:231`). Every other group answers 400 past 128 tools and states no ceiling: MISSING.
- The Chat refusal reads `Function tools with reasoning_effort are not supported for <id> in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.` with `param: reasoning_effort`.
- On G6-G8 our Chat turn does not reach that 400. Our native shape sends the effort as the V4 `reasoning` option, never as `providerOptions.openai.reasoningEffort` (`packages/inference/src/backends/openai-compat/chat.ts:171-191`). The SDK then forces `reasoning_effort: "none"` on any turn with a function tool, with only a warning (`sdk:4018-4029`). The turn runs with thinking off while the plan records the user's effort, and the planner never offers the Responses route that carries both.
- On G1-G3 the same SDK line throws `UnsupportedFunctionalityError` before the send, because the model has no `none`.

## Structured output

| Group | Chat (tag) | Responses (tag) | Ours | State |
| - | - | - | - | - |
| G1-G14, G16 | `json_schema` strict and `json_object` (DOCS, PROBE `chat-json-object-low-gpt-6.2-sol`) | `text.format` `json_schema` and `json_object` (DOCS, PROBE `resp-schema-low-gpt-6.2-sol`) | `structured: ["schema"]`, `structuredLimitsFrom: "strict-compatible"` `:203-206` | `schema` MATCH; `json-object` MISSING |
| G15 | `json_schema` (DOCS) | same | no row | MISSING |

The schema subset and ceilings are the Structured Outputs subset in `docs/law/openai-api-surface.md`; `strict-compatible` carries them.

## Thinking

| Group | Efforts, Chat (tag) | Efforts, Responses (tag) | Default (DOCS) | Off | Ours | State |
| - | - | - | - | - | - | - |
| G1, G2, G3 | `low` to `xhigh` (PROBE error lists) | `low` to `max` (DOCS, PROBE `resp-tools-low-gpt-6-astra-validate`) | `medium` | none; `none` answers 400 | `low`..`max`, `mandatory` `:330-379` | levels per route below |
| G4, G5, G6 | `none` to `xhigh` (PROBE `chat-effort-max-gpt-6-luna`) | `none` to `max` (PROBE `resp-effort-max-gpt-6-luna`) | `medium` | `none` | `low`..`max`, off by `none` `:330-346` | levels per route below |
| G7 | `none` to `xhigh` (DOCS, PROBE) | same | `medium` | `none` | `:298-314` | MATCH |
| G8 | `none` to `xhigh` (DOCS, PROBE `resp-effort-max-gpt-5.4-nano`) | same | `none` | `none` | `:298-314` | MATCH; default MISSING |
| G9 | `none` to `xhigh` (DOCS, PROBE) | same | `none` | `none` | `:298-314` | MATCH; default MISSING |
| G10 | `none`, `low`..`high` (DOCS, PROBE) | same | `none` | `none` | `:281-297` | MATCH; default MISSING |
| G11 | `minimal`..`high` (DOCS, PROBE) | same | `medium` | none | `mandatory` `:263-280` | MATCH |
| G12 | `low`..`high` (SDK `sdk:2203`) | same | `medium` | none | `mandatory` `:401-418` | MATCH |
| G13 | route refused | `gpt-5.4-pro`, `gpt-5.2-pro` `medium`..`xhigh`; `gpt-5-pro` `high` only (DOCS, SDK `sdk:917`, `sdk:1055`, `sdk:1235`) | `medium`; `gpt-5-pro` `high` | none | no effort row: floor `mode: none` | MISSING |
| G14 | route refused | `low`..`xhigh` (DOCS) | not stated | none | `:298-329` | MATCH |
| G15 | `medium` only (PROBE `chat-effort-chat-latest`) | same (SDK on the older `-chat-latest` ids) | `medium` | none | no row | MISSING |
| G16 | none | none | | | no reasoning row | MATCH |
| G17 | route refused | base model's set (DOCS) | | | no row: floor | MISSING |

- `max` exists only on Responses for G1-G6. Chat answers 400 `unsupported_value` and lists `xhigh` as the top. Our wire sends `max` as `xhigh` on both routes, because the OpenAI row sets no `effortMaxLiteral` (`packages/inference/src/plan/reasoning.ts:514`). Chat is safe; Responses never receives `max`.
- Thinking text is hidden on both routes. Responses returns a summary on request and an `encrypted_content` item for replay; Chat carries neither (`docs/law/openai-api-surface.md`). Our `replay: "signed"` row `:468-495` names no api.
- A forced tool choice with thinking on is accepted on Responses: named and `required` on G5 and G1 (PROBE `resp-forced-named-low-gpt-6-luna`, `resp-forced-required-low-gpt-6-luna`, `resp-forced-named-low-gpt-6.2-sol`). On Chat the forced form follows the Tools table: allowed only where tools are allowed.

## Combinations

| Combination | Chat | Responses | Ours | State |
| - | - | - | - | - |
| tools + thinking | G1-G8 refuse (400 `param: reasoning_effort`); G9-G12 allow (PROBE) | every group allows (PROBE) | Chat strikes on G1, G2, G4, G5 only | G3 WRONG, G6-G8 MISSING (Tools table) |
| forced tool + thinking | as tools + thinking (PROBE `chat-forced-named-low-gpt-5.4-nano`) | allowed, named and `required` (PROBE) | no strike | MATCH where tools are allowed |
| structured + thinking | allowed (PROBE `chat-schema-low-gpt-6-luna`) | allowed (PROBE `resp-schema-low-gpt-6.2-sol`) | no strike | MATCH |
| structured + tools | allowed at effort `none` (PROBE `chat-schema-tools-none-gpt-6-luna`) | allowed (PROBE `resp-schema-tools-low-gpt-6-luna`) | no strike | MATCH |
| all three | refused where tools + thinking is refused (PROBE `chat-schema-tools-low-gpt-6-luna`) | allowed with a forced `required` choice (PROBE `resp-schema-tools-forced-low-gpt-6.2-sol`) | follows the tools cell | as tools + thinking |

Thinking is not stripped between tool calls on Responses when reasoning items are replayed; replay rules are in `docs/law/openai-api-surface.md`.

## Turn order and roles

| Group | Mid-history system | Same-role runs | Opens on assistant | Prefill | `developer` | Ours | State |
| - | - | - | - | - | - | - | - |
| G2, G3, G5-G12, G16 | yes | yes | yes | not reliable | yes | `SWEPT_TURNS` `:31-36`, `:243-251` | MATCH |
| G1 | yes, both routes (PROBE `chat-developer-and-mid-system-gpt-6.2-sol`, `resp-system-mid-gpt-6.2-sol`) | not probed | not probed | not probed | yes (PROBE) | not in `SWEPT_IDS` `:12` | MISSING: `TURNS_FLOOR` |
| G4 | not probed; G5 family behaviour | | | | | not in `SWEPT_IDS` | MISSING |
| G13, G14, G15, G17 | not probed | | | | | not swept | MISSING |

- A trailing assistant row continued on `gpt-6-luna` (PROBE `chat-prefill-gpt-6-luna`). The sweep behind `SWEPT_TURNS` found other ids restart, so `assistantPrefill: false` stays.
- Our native shape sends `systemMessageMode: "system"` (`packages/inference/src/backends/openai-compat/chat.ts:171-175`). Both routes accept `system` beside `developer` (PROBE).

## Samplers

| Group | Chat at reasoning on | Chat at effort `none` | Responses | Ours | State |
| - | - | - | - | - | - |
| G1, G2, G3 | `temperature` 400 `unsupported_value` (PROBE `chat-temp-low-gpt-6.2-sol`) | no `none` | `temperature` 400 `unsupported_parameter` (PROBE) | `sampling: {}` `:482` | MATCH |
| G4 | locked | `temperature`, `top_p` (PROBE `chat-temp-low-gpt-6.1-terra`, SDK `sdk:677`) | same | `sampling: {}` only | MISSING `offOnlySamplers` |
| G5 | locked; `seed` yes; `stop`, `frequency_penalty` 400 (PROBE) | `temperature`, `top_p`, `seed` yes; `stop`, `logit_bias` 400; `frequency_penalty`, `presence_penalty` answer 500 (PROBE) | `temperature` at `none` yes (PROBE `resp-temp-none-gpt-6-luna`) | `:498-517` `temperature`, `topP` off-only | MATCH; `seed` MISSING |
| G6 | locked | `temperature`, `top_p` (SDK `sdk:762-855`) | same | `sampling: {}` | MISSING `offOnlySamplers` |
| G7 | locked | `temperature`, `top_p` | same | `:498-517` | MATCH |
| G8 | locked; `stop` 400 at `none` (PROBE `chat-stop-none-gpt-5.4-nano`) | `temperature`, `top_p` (SDK), `frequency_penalty` yes (PROBE) | same | `gpt-5.4-mini` only `:500` | `gpt-5.4`, `gpt-5.4-nano` MISSING |
| G9, G10 | locked | `temperature`, `top_p` | same | `:498-517` | MATCH |
| G11, G12, G13, G14 | `temperature` default only (PROBE `chat-temp-gpt-5-nano-minimal`) | no `none` | same | `sampling: {}` | MATCH |
| G15 | `temperature` default only (PROBE `chat-schema-chat-latest`) | no `none` | same | no row: floor `sampling: {}` | MATCH |
| G16 | `temperature`, `top_p`, penalties, `seed`, `stop` (4), `logit_bias` | | same | `:217-238` | MATCH |

- Every reasoning id refuses `max_tokens` and takes `max_completion_tokens` (PROBE `chat-max-tokens-gpt-6-luna`); the route's `outputCapField` sends the second.
- `n: 2` answers 200 on `gpt-6-luna` (PROBE `chat-n2-gpt-6-luna`). We never send `n`.

## Caching

The per-generation cache behaviour, minimum and lifetimes are in the "Prompt caching" table of `docs/law/openai-api-surface.md`.

| Group | Vendor | Ours, Chat | Ours, Responses | State |
| - | - | - | - | - |
| G1-G6 | explicit breakpoints, 1,024 tokens, `30m` on Chat, `30m` or `12h` on Responses | `EXPLICIT_CACHE` `:20-29`, `:157-182` | no row | Responses MISSING |
| G7 | implicit, `24h` only | `:130-156` | no row | Responses MISSING |
| G8 `gpt-5.4`, G9-G12, G16 | implicit, `in_memory` or `24h` per the extended list | `:104-147` | no row | Responses MISSING |
| G8 `-mini`, `-nano` | implicit (DOCS cached-input price) | not in `NATIVE_IMPLICIT_CACHE_IDS` `:18` | no row | MISSING |
| G15 | implicit; usage omits `cache_write_tokens` | no row | no row | MISSING |

## Other refused fields

| Field | Groups | Answer (tag) | Ours |
| - | - | - | - |
| `reasoning_effort: "minimal"` | G4-G10 | 400 `unsupported_value` (PROBE `chat-effort-minimal-gpt-6-luna`) | not listed: MATCH |
| `reasoning_effort: "max"` on Chat | G1-G6 | 400 `unsupported_value` (PROBE) | clamped to `xhigh` on the wire |
| `reasoning_effort` other than `medium` | G15 | 400 (PROBE) | no row |
| `stop` | every reasoning id | 400 `unsupported_parameter` (PROBE) | not offered |
| any Chat request | G13, G14, G17 | 404 (PROBE `chat-effort-bogus-gpt-5.3-codex`; `docs/law/openai-api-surface.md`) | Chat offered |
| more than 128 tools | every id | 400 `array_above_max_length` (PROBE) | G16 only |
