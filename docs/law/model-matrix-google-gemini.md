---
kind: law
status: active
updated: 2026-12-07
---

# Google Gemini model matrix — per-model facts on each route

One row per current Gemini chat model, one table per axis group, with the vendor's value and what we resolve on each route. The vendor-level surface (fields, errors, prices) lives in `docs/law/google-gemini-api-surface.md`; this doc does not restate it. Our cells report the rows under `packages/inference/src/capability/sources/`. Those rows are the truth, and no checker compares this doc with them.

## Routes, tags and the Ours column

| Route | What dials it | Rows that match it |
| - | - | - |
| Native | the shipped `google` provider row, `POST /v1beta/models/{id}:generateContent` through `@ai-sdk/google` | rows with no `provider` or with `provider: "google"` / `wire: "google-generative-ai"` |
| Compat | the shipped `google` row's second route, `POST /v1beta/openai/chat/completions`, reached by a `chat-completions` pin; a user's `custom-openai` row pointed at the same layer keeps the same facts | rows with no `provider`, or written once through `onCompat` in `packages/inference/src/capability/sources/curated/google.ts` for both `provider: "google"` + `api: "chat-completions"` and `provider: "custom-openai"`; a Gemma row needs the `models/` prefix only on `custom-openai`, since the built-in catalog stores bare ids |

The native route leads the row, so an `auto` connection sends native; the selector moves a turn to compat only when native cannot compose it whole. A later system row is not such a case today: native folds it as a witnessed drop, which route choice does not weigh. The compat route states `reasoning_effort` for effort and off, and `prefill: "native"`, so a continue on a model that takes no prefill is refused before the send on both routes.

OpenRouter and the other routers serve Gemini too; their matrix belongs to the router lanes.

| Tag | Source |
| - | - |
| SDK | `@ai-sdk/google` pinned in `pnpm-workspace.yaml`: its model catalog rows and `resolveUnlistedLanguageModelRow` for ids outside the catalog |
| DOCS | `https://aistudio.google.com/docs/...` pages, cited through `docs/law/google-gemini-api-surface.md` |
| LIST | live `GET /v1beta/models` |
| PROBE | live call with the operator key; small bodies, newest generation only |

Ours reads `googleRows` in `packages/inference/src/capability/sources/curated/google.ts` (G below), `advertisedFromGoogle` in `packages/inference/src/capability/sources/advertised/google.ts` (ADV) and `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` (FLOOR). The advertised tier outranks the curated tier in the fold (`FOLD_ORDER` in `packages/inference/src/capability/synthesize.ts` over `EVIDENCE_TIERS` in `packages/contracts/src/inference/evidence.ts`). A cite names an entry by the leaf it states and the head of its `match.model`; "Row cites" maps each cite to its entry.

- MATCH: we state the vendor's value.
- MISSING: no row states it, so the floor or an unrelated family row applies.
- WRONG: a row states a different value.

## Row cites

Each cite is an entry of `googleRows`, found by its `match.model` head and the leaf it states. A cite for a compat entry names the entry `onCompat` writes for both compat scopes. An entry with no `wire` holds on every route.

