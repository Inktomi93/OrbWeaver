---
kind: law
status: active
updated: 2026-12-06
---

# Google Gemini model matrix — per-model facts on each route

One row per current Gemini chat model, one table per axis group, with the vendor's value and what we resolve on each route. The vendor-level surface (fields, errors, prices) lives in `docs/law/google-gemini-api-surface.md`; this doc does not restate it.

## Routes, tags and the Ours column

| Route | What dials it | Rows that match it |
| - | - | - |
| Native | the shipped `google` provider row, `POST /v1beta/models/{id}:generateContent` through `@ai-sdk/google` | rows with no `provider` or with `provider: "google"` / `wire: "google-generative-ai"` |
| Compat | the shipped `google` row's second route, `POST /v1beta/openai/chat/completions`, reached by a `chat-completions` pin; a user's `custom-openai` row pointed at the same layer keeps the same facts | rows with no `provider`, or written once through `onCompat` in `curated/google.ts` for both `provider: "google"` + `api: "chat-completions"` and `provider: "custom-openai"`; a Gemma row needs the `models/` prefix only on `custom-openai`, since the built-in catalog stores bare ids |

The native route leads the row, so an `auto` connection sends native; the selector moves a turn to compat only when native cannot compose it whole. A later system row is not such a case today: native folds it as a witnessed drop, which route choice does not weigh. The compat route states `reasoning_effort` for effort and off, and `prefill: "native"`, so a continue on a model that takes no prefill is refused before the send on both routes.

OpenRouter and the other routers serve Gemini too; their matrix belongs to the router lanes.

| Tag | Source |
| - | - |
| SDK | `@ai-sdk/google` pinned in `pnpm-workspace.yaml`: its model catalog rows and `resolveUnlistedLanguageModelRow` for ids outside the catalog |
| DOCS | `https://aistudio.google.com/docs/...` pages, cited through `docs/law/google-gemini-api-surface.md` |
| LIST | live `GET /v1beta/models` |
| PROBE | live call with the operator key; small bodies, newest generation only |

Ours reads `packages/inference/src/capability/sources/curated/google.ts` (G below), `packages/inference/src/capability/sources/advertised/google.ts` (ADV) and `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` (FLOOR). Line numbers name the tree this matrix was built on.

- MATCH: we state the vendor's value.
- MISSING: no row states it, so the floor or an unrelated family row applies.
- WRONG: a row states a different value.

## Models in scope

Chat models a user can pick on the native route today. `Served by` is the response's `modelVersion` (PROBE).

| Id | Status | Served by | Note |
| - | - | - | - |
| `gemini-4-carbon` | current | itself | DOCS, LIST |
| `gemini-4-neon` | current | itself | DOCS, LIST |
| `gemini-4-hydrogen` | current | itself | the vendor's default general model, DOCS |
| `gemini-4-argon` | deprecated; routes to Carbon from `2026-12-15` | `404` for a new key, naming Carbon | DOCS, PROBE |
| `gemini-3.8-flash` | current | itself | DOCS, LIST |
| `gemini-3.7-flash` | alias, no shutdown | `gemini-3.8-flash` | DOCS, PROBE |
| `gemini-3.6-flash` | current | itself | DOCS, LIST |
| `gemini-3.5-flash` | alias, no shutdown | `gemini-3.6-flash` | DOCS, PROBE |
| `gemini-3.5-flash-lite` | current | itself | DOCS, LIST |
| `gemini-3.1-pro-preview`, `-customtools` | preview, no shutdown | itself | DOCS, LIST |
| `gemini-3.1-flash-lite` | shutdown `2027-05-07` | itself | DOCS, LIST |
| `gemini-3.1-flash-lite-preview` | docs list it shut down `2026-05-25`; still listed and served | `gemini-3.1-flash-lite` | DOCS, LIST, PROBE |
| `gemini-3-flash-preview` | preview, no shutdown | itself | DOCS, LIST |
| `gemini-flash-latest` | alias | `gemini-3.8-flash` | LIST, PROBE |
| `gemini-flash-lite-latest` | alias | `gemini-3.5-flash-lite` | LIST, PROBE |
| `gemini-pro-latest` | alias | `gemini-3.1-pro-preview` | LIST, PROBE |
| `gemini-2.5-pro`, `gemini-2.5-flash` | shutdown `2026-12-01`; docs route them to `gemini-3.8-flash` and `gemini-3.5-flash-lite` | `404` for a new key | DOCS, PROBE |
| `gemini-2.5-flash-lite` | no shutdown; access needs prior Gemini 2.5 use | `404` for a new key, naming `gemini-3.5-flash-lite` | DOCS, PROBE |
| `gemma-4-26b-a4b-it`, `gemma-4-31b-it` | current, free tier only | itself | DOCS, LIST, PROBE |
| `gemini-robotics-er-2-preview` | preview | not probed | DOCS, LIST |

Listed but not chat rows here: image models (`gemini-nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gemini-2.5-flash-image`, `nano-banana-pro-preview`), speech, Lyria, transcribe, Omni, Deep Research and Antigravity. G holds their own rows. `gemini-2.5-computer-use-preview-10-2025`, `gemini-3-pro-image-preview` and `gemini-3.1-flash-image-preview` are still listed but shut down per DOCS.

## Limits

Window is the list's `inputTokenLimit`; Gemini 4 states one unified input and output window. Max output is per request; Gemini 4 continues past it with `CONTINUATION` up to `1,048,576` (DOCS), which the SDK resends on its own.

| Model | Vendor window, max output | Ours native | Ours compat |
| - | - | - | - |
| `gemini-4-carbon`, `-argon` | `1,048,576` unified; `65,536` (DOCS "64K", PROBE `200` at `65,536`; LIST says `32,768`) | window MATCH from LIST via ADV:17; output WRONG `32,768` from LIST via ADV:18-20 | MISSING: FLOOR window `8,192`, output `4,096` |
| `gemini-4-neon`, `-hydrogen` | `1,048,576` unified; `65,536` (DOCS, LIST) | MATCH via ADV:17-20 | MISSING: FLOOR `8,192` / `4,096` |
| `gemini-3.8-flash` to `gemini-3-flash-preview`, `gemini-2.5-*` | `1,048,576` input; `65,536` (DOCS, LIST) | MATCH, G:224-240 | MATCH, G:224-240 |
| `gemini-3.1-pro-preview-customtools`, `gemini-3.1-flash-lite-preview` | as their base ids (LIST) | MATCH via ADV | MISSING: FLOOR; the G:226 pattern ends at the base id |
| `gemini-*-latest` | `1,048,576`; `65,536` (LIST) | MATCH via ADV | MISSING: FLOOR |
| `gemma-4-*` | `262,144`; `32,768` (LIST) | MATCH via ADV | MISSING: FLOOR |
| `gemini-robotics-er-2-preview` | `131,072`; `65,536` (LIST) | MATCH via ADV | MISSING: FLOOR |

- `window` is the total context, but G:230 states the input limit alone. No row states `maxInputTokens`, so the history fit reserves the reply inside the input limit on Gemini 3 and 2.5.

## Modalities

| Model | Vendor input | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, 2.5, aliases | text, image, video, audio, PDF (DOCS; PROBE: inline PDF and WAV `200` on Hydrogen and 3.1 Flash-Lite) | WRONG: text, image, video, G:56; audio and file absent | image MATCH; audio MISSING (PROBE: `input_audio` WAV `200`, tokens counted); file correctly absent (PROBE: a `file` part answers `400` "Invalid content part type: file") |
| `gemma-4-*` | text, image (PROBE: a PNG answered `Red`) | MISSING: FLOOR text only | MISSING: FLOOR text only |
| `gemini-robotics-er-2-preview` | text, image, video, audio (DOCS) | WRONG: text, image, video, G:56 | as native |

Output is text on every row here (DOCS); FLOOR and G agree.