| Cite | Entry |
| - | - |
| `G.family` | every route, `gemini-(?!embedding)`: `input` text, image and video; `sampling`; `reasoning.mode: "none"`; `maxStopSequences`; the evidence cite names the absent tool ceiling |
| `G.cacheNative`, `G.cacheCompat` | `providerImplicitPromptCache` and `explicitPromptCache` for the `implicitCacheText` models of `packages/inference/src/capability/sources/models/google.ts`, the Gemini 4 line and Gemma 4, on the native wire and on the compat scopes |
| `G.inputNative`, `G.inputCompat` | `input` with audio, and with `file` on the native wire only, for `gemini-(?!embedding)(?!.*(image\|nano-banana\|transcribe\|tts\|live\|computer-use))` |
| `G.systemAll`, `G.systemCompat` | `midConversationSystem` and `historySystemRows`: `false` on every route, then `true` on the compat scopes |
| `G.toolsAll` | every route, `gemini-(?!embedding)(?!.*(image\|nano-banana\|transcribe\|tts\|live))`: `tools.parallel` and `output.structured: ["schema"]` |
| `G.toolsNative` | native wire, same pattern: `parallel`, `requiredChoice`, `namedChoice`, `noneChoice`, `parallelControl: false` |
| `G.toolsCompat` | compat scopes, same pattern: `parallelControl: false`, `forcedChoiceWithNativeFormat: false`, `structured` with `json-object` |
| `G.budget` | every route, `gemini-2[-.]5(?!.*(transcribe\|tts\|live))`: `reasoning.mode: "budget"`, `budgetRange` 1024 to 24576, signed replay |
| `G.levels` | every route, `gemini-3(?!.*(transcribe\|tts\|live))`: `reasoning.mode: "effort"`, levels low and high, signed replay; later rows refine each id |
| `G.levelsFull` | every route, `gemini-(3[-.][56]-flash\|3[-.]5-flash-lite\|3[-.]1-flash-lite(-preview)?\|3-flash-preview)`: effort levels `minimal` to `high`, so a route that lists no levels takes them as the vendor does |
| `G.hideThoughts` | native wire, `gemini-(2[-.]5\|3\|4)(?!.*(image\|transcribe\|tts\|live))`: `displayModes: ["omitted"]`, spelled `includeThoughts: false` |
| `G.budgetRange` | native wire, `gemini-2[-.]5-flash`, `-flash-lite` and `-pro`: `budgetRange` |
| `G.mandatory` | every route, `gemini-(3[-.]\|2[-.]5-pro)(?!.*-image)`: `reasoning.mandatory` |
| `G.window` | every route, `gemini-(3[-.][5-8]-flash\|3[-.]5-flash-lite\|3[-.]1-flash-lite(-preview)?\|3[-.]1-pro-preview(-customtools)?\|3-flash-preview\|2[-.]5-(flash\|flash-lite\|pro)\|(flash\|flash-lite\|pro)-latest)`: `context.window`, `maxInputTokens` and `output.maxTokens` |
| `G.gemini4Window`, `G.roboticsWindow`, `G.gemmaWindow` | `context` and `output.maxTokens` for `gemini-4-(carbon\|neon\|hydrogen\|argon)`, `gemini-robotics-er-2`, and Gemma on the compat scopes |
| `G.gemini3Native` | native wire, `gemini-3(?!.*-image)`: effort levels `minimal` to `high`, signed replay |
| `G.gemini4Native` | native wire, `gemini-4`: effort levels `low` to `high`, default `medium`, `mandatory`; then `gemini-4-(neon\|hydrogen)` adds `xhigh` with default `high` |
| `G.compatEffort` | compat scopes, `gemini-(2[-.]5\|3)(?!.*-image)`: effort levels `minimal` to `high` |
| `G.compatMandatory` | compat scopes, `gemini-(3[-.]\|2[-.]5-pro)(?!.*-image)`: `reasoning.mandatory` |
| `G.gemini4Compat` | compat scopes, `gemini-4`: the `G.gemini4Native` levels and defaults, replay `none` |
| `G.levels` | every route, `gemini-(3[-.]7-flash\|3[-.]8-flash\|3[-.]1-pro-preview(-customtools)?)`: effort levels `low`, `medium`, `high` |
| `G.defaultEffort` | every route: `defaultEffort` `medium` for 3.5 to 3.8 Flash and `gemini-flash-latest`, `minimal` for the Flash-Lite ids, `high` for 3.1 Pro Preview, 3 Flash Preview and `gemini-pro-latest`; `defaultEnabled: false` for `gemini-2.5-flash-lite` |
| `G.latest` | every route, the `-latest` aliases: effort levels, `mandatory`, and the `low` to `high` levels of the Flash and Pro aliases; signed replay on the native wire |
| `G.roboticsReasoning` | `gemini-robotics-er-2`: `input` with audio and effort levels on every route, signed replay on the native wire |
| `G.gemmaNative`, `G.gemmaCompat` | `gemma-4`: `input` text and image, the tools cell, effort levels `minimal` and `high`; native adds `structured` and signed replay, compat adds the `<thought>` `inlineTags` and `forcedChoiceWithNativeFormat: false` |
| `G.prefillContinues`, `G.prefillRefused` | every route: `assistantPrefill: true` for 3 Flash Preview and 3.1 Flash-Lite, `false` for 3.5 to 3.8 Flash, 3.5 Flash-Lite, Gemini 4 and the flash `-latest` aliases |
| `G.samplersGemini3` | every route, `gemini-3(?!.*-image)`: the sampler set with both penalties |
| `G.samplersNative3` | native wire, `gemini-3(?!.*-image)`: the same set with no penalties |
| `G.samplersCompat` | compat scopes: temperature, `topP` and stop for every Gemini id; the same for Gemini 3; stop alone for Gemini 4, 3.5 to 3.8 Flash and `gemini-flash-latest` |
| `G.samplersIgnored` | every route, Gemini 4, 3.5 to 3.8 Flash and `gemini-flash-latest`: `seed` and `stop` only |
| `G.samplersUnsent` | native wire, the ids `@ai-sdk/google` marks Vertex-only for penalties and every `gemini-2.5` id: `unsentSamplers` names both penalties, so a connection that declares them keeps a turn that states one on the compat route, and a pinned native turn names the drop. Test: `tests/inference/route/google-penalty-carriage.int.test.ts` |
| `G.gemmaSamplersNative`, `G.gemmaSamplersCompat` | `gemma-4`: temperature `0` to `2`, `topP`, `topK` `0` to `1000`, `seed` and stop on the native wire; temperature, `topP`, stop and `structured: ["schema"]` on the compat scopes |
| `G.roleFloorNative`, `G.roleFloorCompat` | `gemini-(?!embedding)`: `roleHandlingFloor` `semi-strict` on the native wire, `none` on the compat scopes |
| `G.prefillPro` | native wire, `gemini-3.1-pro-preview` and its `-customtools` id: `assistantPrefill: true` |
| `ADV.limits` | `advertisedFromGoogle`: `context.window` from `contextLength` and `output.maxTokens` from `maxCompletionTokens` |
| `ADV.sampling` | `advertisedFromGoogle`: `temperature` bounded by the list's `maxTemperature`, only where a curated row states `temperature` |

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
| `gemini-4-carbon`, `-argon` | `1,048,576` unified; `65,536` (DOCS "64K", PROBE `200` at `65,536`; LIST says `32,768`) | window MATCH from LIST via `ADV.limits`; Carbon output MATCH `65,536` from the measured Carbon row in `packages/inference/src/capability/sources/measured/google.ts`; Argon output `32,768` from LIST, unprobeable: Google no longer serves Argon, so no call reaches it | MATCH: window and `65,536` output, `G.gemini4Window` |
| `gemini-4-neon`, `-hydrogen` | `1,048,576` unified; `65,536` (DOCS, LIST) | MATCH via `ADV.limits` | MATCH, `G.gemini4Window` |
| `gemini-3.8-flash` to `gemini-3-flash-preview`, `gemini-2.5-*` | `1,048,576` input; `65,536` (DOCS, LIST) | MATCH, `G.window` | MATCH, `G.window` |
| `gemini-3.1-pro-preview-customtools`, `gemini-3.1-flash-lite-preview` | as their base ids (LIST) | MATCH via `ADV.limits` | MATCH, `G.window`: its pattern names both ids |
| `gemini-*-latest` | `1,048,576`; `65,536` (LIST) | MATCH via `ADV.limits` | MATCH, `G.window` |
| `gemma-4-*` | `262,144`; `32,768` (LIST) | MATCH via `ADV.limits` | MATCH, `G.gemmaWindow` |
| `gemini-robotics-er-2-preview` | `131,072`; `65,536` (LIST) | MATCH via `ADV.limits` | MATCH, `G.roboticsWindow` |