## Tools

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, aliases | choice `AUTO`, `ANY`, `NONE`, `VALIDATED`; named through `allowedFunctionNames` with `ANY`; parallel calls always on, no switch; no declaration cap (DOCS; PROBE: 129 on Hydrogen, 600 on 3.1 Flash-Lite, `200`) | choices and parallel MATCH, G:596; cap WRONG: `maxToolDefinitions: 128`, G:61 refuses a turn the vendor serves | `auto`, `required`, named, `none` all held (PROBE); 129 tools `200` (PROBE). Choices MATCH by absence, G:83. Cap WRONG, G:61. `parallel_tool_calls: false` answers `200` and two calls still come back (PROBE): `parallelControl` MISSING, so we treat it as honoured |
| Gemini 2.5 | as above; structured beside tools refused (DOCS) | MATCH, G:596 | MATCH, G:83 |
| `gemma-4-*` | `AUTO` and `ANY` served natively; `auto` served on compat (PROBE) | MISSING: no tools cell, so the turn offers no tools. G:83 and G:596 match `gemini-` only | MISSING, as native |
| `gemini-robotics-er-2-preview` | function calling (DOCS) | MATCH, G:83 and G:596 | MATCH, G:83 |

A forced choice with thinking on is served on Gemini 4: `ANY` + `allowedFunctionNames` returned the named call after a thought part (PROBE). See "Combinations".

## Structured output

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, aliases, Gemini 2.5 | native `responseJsonSchema` with the keyword set in the surface doc; unsupported keywords ignored (DOCS). Compat `json_schema` strict and `json_object` both `200` with valid JSON (PROBE) | `["schema"]` MATCH, G:83; provider `structuredMode: "gemini-schema"` | `["schema"]` MATCH, G:83; `json-object` MISSING |
| `gemma-4-*` | `responseJsonSchema` honoured (PROBE) | MISSING: no structured cell | MISSING |
| `gemini-robotics-er-2-preview` | structured outputs (DOCS) | MATCH, G:83 | MATCH, G:83 |

## Thinking

Levels are `thinkingLevel` natively and `reasoning_effort` on compat. Native returns thought summaries only with `includeThoughts: true`; compat returns no reasoning text by default (PROBE: no `reasoning_content` on any compat reply). Replay: a signed `functionCall` in the current turn must keep its `thoughtSignature` or the call answers `400` (DOCS, PROBE).

| Model | Vendor levels (default), off | Ours native | Ours compat |
| - | - | - | - |
| `gemini-4-carbon`, `-argon` | `low`, `medium`, `high` (`medium`); no off; `XHIGH` and `MINIMAL` answer `400` (DOCS, PROBE on both routes) | MATCH, G:398 | MATCH, G:338. Compat `minimal` answers `400` (PROBE) although the docs map it to `low`; we never list it |
| `gemini-4-neon`, `-hydrogen` | plus `xhigh` (`high`); no off; `reasoning_effort: "none"` answers `200` and still thinks (PROBE) | MATCH, G:408 | MATCH, G:348 |
| `gemini-3.8-flash`, `gemini-3.7-flash` | `low`, `medium`, `high` (`medium`); no off; `minimal` answers `400` (DOCS, PROBE compat) | levels MATCH, G:464; `defaultEffort` MISSING | levels MATCH, G:464; `defaultEffort` MISSING |
| `gemini-3.6-flash`, `gemini-3.5-flash` | `minimal` to `high` (`medium`); no full off (DOCS) | MATCH, G:390; `defaultEffort` MISSING | MATCH, G:309 |
| `gemini-3.5-flash-lite` | `minimal` to `high` (`minimal`) (DOCS) | MATCH, G:390; `defaultEffort` MISSING | MATCH, G:309 |
| `gemini-3.1-pro-preview`, `-customtools` | `low`, `medium`, `high` (`high`) (DOCS) | MATCH, G:464 | MATCH, G:464 |
| `gemini-3.1-flash-lite`, `-preview`, `gemini-3-flash-preview` | `minimal` to `high` (`minimal`; `high` on 3 Flash) (DOCS) | MATCH, G:390 | MATCH, G:309 |
| `gemini-2.5-flash-lite` | budget `512` to `24,576`, off by default, `0` is off (DOCS) | MATCH, G:92 and G:547-553; `defaultEnabled: false` MISSING | effort `minimal` to `high` MATCH, G:309; an off turn sends `reasoning_effort: "none"` (not probed: the id answers `404` here) |
| `gemini-2.5-pro`, `gemini-2.5-flash` | budget; Pro cannot turn off (DOCS) | MATCH, G:92, G:385, G:540-562 | MATCH, G:309, G:321 |
| `gemini-flash-latest`, `-lite-latest`, `gemini-pro-latest` | as the served model. With no config the Flash and Pro aliases thought and the Flash-Lite alias did not (PROBE: `thoughtsTokenCount`); a `16`-token cap ended both thinking replies at `MAX_TOKENS` | MISSING: no reasoning row matches; G:58 states `mode: "none"`, ADV:22-24 adds `enabled` only, so no level is ever sent | MISSING: G:302 needs `gemini-2.5` or `gemini-3` |
| `gemma-4-*` | thinks by default; takes `thinkingLevel` (PROBE: `HIGH` spent more thought tokens than the default); `thinkingBudget` answers `400` "Thinking budget is not supported for this model"; compat puts the thought into `content` as a `<thought>` text (PROBE) | MISSING: no row; FLOOR `mode: "none"` | MISSING; the leaked `<thought>` text reaches the reply |
| `gemini-robotics-er-2-preview` | `thinking: true` (LIST) | MISSING: G:58 `mode: "none"` | MISSING |