- The vendor states the input limit and no total. `G.window`, `G.roboticsWindow` and `G.gemmaWindow` state `maxInputTokens` beside `window`, so the history fit takes no reply room out of the input limit. `G.gemini4Window` states `window` alone.

## Modalities

| Model | Vendor input | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, 2.5, aliases | text, image, video, audio, PDF (DOCS; PROBE: inline PDF and WAV `200` on Hydrogen and 3.1 Flash-Lite) | MATCH, `G.inputNative`: text, image, video, audio and file | MATCH, `G.inputCompat`: text, image, video and audio (PROBE: `input_audio` WAV `200`, tokens counted); file correctly absent (PROBE: a `file` part answers `400` "Invalid content part type: file") |
| `gemma-4-*` | text, image (PROBE: a PNG answered `Red`) | MATCH, `G.gemmaNative` | MATCH, `G.gemmaCompat` |
| `gemini-robotics-er-2-preview` | text, image, video, audio (DOCS) | MATCH, `G.roboticsReasoning` | MATCH, `G.roboticsReasoning` |

Output is text on every row here (DOCS); FLOOR and G agree.

## Tools

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, aliases | choice `AUTO`, `ANY`, `NONE`, `VALIDATED`; named through `allowedFunctionNames` with `ANY`; parallel calls always on, no switch; no declaration cap (DOCS; PROBE: 129 on Hydrogen, 600 on 3.1 Flash-Lite, `200`) | choices and parallel MATCH, `G.toolsNative`; no cap stated, which matches the vendor (`G.family`) | `auto`, `required`, named, `none` all held (PROBE); 129 tools `200` (PROBE). Choices MATCH by absence, `G.toolsAll`. No cap stated, MATCH. `parallel_tool_calls: false` answers `200` and two calls still come back (PROBE): `parallelControl: false` MATCH, `G.toolsCompat` |
| Gemini 2.5 | as above; structured beside tools refused (DOCS) | MATCH, `G.toolsNative` | MATCH, `G.toolsAll` |
| `gemma-4-*` | `AUTO` and `ANY` served natively; `auto` served on compat (PROBE) | MATCH, `G.gemmaNative`: the choices, no parallel switch | MATCH, `G.gemmaCompat`: parallel calls, no parallel switch |
| `gemini-robotics-er-2-preview` | function calling (DOCS) | MATCH, `G.toolsAll` and `G.toolsNative` | MATCH, `G.toolsAll` |

A forced choice with thinking on is served on Gemini 4: `ANY` + `allowedFunctionNames` returned the named call after a thought part (PROBE). See "Combinations".

## Structured output

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4, 3.x, aliases, Gemini 2.5 | native `responseJsonSchema` with the keyword set in the surface doc; unsupported keywords ignored (DOCS). Compat `json_schema` strict and `json_object` both `200` with valid JSON (PROBE) | `["schema"]` MATCH, `G.toolsAll`; provider `structuredMode: "gemini-schema"` | `["schema", "json-object"]` MATCH, `G.toolsCompat` |
| `gemma-4-*` | `responseJsonSchema` honoured (PROBE); compat `json_schema` honoured (PROBE `gm-compat-schema`) | `["schema"]` MATCH, `G.gemmaNative` | `["schema"]` MATCH, `G.gemmaSamplersCompat` |
| `gemini-robotics-er-2-preview` | structured outputs (DOCS) | MATCH, `G.toolsAll` | MATCH, `G.toolsAll` and `G.toolsCompat` |

## Thinking

Levels are `thinkingLevel` natively and `reasoning_effort` on compat. Native returns thought summaries only with `includeThoughts: true`; compat returns no reasoning text by default (PROBE: no `reasoning_content` on any compat reply). Replay: a signed `functionCall` in the current turn must keep its `thoughtSignature` or the call answers `400` (DOCS, PROBE).