## Combinations

Two axes on one turn. Native rows are the raw API; the Ours column says what our send path does with it.

| Combination | Native vendor | Compat vendor | Ours |
| - | - | - | - |
| Forced tool + thinking | served on Gemini 4: `ANY` with a named function returned that call after a thought part (PROBE). Thinking is not stripped between tool steps; the signature rides the first call of each step (DOCS) | `required` and a named choice at `reasoning_effort: "low"` both served on Hydrogen (PROBE) | MATCH: no row sets `requiresReasoningOff` |
| Structured + thinking | served: Hydrogen returned a thought part and schema JSON (PROBE) | served: `json_schema` strict at `low` (PROBE) | MATCH |
| Structured + tools, auto choice | served on Gemini 4 and 3 (PROBE: Hydrogen, 3.1 Flash-Lite and 3.5 Flash-Lite `200`; Flash-Lite chose a call over the schema); refused on Gemini 2.5 (DOCS) | served on Hydrogen (PROBE) | native MATCH: the SDK sends both where its catalog row lists `with-response-schema`, and swaps the schema for a synthetic `json` tool on 2.5. Compat: no cell states it |
| Structured + forced tools | `400` "Forced function calling (ANY mode) with a response mime type: 'application/json' is unsupported" on Hydrogen and 3.1 Flash-Lite (PROBE). `VALIDATED` with a schema is served (PROBE) | the same `400` for `required` beside `json_schema` (PROBE) | native MATCH: the SDK replaces the schema with a forced synthetic `json` tool before the send. Compat MISSING: `packages/inference/src/plan/structured.ts:253` keeps the caller's forced choice beside the `response-format` vehicle and no cell refuses it |
| All three | as structured + forced tools; thinking changes nothing (PROBE) | as structured + forced tools | as above |

## Turns and roles

| Fact | Native vendor | Compat vendor | Ours |
| - | - | - | - |
| System row mid-history | no system role in `contents`; the SDK throws on a system message after the first turn (SDK) | lifted into the instruction and obeyed (PROBE: a mid-history system row on Hydrogen made the reply `PURPLE`) | native MATCH, G:74 `false`; compat WRONG: G:74 states `false` on every route |
| Developer role | none | accepted and obeyed (PROBE) | no cell exists |
| First turn from the model | served (PROBE: Hydrogen `200`) | served (PROBE) | no cell exists |
| Consecutive same-role rows | served (PROBE, surface doc) | served | `roleHandlingFloor` MISSING: FLOOR `strict` |
| Trailing model turn (prefill) | `400` "Requests ending with a model turn are not supported." on Gemini 4, 3.8, 3.7, 3.6, 3.5 (served by 3.6) and 3.5 Flash-Lite; continued on 3.1 Flash-Lite and 3 Flash Preview (PROBE) | the same split (PROBE: Hydrogen `400`) | 3.1 Flash-Lite and 3 Flash Preview MATCH, G:511; 3.8, 3.7, 3.6 and 3.5 Flash-Lite MATCH, G:520; `gemini-3.5-flash` WRONG `true`, G:511; Gemini 4 MISSING (FLOOR `false` holds the right value) |
| Prefill on other ids | `gemini-3.1-pro-preview` not probed; Gemma continued natively but the continuation ran into raw thought text (PROBE) | not probed | MISSING: FLOOR `false` |