| Model | Vendor levels (default), off | Ours native | Ours compat |
| - | - | - | - |
| `gemini-4-carbon`, `-argon` | `low`, `medium`, `high` (`medium`); no off; `XHIGH` and `MINIMAL` answer `400` (DOCS, PROBE on both routes) | MATCH, `G.gemini4Native` | MATCH, `G.gemini4Compat`. Compat `minimal` answers `400` (PROBE) although the docs map it to `low`; we never list it |
| `gemini-4-neon`, `-hydrogen` | plus `xhigh` (`high`); no off; `reasoning_effort: "none"` answers `200` and still thinks (PROBE) | MATCH, `G.gemini4Native` | MATCH, `G.gemini4Compat` |
| `gemini-3.8-flash`, `gemini-3.7-flash` | `low`, `medium`, `high` (`medium`); no off; `minimal` answers `400` (DOCS, PROBE compat) | levels MATCH, `G.levels`; `defaultEffort` MATCH, `G.defaultEffort` | levels MATCH, `G.levels`; `defaultEffort` MATCH, `G.defaultEffort` |
| `gemini-3.6-flash`, `gemini-3.5-flash` | `minimal` to `high` (`medium`); no full off (DOCS) | MATCH, `G.gemini3Native`; `defaultEffort` MATCH, `G.defaultEffort` | MATCH, `G.compatEffort`; `defaultEffort` MATCH, `G.defaultEffort` |
| `gemini-3.5-flash-lite` | `minimal` to `high` (`minimal`) (DOCS) | MATCH, `G.gemini3Native`; `defaultEffort` MATCH, `G.defaultEffort` | MATCH, `G.compatEffort`; `defaultEffort` MATCH, `G.defaultEffort` |
| `gemini-3.1-pro-preview`, `-customtools` | `low`, `medium`, `high` (`high`) (DOCS) | MATCH, `G.levels` and `G.defaultEffort` | MATCH, `G.levels` and `G.defaultEffort` |
| `gemini-3.1-flash-lite`, `-preview`, `gemini-3-flash-preview` | `minimal` to `high` (`minimal`; `high` on 3 Flash) (DOCS) | MATCH, `G.gemini3Native` and `G.defaultEffort` | MATCH, `G.compatEffort` and `G.defaultEffort` |
| `gemini-2.5-flash-lite` | budget `512` to `24,576`, off by default, `0` is off (DOCS) | MATCH, `G.budget` and `G.budgetRange`; `defaultEnabled: false` MATCH, `G.defaultEffort` | effort `minimal` to `high` MATCH, `G.compatEffort`; an off turn sends `reasoning_effort: "none"` (not probed: the id answers `404` here) |
| `gemini-2.5-pro`, `gemini-2.5-flash` | budget; Pro cannot turn off (DOCS) | MATCH, `G.budget`, `G.mandatory` and `G.budgetRange` | MATCH, `G.compatEffort` and `G.compatMandatory` |
| `gemini-flash-latest`, `-lite-latest`, `gemini-pro-latest` | as the served model. With no config the Flash and Pro aliases thought and the Flash-Lite alias did not (PROBE: `thoughtsTokenCount`); a `16`-token cap ended both thinking replies at `MAX_TOKENS` | MATCH, `G.latest`: effort levels, `mandatory`, signed replay; `G.defaultEffort` names the default level | MATCH, `G.latest`; replay `none` |
| `gemma-4-*` | thinks by default; takes `thinkingLevel` (PROBE: `HIGH` spent more thought tokens than the default); `thinkingBudget` answers `400` "Thinking budget is not supported for this model"; compat puts the thought into `content` as a `<thought>` text (PROBE) | MATCH, `G.gemmaNative`: levels `minimal` and `high`, default `high`, signed replay | MATCH, `G.gemmaCompat`: the `<thought>` `inlineTags` split the thought from the reply |
| `gemini-robotics-er-2-preview` | `thinking: true` (LIST) | MATCH, `G.roboticsReasoning` | MATCH, `G.roboticsReasoning` |

## Combinations

Two axes on one turn. Native rows are the raw API; the Ours column says what our send path does with it.

| Combination | Native vendor | Compat vendor | Ours |
| - | - | - | - |
| Forced tool + thinking | served on Gemini 4: `ANY` with a named function returned that call after a thought part (PROBE). Thinking is not stripped between tool steps; the signature rides the first call of each step (DOCS) | `required` and a named choice at `reasoning_effort: "low"` both served on Hydrogen (PROBE) | MATCH: no row sets `requiresReasoningOff` |
| Structured + thinking | served: Hydrogen returned a thought part and schema JSON (PROBE) | served: `json_schema` strict at `low` (PROBE) | MATCH |
| Structured + tools, auto choice | served on Gemini 4 and 3 (PROBE: Hydrogen, 3.1 Flash-Lite and 3.5 Flash-Lite `200`; Flash-Lite chose a call over the schema); refused on Gemini 2.5 (DOCS) | served on Hydrogen (PROBE) | native MATCH: the SDK sends both where its catalog row lists `with-response-schema`, and swaps the schema for a synthetic `json` tool on 2.5. Compat: no cell states it |
| Structured + forced tools | `400` "Forced function calling (ANY mode) with a response mime type: 'application/json' is unsupported" on Hydrogen and 3.1 Flash-Lite (PROBE). `VALIDATED` with a schema is served (PROBE) | the same `400` for `required` beside `json_schema` (PROBE) | native MATCH: the SDK replaces the schema with a forced synthetic `json` tool before the send. Compat MATCH: `G.toolsCompat` states `forcedChoiceWithNativeFormat: false`, so the conflict row `forced-choice-beside-native-format` in `CONFLICT_TABLE` (`packages/inference/src/plan/compose.ts`) rides the tools under `auto` |
| All three | as structured + forced tools; thinking changes nothing (PROBE) | as structured + forced tools | as above |

## Turns and roles

| Fact | Native vendor | Compat vendor | Ours |
| - | - | - | - |
| System row mid-history | no system role in `contents`; the SDK throws on a system message after the first turn (SDK) | lifted into the instruction and obeyed (PROBE: a mid-history system row on Hydrogen made the reply `PURPLE`) | native MATCH, `G.systemAll` `false`; compat MATCH, `G.systemCompat` `true` |
| Developer role | none | accepted and obeyed (PROBE) | no cell exists: no route sends a developer row |
| First turn from the model | served (PROBE `gm-native-model-first-*`) | served (PROBE `gm-compat-model-first-*`) | MATCH: native `semi-strict`, `G.roleFloorNative`; compat `none`, `G.roleFloorCompat`; neither level needs a user row first |
| Consecutive same-role rows | served (PROBE, surface doc) | served | MATCH: native folds every system row and merges the rest (`semi-strict`, `G.roleFloorNative`); compat passes rows through (`none`, `G.roleFloorCompat`) |
| Trailing model turn (prefill) | `400` "Requests ending with a model turn are not supported." on Gemini 4, 3.8, 3.7, 3.6, 3.5 (served by 3.6) and 3.5 Flash-Lite; continued on 3.1 Flash-Lite and 3 Flash Preview (PROBE) | the same split (PROBE: Hydrogen `400`) | 3.1 Flash-Lite and 3 Flash Preview MATCH, `G.prefillContinues`; 3.8, 3.7, 3.6, 3.5, 3.5 Flash-Lite and Gemini 4 MATCH, `G.prefillRefused` |
| Prefill on other ids | `gemini-3.1-pro-preview` continues (PROBE `gm-31pro-prefill`); Gemma continued natively but the continuation ran into raw thought text (PROBE) | not probed | 3.1 Pro Preview native MATCH, `G.prefillPro`; Gemma `false` from FLOOR, deliberate: the continuation it served is broken |

## Samplers

| Model | Native vendor | Compat vendor | Ours native | Ours compat |
| - | - | - | - | - |
| Gemini 4, 3.6 and newer (aliases included) | `temperature`, `topP`, `topK` accepted and ignored (DOCS, PROBE in the surface doc); penalties `400` "Penalty is not enabled for this model" (PROBE); `stopSequences` at most `5` (PROBE: six answer `400`) | `temperature` above `2` answers `400` (PROBE); `seed` and `frequency_penalty` answer `400` "Unknown name" (PROBE); `top_k` refused (`G.samplersCompat` evidence) | samplers MATCH, `G.samplersIgnored` states `seed` and `stop` only; Gemini 3.x penalties MATCH, `G.samplersNative3` states none; stop cap MATCH, `G.family` | `seed` and penalties MATCH, `G.samplersCompat` states none; stop cap MATCH, `G.family` |
| `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview-customtools` | penalties `400` (PROBE on 3.1 Flash-Lite); samplers honoured on 3.1 Flash-Lite (PROBE in the surface doc) | as above; `presence_penalty` `400` "Penalty is not enabled" (PROBE) | MATCH, `G.samplersNative3` states no penalties, so none is sent | as above |
| `gemma-4-*` | `temperature` `0` to `2`, `topP` `0` to `1`, `topK` (`0` to `1000` answered `200`), `seed` and `stopSequences` honoured: temperature `0` with `topK` `1` repeats one reply, `2` does not; both penalties `400` (PROBE) | `temperature` `0` to `2`, `top_p` and `stop` honoured; `seed`, `top_k` and `frequency_penalty` `400` "Unknown name", `presence_penalty` `400` (PROBE) | MATCH, `G.gemmaSamplersNative`; `ADV.sampling` keeps the list's `maxTemperature` `2` | MATCH, `G.gemmaSamplersCompat` |

## Caching

| Model | Vendor | Ours native | Ours compat |
| - | - | - | - |
| Gemini 4 | implicit only, `4,096`-token minimum, best-effort TTL up to `24` h; no `createCachedContent` (DOCS, LIST; PROBE hits on Hydrogen) | MATCH, `G.cacheNative` | MATCH, `G.cacheCompat` |
| Gemini 3.x and 2.5 | implicit on; minimum `4,096` on 3.8, 3.6 and 3.1 Pro, none stated on the rest; explicit `cachedContents` served (DOCS, LIST) | implicit MATCH, `G.cacheNative`; explicit `false` MATCH (owner-parked); the minimum is the floor value `4,096`, `CACHE_MIN_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` | MATCH, `G.cacheCompat` |
| Aliases, `gemini-3.1-flash-lite-preview`, `-customtools`, Gemma | implicit on per the served model (DOCS) | MATCH, `G.cacheNative`: `implicitCacheText` holds the aliases and the preview ids | MATCH, `G.cacheCompat` |