## Samplers

| Model | Native vendor | Compat vendor | Ours native | Ours compat |
| - | - | - | - | - |
| Gemini 4, 3.6 and newer (aliases included) | `temperature`, `topP`, `topK` accepted and ignored (DOCS, PROBE in the surface doc); penalties `400` "Penalty is not enabled for this model" (PROBE); `stopSequences` at most `5` (PROBE: six answer `400`) | `temperature` above `2` answers `400` (PROBE); `seed` and `frequency_penalty` answer `400` "Unknown name" (PROBE); `top_k` refused (G:434 cite) | samplers WRONG (stated, ignored), G:57; Gemini 3.x penalties WRONG, G:424-425, but the SDK drops them for every id in its catalog; stop cap MATCH, G:59 | `seed` WRONG, G:437 and G:450; Gemini 3.x `frequencyPenalty` and `presencePenalty` WRONG, G:452-453; stop cap MATCH, G:59 |
| `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview-customtools` | penalties `400` (PROBE on 3.1 Flash-Lite); samplers honoured on 3.1 Flash-Lite (PROBE in the surface doc) | as above; `presence_penalty` `400` "Penalty is not enabled" (PROBE) | penalties WRONG, G:424-425: the SDK has no catalog row for 3.1 Flash-Lite and lists penalties for customtools, so it forwards them and the vendor answers `400` | as above |
| `gemma-4-*` | `presencePenalty` `400` (PROBE) | not probed | MATCH: no penalties stated; `temperature` up to `2` from LIST via ADV:14 | MISSING: FLOOR states none |

## Caching

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4 | implicit only, `4,096`-token minimum, best-effort TTL up to `24` h; no `createCachedContent` (DOCS, LIST; PROBE hits on Hydrogen) | MISSING: G:37-49 omits `gemini-4` | MISSING |
| Gemini 3.x and 2.5 | implicit on; minimum `4,096` on 3.8, 3.6 and 3.1 Pro, none stated on the rest; explicit `cachedContents` served (DOCS, LIST) | implicit MATCH, G:43; explicit `false` MATCH (owner-parked); the minimum is the floor value `4,096`, `CACHE_MIN_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` | MISSING: G:37-49 matches `provider: "google"` only |
| Aliases, `gemini-3.1-flash-lite-preview`, `-customtools`, Gemma | implicit on per the served model (DOCS) | MISSING: G:39 lists base ids only | MISSING |

## Request fields that answer 400

Each is PROBE unless tagged. The Ours column says whether we can send it.

| Field | Where | Ours |
| - | - | - |
| `presencePenalty`, `frequencyPenalty` | every Gemini and Gemma model probed, native and compat | sent on native for 3.1 Flash-Lite and customtools; sent on compat for every Gemini 3 id |
| `seed`, `frequency_penalty` | compat ("Unknown name") | sent, G:437 and G:450 |
| `thinkingLevel: MINIMAL` | Gemini 4, 3.8 (native and compat) | never sent: no row lists it |
| `thinkingLevel: XHIGH` | Carbon and every Gemini 3 | never sent |
| `thinkingBudget` | Gemma 4; Gemini 4 beside `thinkingLevel` | never sent: Gemma has no reasoning row |
| Trailing model turn | Gemini 4, 3.5 and newer Flash | sent on `gemini-3.5-flash`, G:511 |
| Forced tool beside a JSON schema | Gemini 4 and 3, both routes | compat only, `packages/inference/src/plan/structured.ts:253` |
| `stopSequences` past `5` | both routes | clipped, G:59 |
| `file` content part | compat | never sent: compat lists no `file` input |
| Replayed `functionCall` without its signature | Gemini 4 and 3 | kept from the stream (surface doc) |
| `serviceTier: "FLEX"` upper-case | native | not placed |
| `candidateCount` | Gemini 3 and 4 (DOCS) | never sent |