## Request fields that answer 400

Each is PROBE unless tagged. The Ours column says whether we can send it.

| Field | Where | Ours |
| - | - | - |
| `presencePenalty`, `frequencyPenalty` | every Gemini and Gemma model probed, native and compat | never sent: `G.samplersNative3`, `G.samplersCompat` and `G.gemmaSamplersNative` state neither |
| `seed`, `frequency_penalty` | compat ("Unknown name") | never sent: `G.samplersCompat` states neither |
| `thinkingLevel: MINIMAL` | Gemini 4, 3.8 (native and compat) | never sent: no row lists it |
| `thinkingLevel: XHIGH` | Carbon and every Gemini 3 | never sent |
| `thinkingBudget` | Gemma 4; Gemini 4 beside `thinkingLevel` | never sent: `G.gemmaNative` states effort levels and no budget |
| Trailing model turn | Gemini 4, 3.5 and newer Flash | never sent: `G.prefillRefused` states `assistantPrefill: false` for each |
| Forced tool beside a JSON schema | Gemini 4 and 3, both routes; Gemma 4 on compat (PROBE `gm-compat-forced-schema`: `400` "Forced function calling (ANY mode) with a response mime type: 'application/json' is unsupported") | native swaps the schema for a synthetic tool; compat rides the tools under `auto` (`G.toolsCompat`, `CONFLICT_TABLE` in `packages/inference/src/plan/compose.ts`) |
| `stopSequences` past `5` | both routes | clipped, `G.family` `maxStopSequences` |
| `file` content part | compat | never sent: compat lists no `file` input |
| Replayed `functionCall` without its signature | Gemini 4 and 3 | kept from the stream (surface doc) |
| `serviceTier: "FLEX"` upper-case | native | not placed |
| `candidateCount` | Gemini 3 and 4 (DOCS) | never sent |

## Probe log

Each line is one live call with the operator Gemini key on `gemma-4-31b-it`: the user text `Write one short sentence about a cat.`, native `maxOutputTokens` 256 with `thinkingLevel` `MINIMAL`, compat `max_tokens` 256 with `reasoning_effort` `minimal`. The id is the reply's `responseId` on native and its `id` on compat.

```jsonl
{"dated":"2026-12-07","list":"GET /v1beta/models/gemma-4-31b-it: temperature 1, topP 0.95, topK 64, maxTemperature 2; gemma-4-26b-a4b-it the same"}
{"id":"gm-native-temp0","config":{"temperature":0},"status":200,"responseId":"vWgWa_nAIsfD2OMP37f5iA8"}
{"id":"gm-native-temp2","config":{"temperature":2},"status":200,"responseId":"vmgWa72jGfmdm9cPrMv8sA0"}
{"id":"gm-native-temp2.5","config":{"temperature":2.5},"status":400,"error":"temperature must be in the range [0.0, 2.0]."}
{"id":"gm-native-topP","config":{"topP":0.9},"status":200,"responseId":"v2gWa-e2EYSXsAS2rJiYAw"}
{"id":"gm-native-topP1.5","config":{"topP":1.5},"status":400,"error":"top_p must be in the range [0.0, 1.0]."}
{"id":"gm-native-topK","config":{"topK":[0,40,64,1000]},"status":[200,200,200,200],"responseId":["Q2kWa-DDIMGisNYP17b04Q8","wGgWa8rODLzz0PEPxtOEiAc","QWkWa5WLIaq5n88Ps6nJCA","QmkWa_qnIcWhm9cPpqDaqAI"]}
{"id":"gm-native-seed","config":{"seed":7},"status":200,"responseId":"wWgWa--RCcP0n88P6YKnyAI"}
{"id":"gm-native-stop","config":{"stopSequences":["cat"]},"status":200,"responseId":"wmgWa9LTCNK8jdoPtYWH6Q8","text":"The fluffy "}
{"id":"gm-native-freqPenalty","config":{"frequencyPenalty":0.5},"status":400,"error":"Penalty is not enabled for this model"}
{"id":"gm-native-det-t0","config":{"temperature":0,"topK":1},"runs":3,"distinctReplies":1,"responseId":["w2gWa_yzBYGV0PEPkbiOiQE","w2gWa5X_Oa3Xm9cP173GcQ","xGgWa_WbM5WujdoPwriEwAY"]}
{"id":"gm-native-det-t2","config":{"temperature":2},"runs":3,"distinctReplies":3,"responseId":["xWgWa--HLO3G0PEP69CqyQ0","xmgWa7eWJ7TO2OMP2fHb0A8","x2gWa_zSGtKRm9cPicKxwAE"]}
{"id":"gm-compat-temp","fields":{"temperature":[0.5,2]},"status":[200,200],"id":["yGgWa4DYDavE2OMPicOkmAE","yWgWa__nAa3Zm9cPrZGVwQU"]}
{"id":"gm-compat-temp2.5","fields":{"temperature":2.5},"status":400,"error":"temperature must be in the range [0.0, 2.0] but was 2.5"}
{"id":"gm-compat-topP","fields":{"top_p":0.9},"status":200,"id":"yWgWa6XXOqqa0PEPmpyi4A0"}
{"id":"gm-compat-stop","fields":{"stop":["cat"]},"status":200,"id":"ymgWa9WIOMP0n88P6YKnyAI","content":"The "}
{"id":"gm-compat-seed","fields":{"seed":7},"status":400,"error":"Invalid JSON payload received. Unknown name \"seed\": Cannot find field."}
{"id":"gm-compat-topK","fields":{"top_k":40},"status":400,"error":"Invalid JSON payload received. Unknown name \"top_k\": Cannot find field."}
{"id":"gm-compat-freqPenalty","fields":{"frequency_penalty":0.5},"status":400,"error":"Invalid JSON payload received. Unknown name \"frequency_penalty\": Cannot find field."}
{"id":"gm-compat-presPenalty","fields":{"presence_penalty":0.5},"status":400,"error":"Penalty is not enabled for this model"}
{"id":"gm-compat-det-t0","fields":{"temperature":0},"runs":3,"distinctReplies":1,"id":["zGgWa7h1xIbQ8Q-YiajwCw","zGgWa8HxNtHM2OMPmKWE6QY","zWgWa6n6LuWLn88P_tegoAM"]}
{"id":"gm-compat-det-t2","fields":{"temperature":2},"runs":3,"distinctReplies":3,"id":["zmgWa5_AMcvZm9cP8c7ryQY","z2gWa6SbJ-jXm9cP9O2Z0QU","0GgWa5HLJf7C2OMPvoj10QI"]}
{"dated":"2026-12-07","note":"turn order, schema and prefill; the compat lines send max_tokens 256 or 512"}
{"id":"gm-native-model-first","model":["gemini-3.1-flash-lite","gemini-4-hydrogen"],"contents":"model, user, user","status":[200,200],"responseId":["920Wa5awGLvSsNYP4KGV2Q8","-G0Wa_r4NpWujdoPwriEwAY"]}
{"id":"gm-compat-model-first","model":["gemini-3.1-flash-lite","gemini-4-hydrogen"],"messages":"assistant, user, user","status":[200,200],"id":["-G0Wa6XHAcfD2OMP37f5iA8","-m0Wa_bwJcWmm9cPyoqz8Ag"]}
{"id":"gm-compat-schema","model":"gemma-4-31b-it","response_format":"json_schema strict {city, country}","status":200,"id":"g24Wa-XbLNzNm9cPrqmG4QQ","keys":["city","country"]}
{"id":"gm-compat-forced-schema","model":"gemma-4-31b-it","tool_choice":"required","response_format":"json_schema","status":400,"error":"Forced function calling (ANY mode) with a response mime type: 'application/json' is unsupported"}
{"id":"gm-compat-forced","model":"gemma-4-31b-it","tool_choice":"required","status":200,"id":"GW8Wa5bYDsWmm9cPyoqz8Ag","toolCalls":1}
{"id":"gm-31pro-prefill","model":"gemini-3.1-pro-preview","contents":"user, model 'one, two,'","status":200,"responseId":"hG4Wa9nDK5zk0PEPnIWhwA4","text":" three, four, five"}
```
