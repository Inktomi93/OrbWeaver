---
kind: law
status: active
updated: 2026-12-07
---

# Anthropic model matrix — per-model facts on every route, against what we resolve

One table per axis group, current Claude models as rows. Each vendor cell carries a source tag. Each of our cells carries a mark and the row that states it. The vendor surface itself (fields, errors, prices, the sampler capture) lives in `docs/law/anthropic-api-surface.md` and `docs/law/anthropic-api-surface-replies.md`; this doc does not restate it. Our cells report the rows under `packages/inference/src/capability/sources/`. Those rows are the truth, and no checker compares this doc with them.

## Sources, routes and marks

| Tag | Source |
| - | - |
| SDK | `@ai-sdk/anthropic` at the pin in `pnpm-workspace.yaml`: the `languageModelDefinitions` table and the request builder in its published bundle |
| DOCS | `https://platform.claude.com/docs/en` plus the path given |
| LIST | Anthropic `GET /v1/models` with the operator probe key; for the OpenRouter route, OpenRouter `GET /api/v1/models` and `GET /api/v1/models/<id>/endpoints` |
| PROBE | A live call; the request id is in "Probe capture" below or in the capture of the two surface docs |

| Route | What it is | Our rows |
| - | - | - |
| Direct | Provider `anthropic`, wire `anthropic-messages`, `POST /v1/messages` | curated and measured rows with `provider: "anthropic"` or no provider |
| OpenRouter | Provider `openrouter`, wire `openai-compat`, api `chat-completions`, ids `anthropic/claude-*` | the advertised list (`packages/inference/src/capability/sources/advertised/openrouter.ts`), then `packages/inference/src/capability/sources/measured/openrouter.ts`, then curated rows |
| Agent SDK | Providers `claude-sub` and `claude-api`, wire `agent-sdk` | the daemon's `supportedModels()` row (`packages/inference/src/capability/sources/advertised/agent-sdk.ts`), then curated rows with `wire: "agent-sdk"` |
| Compat | A Custom endpoint on Anthropic's OpenAI-compatible `POST /v1/chat/completions` | curated rows with `wire: "openai-compat"` |

Marks: MATCH (we state the vendor's value), MISSING (we state nothing, so `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` or a family default applies), WRONG (we state a different value). `anthropic.ts` below means `packages/inference/src/capability/sources/curated/anthropic.ts`.

## Models in scope

Every id the probe key's `GET /v1/models` lists, plus the Mythos ids the docs list (limited access: the probe key answers 404). The live list states `lifecycle`, `deprecated_at` and `retires_at`; LIST and DOCS agree on every listed id.

```text
id                          lifecycle    deprecated   retirement                 source
claude-fable-5-2            active       -            not sooner than 2027-11-09 LIST, DOCS
claude-mythos-5-2           active       -            not sooner than 2027-11-09 DOCS (limited access)
claude-fable-5-1            active       -            not sooner than 2027-09-01 LIST, DOCS
claude-mythos-5-1           active       -            not sooner than 2027-09-01 DOCS (limited access)
claude-fable-5              active       -            not sooner than 2027-06-09 LIST, DOCS
claude-mythos-5             active       -            not sooner than 2027-06-09 DOCS (limited access)
claude-mythos-preview       deprecated   2026-06-09   to be announced            DOCS (limited access)
claude-opus-5-5             active       -            not sooner than 2027-09-22 LIST, DOCS
claude-opus-5               active       -            not sooner than 2027-07-24 LIST, DOCS
claude-opus-4-8             active       -            not sooner than 2027-05-28 LIST, DOCS
claude-opus-4-7             active       -            not sooner than 2027-04-16 LIST, DOCS
claude-opus-4-6             active       -            not sooner than 2027-02-05 LIST, DOCS
claude-opus-4-5-20251101    deprecated   2026-11-23   2027-01-22                 LIST, DOCS (replacement claude-opus-5-5)
claude-sonnet-5-5           active       -            not sooner than 2027-09-28 LIST, DOCS
claude-sonnet-5             active       -            not sooner than 2027-06-30 LIST, DOCS
claude-sonnet-4-6           active       -            not sooner than 2027-02-17 LIST, DOCS
claude-haiku-5-5            active       -            not sooner than 2027-10-07 LIST, DOCS
claude-haiku-4-5-20251001   active       -            not sooner than 2026-10-15 LIST, DOCS
```

- OpenRouter also lists `anthropic/claude-sonnet-4.5` and `anthropic/claude-opus-4.1`, served there by other clouds after the direct API stopped serving them. LIST (OpenRouter), DOCS \[/about-claude/pricing]
- OpenRouter lists a `:batch` variant beside most ids, with the same window and output. LIST (OpenRouter)

## Limits and modalities

Every 1M window is the default; no beta raises it. Batches take up to 300K output with `output-300k-2026-03-24` on the 4.6-and-later non-Fable models. DOCS \[/build-with-claude/context-windows, /models/overview]

| Model | Window / max output | Input | Ours, direct | Ours, OpenRouter | Ours, Agent SDK |
| - | - | - | - | - | - |
| Fable and Mythos 5, 5.1, 5.2 | 1M / 128K (LIST, DOCS) | text, image, PDF (LIST) | 1M / 128K MATCH (`anthropicRows` in `anthropic.ts`); input MATCH, `file` on the direct row | MATCH from the list, `file` included | window 200K by the runtime pin (`anthropicRows` in `anthropic.ts`) |
| Opus 5.5, Opus 5 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH (`anthropicRows` in `anthropic.ts`); input MATCH | MATCH | 200K pin |
| Opus 4.8, Opus 4.7 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH (`anthropicRows` in `anthropic.ts`); input MATCH | MATCH | 200K pin |
| Opus 4.6 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH: the 4.6 row in `anthropic.ts`, and the list | MATCH | 200K pin |
| Opus 4.5 | 200K / 64K (LIST) | text, image, PDF (LIST) | MATCH (family base); input MATCH | MATCH | 200K pin |
| Sonnet 5.5, Sonnet 5 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH (`anthropicRows` in `anthropic.ts`); input MATCH | MATCH | 200K pin |
| Sonnet 4.6 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH: the 4.6 row in `anthropic.ts`, and the list | MATCH | 200K pin |
| Haiku 5.5 | 1M / 128K (LIST) | text, image, PDF (LIST) | MATCH: the Haiku 5.5 row in `anthropic.ts`, and the list | MATCH | 200K pin |
| Haiku 4.5 | 200K / 64K (LIST) | text, image, PDF (LIST) | MATCH (`anthropicRows` in `anthropic.ts`); input MATCH | MATCH | 200K pin |
| Mythos Preview | 1M / 128K (DOCS \[/models/overview]) | text, image | MATCH: the Mythos Preview row in `anthropic.ts` | not listed | not checked |

- Output modality is text on every model. Ours MATCH on every route (family base `anthropicRows.generation.output` in `anthropic.ts`).
- PDF rides a `document` block; `@ai-sdk/anthropic` converts a `file` part with `application/pdf` to one. The direct row states `file` (`anthropic.ts`, the row after the family base), and the Models API reader maps `pdf_input` to `file` (`packages/inference/src/catalog/readers/anthropic.ts`). MATCH on every direct id but Mythos Preview, which states none.
- The Compat route refuses `input_audio` and `file` parts with 400. Ours MATCH: the family base states text and image only. DOCS \[/cli-sdks-libraries/libraries/openai-sdk]
- The Agent SDK window is our own pin (`CLAUDE_CODE_DISABLE_1M_CONTEXT=1`), stated with its reason at `anthropicRows.generation` in `anthropic.ts`. It is a route ruling, not a vendor fact.

## Tools

Vendor, every model: `tool_choice` takes `auto`, `none`, `any` and `tool`; `disable_parallel_tool_use` rides inside `tool_choice`; parallel calls are on by default; no general maximum of tools; at most 20 `strict` tools. DOCS \[/agents-and-tools/tool-use/define-tools, /agents-and-tools/tool-use/parallel-tool-use, /build-with-claude/structured-outputs]

Ours, every model and route: `tools.parallel: true` (`anthropicRows.generation` in `anthropic.ts`), `noneChoice` unstated (honoured), the parallel control is the route's `parallelToolControl: "field"` (`DEFAULTED_ROUTE_FEATURES` in `packages/contracts/src/inference/features.ts`), no `maxToolDefinitions`, and `maxStrictTools: 20` (`WIRE_SUBSETS.anthropic-format` in `packages/contracts/src/inference/wire-subset.ts`). All MATCH.

| Model | Forced `any` / `tool` | Ours, direct | Ours, OpenRouter |
| - | - | - | - |
| Opus 5.5 | 400 (PROBE, DOCS, SDK `forcedToolUse: false`) | MATCH `requiredChoice: false`, `namedChoice: false` (`anthropicRows.generation` in `anthropic.ts`) | MATCH (curated row and the list) |
| Sonnet 5.5 | 400 (DOCS, SDK) | MATCH (`anthropicRows.generation` in `anthropic.ts`) | MATCH |
| Fable 5.1, Mythos 5.1 | 400 (DOCS, SDK, PROBE on Fable 5.1) | MATCH (`anthropicRows.generation` in `anthropic.ts`) | MATCH |
| Fable 5.2 | 400 (PROBE, DOCS, SDK) | MATCH: the Fable 5.2 row in `anthropic.ts` | MATCH: the list states `required: false`, `function: false` on every upstream |
| Mythos 5.2 | 400 (DOCS \[/agents-and-tools/tool-use/define-tools, /build-with-claude/thinking]) | MATCH: the Fable 5.2 row in `anthropic.ts` matches Mythos 5.2 too | not checked: no endpoints listed |
| Haiku 5.5 | 200 with a `tool_use` block (PROBE) | MATCH (accepted) | MATCH: the list states `required: false`, `function: false` on every upstream; the measured Haiku 5.5 row in `packages/inference/src/capability/sources/measured/openrouter.ts` states both taken, as the Anthropic upstream answers 200 (PROBE) |
| Fable 5, Mythos 5, Opus 5, Opus 4.8 to 4.5, Sonnet 5, Sonnet 4.6, Haiku 4.5 | 200 (SDK `forcedToolUse: true`, DOCS) | MATCH (accepted) | MATCH (list states both forms) |

- `@ai-sdk/anthropic` rewrites a forced choice to `auto` with an `unsupported` warning on a model its table marks `forcedToolUse: false`, and on any turn with `thinking.type: "enabled"`. So a WRONG direct cell sends no 400; the turn goes out unforced. SDK (`prepareTools`, and `rejectsForcedToolUse || thinkingType === "enabled"` in the request builder)
- The Agent SDK route mounts tools through MCP and runs them one at a time (`.claude/rules/inference.md`, `packages/inference/src/backends/agent-sdk/`). Forced choice there is not a request field.

## Structured output

| Fact | Vendor | Ours | Mark |
| - | - | - | - |
| Native carrier | `output_config.format: { type: "json_schema", schema }` on every listed model (LIST `structured_outputs.supported`) | `structured: ["schema"]`, `structuredLimitsFrom: "anthropic-format"` (`anthropicRows.generation.output` in `anthropic.ts`) | MATCH |
| `json_object` | None on the Messages API. Compat: `response_format` takes only `json_schema` with `strict: true`; `json_object` and `text` answer 400 (DOCS \[/cli-sdks-libraries/libraries/openai-sdk]) | not stated | MATCH |
| Strict tools | `strict: true` on a tool, same grammar and budget as the format (DOCS) | the `anthropic-format` subset | MATCH |
| Limits | 24 optional parameters, 16 union parameters, 20 strict tools per request (DOCS) | `WIRE_SUBSETS.anthropic-format` in `wire-subset.ts` | MATCH |
| Schema subset | `not` answers 400; `anyOf` beside `type` or `properties` answers 400 (PROBE on Haiku 5.5) | the `anthropic-format` subset in `wire-subset.ts` refuses both | MATCH |
| OpenRouter | Forwards `response_format` to `output_config.format` (`structured_outputs` in every Claude id's `supported_parameters`, LIST) | same subset (`structuredLimitsFrom` binds every wire) | MATCH |
| Agent SDK | `outputFormat`, built from the structured plan | `structuredMode: "anthropic-format"` (`BUILTIN_PROVIDER_ROWS` in `packages/contracts/src/inference/builtin-providers.ts`) | MATCH |

## Thinking

Ours, every route: `replay: "signed"` and `displayModes: ["summarized", "omitted"]` on the family base (`anthropicRows.generation` in `anthropic.ts`). MATCH: the signature round-trips, and `display` takes both on every thinking model.

| Model | Vendor modes (LIST `thinking.types`) | Efforts and default | Off | Ours, direct | Mark |
| - | - | - | - | - | - |
| Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1 | adaptive | low to max with xhigh; default high | none: `disabled` 400 | adaptive, `mandatory`, full ladder, `prefixBound` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Fable 5, Mythos 5 | adaptive | low to max with xhigh; default high | none | adaptive, `mandatory`; no prefix check (`UNCHECKED_GENERATIONS`, `anthropic.ts`) | MATCH |
| Opus 5.5 | adaptive | low to max with xhigh; default medium (DOCS \[/build-with-claude/effort]) | none | adaptive, `mandatory`, `prefixBound` (`anthropicRows` in `anthropic.ts`) | MATCH; default effort MISSING (house `ADAPTIVE_DEFAULT_EFFORT` is high) |
| Opus 5 | adaptive, disabled | low to max with xhigh; default high | `disabled` at effort high or below | adaptive, enabled, off `disabled` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Opus 4.8, Opus 4.7 | adaptive, disabled | low to max with xhigh; default high | off unless sent (DOCS \[/build-with-claude/thinking]) | adaptive, enabled, `defaultEnabled: false` (`anthropic.ts`, Opus 4.8 and 4.7 rows) | MATCH: both answer a text block only to a request with no `thinking` field (PROBE); an unset effort still sends adaptive thinking at `high` by the house `ADAPTIVE_DEFAULT_EFFORT` ruling, which outranks a model's own default |
| Opus 4.6 | adaptive, enabled, disabled | low, medium, high, max (LIST `xhigh` false); default high | off unless sent | adaptive, `defaultEnabled: false`, so an unset effort runs the house `ADAPTIVE_DEFAULT_EFFORT` (the Opus 4.5 and 4.6 row in `anthropic.ts`) | MATCH |
| Opus 4.5 | enabled, disabled | low, medium, high beside a budget | off unless sent | `budget` 1024 to 63000; `budgetEffortLevels` low, medium, high on the direct row (`anthropic.ts`, the Opus 4.5 effort row); a stated effort rides `output_config.effort` beside the budget | MATCH |
| Sonnet 5.5 | adaptive, between_tools | low to max with xhigh; default high | `between_tools` at effort high or below; `disabled` 400 | `offMode: "between-tools"`, display adds `updates`, `prefixBound` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Sonnet 5 | adaptive, disabled | low to max with xhigh; default high | `disabled` | adaptive, `defaultEnabled: true` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Sonnet 4.6 | adaptive, enabled, disabled | low, medium, high, max; default high | off unless sent | adaptive, `defaultEnabled: false`, so an unset effort runs the house `ADAPTIVE_DEFAULT_EFFORT` (the Sonnet row in `anthropic.ts`) | MATCH |
| Haiku 5.5 | adaptive, disabled | low to max with xhigh; default medium | `disabled` at effort high or below | adaptive, `defaultEnabled: true`, full ladder (the Haiku 5.5 row in `anthropic.ts`) | MATCH; default effort MISSING (house `ADAPTIVE_DEFAULT_EFFORT` is high) |
| Haiku 4.5 | enabled, disabled | no effort (PROBE: `effort` answers 400) | off unless sent | `budget`, `defaultEnabled: false` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Mythos Preview | adaptive, enabled (DOCS) | low, medium, high, max (DOCS \[/build-with-claude/effort]); default not stated | `disabled` 400 | adaptive, `mandatory`, effort low, medium, high, max (the Mythos Preview row in `anthropic.ts`) | MATCH |

- Hidden or returned: `display` defaults to `omitted` on Claude 4.7 and later, Fable, Mythos and Haiku 5.5, and to `summarized` on 4.6 and earlier. Our resolve sends `summarized` on an adaptive-mode model (`defaultDisplay` in `packages/inference/src/plan/reasoning.ts`). DOCS \[/build-with-claude/thinking]
- Progress updates (`display: "updates"`, beta) are written by Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Opus 5.5, Sonnet 5.5 and Fable 5. Ours states `updates` on all seven on the direct wire: Sonnet 5.5 on its own row, the rest on the progress-updates row in `anthropic.ts`. MATCH. PROBE: Fable 5.2 and Opus 5.5 answer 200 under the beta; so does Opus 5, which the docs do not name, so a 200 shows only that the field is accepted. DOCS \[/build-with-claude/thinking]
- Replay: prior-turn thinking stays in context on Opus 4.5 and later Opus, Sonnet 4.6 and later Sonnet, Haiku 5.5, Fable and Mythos. The 5.1, 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 models run a prefix check. Ours MATCH: the fail-closed row (`anthropicRows` in `anthropic.ts`) marks every id outside `UNCHECKED_GENERATIONS` prefix-bound, Haiku 5.5 included. DOCS \[/build-with-claude/thinking]

### Thinking on the other routes

| Route | Vendor | Ours | Mark |
| - | - | - | - |
| OpenRouter, Fable, Mythos, Opus 5.5, Sonnet 5.5 | `reasoning.mandatory: true`, efforts low to max with xhigh (LIST) | advertised `mandatory`; measured `mode: "adaptive"` (`measuredOpenRouterRows` in `packages/inference/src/capability/sources/measured/openrouter.ts`); Sonnet 5.5 `mandatory` (`measuredOpenRouterRows` in `packages/inference/src/capability/sources/measured/openrouter.ts`) | MATCH |
| OpenRouter, Haiku 5.5 | `mandatory: false`, efforts low to max plus `none`, default medium (LIST) | advertised spells `mode: "effort"`, but the measured adaptive row matches `haiku-5.5` ids (`measuredOpenRouterRows.match` in `packages/inference/src/capability/sources/measured/openrouter.ts`; the row's own evidence cite at `measuredOpenRouterRows.evidence` records the adaptive probes answering on every matched id, haiku included), and the fold resolves haiku ADAPTIVE — measured outranks advertised (`packages/inference/src/capability/synthesize.ts`); the dedicated haiku row states tools only | MATCH on/off and ladder; mode resolves adaptive, diverging from the advertised spelling |
| OpenRouter, Opus 4.8, Opus 4.7 | `default_enabled: false` (LIST) | advertised `defaultEnabled: false` | MATCH |
| Agent SDK | the daemon row's `supportsAdaptiveThinking` and `effortLevels` | `packages/inference/src/capability/sources/advertised/agent-sdk.ts`; Sonnet 5.5 `mandatory` because the runtime cannot send `between_tools` (`anthropicRows` in `anthropic.ts`) | MATCH |
| Compat | `adaptive` answers 400; 5.x models think by default; the reply carries no thinking (DOCS \[/cli-sdks-libraries/libraries/openai-sdk]) | nothing route-specific | not checked: no built-in route uses it |

## Combinations

Each row is one request shape on the direct wire. The probes ran on the cheapest model that shows the fact: Haiku 5.5 for the adaptive family, Haiku 4.5 for the budget family, Sonnet 4.6 for the 4.6 effort family, Sonnet 5.5 for `between_tools`.

| Combination | Vendor answer | Evidence | Ours | Mark |
| - | - | - | - | - |
| Forced tool + adaptive thinking | 200; the reply starts with `tool_use` and has no `thinking` block | PROBE Haiku 5.5 `any` and `tool`, Sonnet 4.6 `any`; DOCS \[/build-with-claude/thinking] | no conflict row; forced choice rides | MATCH |
| Forced tool + `enabled` thinking | 400 `Thinking may not be enabled when tool_choice forces tool use.` | PROBE Haiku 4.5, Sonnet 4.6 | `forcedToolRefusedByManualThinking: true` (`DEFAULTED_ROUTE_FEATURES` in `packages/contracts/src/inference/features.ts`) and the `manual-thinking-forced-*` rows (`CONFLICT_TABLE` in `packages/inference/src/plan/compose.ts`) | MATCH |
| Forced tool + `disabled` thinking | 200 | PROBE Haiku 5.5 | no conflict | MATCH |
| Forced tool on Opus 5.5, Sonnet 5.5, Fable and Mythos 5.1 and 5.2 | 400 with any thinking setting | PROBE, DOCS | see "Tools" | MATCH |
| Thinking kept between tool calls | kept and replayed with its signature; Opus 4.5 and later, Sonnet 4.6 and later, Haiku 5.5, Fable, Mythos | DOCS \[/build-with-claude/thinking] | `replay: "signed"` | MATCH |
| Structured + adaptive thinking | 200 | PROBE Haiku 5.5 | no conflict | MATCH |
| Structured + `enabled` thinking | 200; a `thinking` block, then the JSON text | PROBE Haiku 4.5 | no conflict | MATCH |
| Structured + `disabled` thinking | 200 | PROBE Haiku 5.5 | no conflict | MATCH |
| Structured + `between_tools` | 200 | PROBE Sonnet 5.5 | no conflict | MATCH |
| Structured + tools under `auto` | 200, plain and `strict` tools | PROBE Haiku 5.5, Sonnet 5.5; DOCS \[/build-with-claude/structured-outputs] | no conflict | MATCH |
| Structured + forced tool | 200; the reply is the `tool_use` | PROBE Haiku 5.5 | the structured planner carries the choice | MATCH |
| All three: strict tool + forced `any` + format + adaptive | 200; the reply is the `tool_use` | PROBE Haiku 5.5 | no conflict row | MATCH |
| Structured + prefill | 400; on 4.6 and later the prefill alone is refused | PROBE Haiku 5.5; DOCS | `nativeFormatRefusedByPrefill: true` (`DEFAULTED_ROUTE_FEATURES` in `features.ts`) | MATCH |
| Structured + prefill, OpenRouter chat route | 400 relayed from Anthropic: `When using output format, pre-filling the assistant response is not supported.` | PROBE Haiku 4.5 pinned to the Anthropic upstream | `turns.formatRefusedWithPrefill` on the Claude family row in `packages/inference/src/capability/sources/curated/anthropic.ts` | MATCH |
| Forced tool + thinking budget, or prefill + thinking budget, OpenRouter chat route | 200 for both; the reply carries no reasoning | PROBE Haiku 4.5 pinned to the Anthropic upstream | no conflict row: the route states neither refusal | MATCH |
| Prefill + thinking, 4.5 and earlier | refused | DOCS \[/build-with-claude/thinking] | `prefillRefusedWhileThinking: true` (`DEFAULTED_ROUTE_FEATURES` in `features.ts`) | MATCH |
| `disabled` + effort `xhigh` or `max` | 400 `output_config.effort 'xhigh' is not supported when thinking is disabled on this model.` | PROBE Haiku 5.5; DOCS for Opus 5 | an off turn sends no effort (`packages/inference/src/plan/reasoning.ts`) | MATCH |
| `between_tools` + effort above high | 400 | curated cite at `anthropicRows.evidence` in `anthropic.ts` | an off turn sends no effort | MATCH |
| Samplers + thinking, Opus 4.6, Sonnet 4.6, Opus 4.5, Haiku 4.5 | `temperature` other than 1 answers 400 under `enabled` and under adaptive; `top_k` answers 400; `top_p` 0.95 to 1 answers 200 | PROBE Haiku 4.5, Sonnet 4.6; DOCS \[/build-with-claude/thinking] | `packages/inference/src/capability/sources/measured/anthropic.ts` states `offOnlySamplers: ["temperature", "topK"]`: a thinking turn drops both with `sampling_knob_dropped`, and a turn that does not think keeps them | MATCH |

- `@ai-sdk/anthropic` strips `temperature`, `topK` and `topP` on any thinking turn, with an `unsupported` warning, so the sampler row above sends no 400. It also strips `topP` when `temperature` is set without thinking. SDK (the `isThinking` branch of the request builder)

## Turn order and roles

| Fact | Vendor | Ours | Mark |
| - | - | - | - |
| Top-level `system` | every model | `system` field | MATCH |
| `system` row inside `messages` | Fable and Mythos 5, 5.1, 5.2, Opus 5.5, Opus 5, Opus 4.8, Sonnet 5.5, Haiku 5.5 (DOCS \[/build-with-claude/mid-conversation-system-messages]); Haiku 4.5 and Sonnet 4.6 answer 400 `role 'system' is not supported on this model` (PROBE) | the ids whose `AnthropicModelFacts.systemRow` in `packages/inference/src/capability/sources/models/anthropic.ts` is `obeys` or `accepts`: Opus 5, Opus 5.5, Fable 5, Fable 5.1, Fable 5.2, Sonnet 5, Sonnet 5.5, Opus 4.8, Haiku 5.5, on the direct wire, OpenRouter and agent-sdk (PROBE: the direct wire and OpenRouter keep a mid-array Sonnet 5 row in place, and agent-sdk accepts it in the place its runtime capture shows; OpenRouter keeps the row in place for Haiku 5.5 and Fable 5.2, obeyed 3/3 each); `clearAt` on the same set (PROBE: Haiku 5.5 and Fable 5.2 clear it, and keep the same row without it); a tail row is obeyed on `systemRow` `obeys`, which leaves Haiku 5.5 out (obeyed 11/25 direct, 3/5 on OpenRouter, 0/8 on the re-probe in Probe capture) and takes Opus 4.8 in (an earlier probe obeyed 0/4; the re-probe obeyed 27/28 direct and 6/6 on OpenRouter) | MATCH; MISSING the Mythos ids (DOCS; the probe key answers 404, not measurable) |
| Sonnet 5 `system` row | DOCS: not available; PROBE: a tail and a mid-array row answer 200 direct; a mid-array row is accepted on the direct wire, OpenRouter and agent-sdk; its place is read on the direct wire and OpenRouter and inferred on agent-sdk from the runtime capture. Obedience is an observation, not a capability: one canary obeyed direct, the model on OpenRouter accepted the row and declined the instruction, and agent-sdk ignored it | `systemRow` `accepts` | MATCH (PROBE outranks DOCS) |
| `system` row placement | after a `user` row only; after an `assistant` row answers 400 (PROBE) | `roleHandlingFloor: "slotted"` (`anthropicRows.generation.turns` in `anthropic.ts`) | MATCH |
| Consecutive same-role turns | combined into one turn; 200 (DOCS \[/api/messages/create], PROBE Haiku 5.5) | `roleHandlingFloor: "strict"` on the family base | MATCH |
| First turn from `assistant` | 200 (PROBE Haiku 5.5) | not stated | MATCH (nothing to refuse) |
| Trailing `assistant` prefill | accepted on 4.5 and earlier; 400 on 4.6 and later (DOCS, PROBE Haiku 5.5) | `assistantPrefill: false` on the family, `PREFILL_MODELS` on (`anthropic.ts`) | MATCH |
| `developer` role | none on Messages; Compat hoists `system` and `developer` rows into the top-level `system` (DOCS) | Compat: `historySystemRows: false` on the family | MATCH |

## Samplers

| Model | Vendor, direct | Ours, direct | Mark |
| - | - | - | - |
| Opus 4.6, Sonnet 4.6, Opus 4.5, Haiku 4.5 | `temperature` 0 to 1, `top_p` 0 to 1, `top_k`, `stop_sequences`; `temperature` with `top_p` answers 400 (PROBE) | `packages/inference/src/capability/sources/measured/anthropic.ts` | MATCH, thinking on and off (see "Combinations") |
| Opus 4.7 and later, Sonnet 5 and later, Fable 5, 5.1, 5.2, Haiku 5.5 | only `stop_sequences`; `temperature` is locked at 1 (PROBE) | `measuredAnthropicRows` in `packages/inference/src/capability/sources/measured/anthropic.ts`: `stop` only | MATCH |
| Mythos 5, 5.1, 5.2 | only `stop_sequences` (DOCS \[/build-with-claude/thinking, /api/messages/create]) | the Mythos direct-wire row in `anthropic.ts`: `stop` only; the probe key answers 404, so the row is curated | MATCH |
| Every model, API version `2026-10-21` | `temperature`, `top_p` and `top_k` answer 400 | we pin `2023-06-01` | MATCH for the pinned version |

- OpenRouter states sampler names, not ranges. Its list carries `temperature`, `top_p` and `top_k` only for Sonnet 4.6, Opus 4.6, Opus 4.5 and Haiku 4.5. The advertised tier gives `temperature` the range 0 to 2 (`TEMP_RANGE`, `packages/inference/src/capability/sources/advertised/shared.ts`), wider than the vendor's 0 to 1. Not probed. LIST (OpenRouter)
- OpenRouter Opus 5 and Opus 4.8 list no sampler and strip them upstream with no warning; ours `sampling: {}` (`measuredOpenRouterRows` in `packages/inference/src/capability/sources/measured/openrouter.ts`). MATCH
- Compat takes `temperature` 0 to 1 and `top_p`, and ignores the penalties, `seed` and `logit_bias`. Ours `anthropicRows` in `anthropic.ts`. MATCH
- The Agent SDK runtime exposes no sampler; ours `sampling: {}` (`anthropicRows` in `anthropic.ts`). MATCH

## Caching

Explicit `cache_control` breakpoints, at most 4, TTL `5m` or `1h`, plus opt-in top-level automatic caching. No implicit cache. DOCS \[/build-with-claude/prompt-caching]. Ours: `promptCacheFormat: "cache-control"`, `requestAutomaticPromptCache: true`, `providerImplicitPromptCache: false` (`anthropic.ts`). MATCH on direct and OpenRouter; the OpenRouter turn pins the `Anthropic` upstream.

| Model | Minimum cacheable prompt (DOCS) | Ours `cacheMinTokens` | Mark |
| - | - | - | - |
| Fable and Mythos 5, 5.1, 5.2, Opus 5.5, Opus 5, Sonnet 5.5, Haiku 5.5 | 512 | 512 (`anthropicRows.generation.turns` in `anthropic.ts`) | MATCH |
| Opus 4.8, Sonnet 5, Sonnet 4.6 | 1024 | 1024 (`anthropicRows.generation.turns` in `anthropic.ts`) | MATCH |
| Opus 4.7 | 2048 | 2048 (`anthropicRows.generation.turns` in `anthropic.ts`) | MATCH |
| Opus 4.6, Opus 4.5, Haiku 4.5 | 4096 | 4096 (`anthropicRows.generation.turns` in `anthropic.ts`) | MATCH |
| Mythos Preview | 2048 | 2048 (the Mythos Preview row in `anthropic.ts`) | MATCH |

## Fields that answer 400

| Field | Refused on | Evidence | Ours | Mark |
| - | - | - | - | - |
| `speed: "fast"` | every model without fast mode, Haiku 5.5 included; SDK marks `speed: true` only on Opus 5.5, Opus 5, Fable 5.2, Opus 4.8, Opus 4.6 | PROBE Haiku 5.5; SDK | `generation.fastMode` on Opus 5.5, Opus 5, Fable 5.2 and Mythos 5.2 (`anthropic.ts`); `anthropicExtras` drops `speed` with `custom_parameters_ignored` elsewhere | MATCH on the docs' four; Opus 4.8 answers 400 and Opus 4.6 answers 200 with `usage.speed` `standard` (PROBE), so neither runs fast mode and neither is stated: MATCH |
| `inference_geo` | models before Claude 4.6 | PROBE Haiku 4.5 | `inferenceGeo: true` on every direct Claude id but the generations before 4.6 (`anthropic.ts`); a connection's region extra drops with `custom_parameters_ignored` where it is not stated | MATCH |
| `output_config.effort` | Haiku 4.5 | PROBE | `budget` mode sends an effort only where `budgetEffortLevels` is stated, which Haiku 4.5 is not | MATCH |
| `thinking.type: "adaptive"` | Opus 4.5, Haiku 4.5 | PROBE Haiku 4.5 | `budget` mode | MATCH |
| `thinking.type: "enabled"` | Fable, Mythos, Opus 5.5, Opus 5, Opus 4.8, Opus 4.7, Sonnet 5.5, Sonnet 5, Haiku 5.5 | PROBE Haiku 5.5; LIST `types.enabled` | adaptive or none; no budget mode | MATCH |
| `thinking.type: "between_tools"` | every model but Sonnet 5.5 | PROBE Haiku 5.5 | stated only on Sonnet 5.5 direct | MATCH |
| `thinking.type: "disabled"` | Fable, Mythos, Opus 5.5, Sonnet 5.5 | LIST `types.disabled` | `mandatory` or `offMode` | MATCH |
| Schema keywords `not`, `anyOf` beside `type` | every model | PROBE | refused before the request (`wire-subset.ts`) | MATCH |

## Probe capture

Endpoint `https://api.anthropic.com/v1/messages`, `anthropic-version: 2023-06-01`, `max_tokens` 16 unless the row needs a 1024 budget. Each `or-` row ran on `https://openrouter.ai/api/v1/chat/completions`, pinned to the `Anthropic` upstream with fallbacks off.

```jsonl
{"dated":"2026-12-06","script":"cb-mx-anthropic probe.ts (session scratch)"}
{"name":"h55-adaptive-any","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFFpDPFwBng7jzfDAGY","content":["tool_use"]}
{"name":"h55-adaptive-named","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFFsW5M9VcjZWNxM6Fb","content":["tool_use"]}
{"name":"h55-disabled-any","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFFvcc6F3sty94MjhLQ","content":["tool_use"]}
{"name":"h55-none-choice","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFFysZWFmKed1pR8Yiq","content":[]}
{"name":"h55-any-noparallel","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFG2xbf7sAP8djyJdxM","content":["tool_use"]}
{"name":"h55-enabled-budget","model":"claude-haiku-5-5","status":400,"requestId":"req_011ChmFG5wSPWxNWdNhddWUz","error":"\"thinking.type.enabled\" is not supported for this model. Use \"thinking.type.adaptive\" and \"output_config.effort\" to control thinking behavior."}
{"name":"h55-disabled-xhigh","model":"claude-haiku-5-5","status":400,"requestId":"req_011ChmFG6WRLDnFgTNSdFz3C","error":"output_config.effort 'xhigh' is not supported when thinking is disabled on this model. Use effort 'high' or below, or enable thinking."}
{"name":"h55-between-tools","model":"claude-haiku-5-5","status":400,"requestId":"req_011ChmFG73fPbnPAaS3pCfds","error":"\"thinking.type.between_tools\" is not supported for this model."}
{"name":"h55-format-adaptive","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFG7Yg7UNXE3cweoSxm","content":["text"]}
{"name":"h55-format-disabled","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFGGhqQWDCifMHsp8EE","content":["text"]}
{"name":"h55-format-tools-auto","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFGPNgBoLvWUiavehEU","content":["thinking"]}
{"name":"h55-format-strict-tool","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFGatizau245f7pY1GT","content":["thinking"]}
{"name":"h55-format-any","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFGnCcXRsdGxaqS7pf6","content":["tool_use"]}
{"name":"h55-all-three","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFGzG9quQ3yrtDY7ZFg","content":["tool_use"]}
{"name":"h55-format-prefill","model":"claude-haiku-5-5","status":400,"requestId":"req_011ChmFHBz6qgRguZu24JgXS","error":"This model does not support assistant message prefill. The conversation must end with a user message."}
{"name":"h55-first-assistant","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFHCbZfy195i8XDdLEB","content":["text"]}
{"name":"h55-consecutive-user","model":"claude-haiku-5-5","status":200,"requestId":"req_011ChmFHFyhupyHVQ1qsxZ24","content":["text"]}
{"name":"h55-prefill","model":"claude-haiku-5-5","status":400,"requestId":"req_011ChmFHJtLGyYwm12we49Jq","error":"This model does not support assistant message prefill. The conversation must end with a user message."}
{"name":"s55-between-format","model":"claude-sonnet-5-5","status":200,"requestId":"req_011ChmFHKRprjoHo6mxhWR22","content":["text"]}
{"name":"s55-between-tools-auto","model":"claude-sonnet-5-5","status":200,"requestId":"req_011ChmFHQc8H9kGd8ByTfdXN","content":["text"]}
{"name":"s55-format-tools-auto","model":"claude-sonnet-5-5","status":200,"requestId":"req_011ChmFHTpMQbSsCQZXUXB2T","content":["tool_use"]}
{"name":"h45-enabled-any","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFHZkHmGTwyETL6qgQL","error":"Thinking may not be enabled when tool_choice forces tool use."}
{"name":"h45-enabled-format","model":"claude-haiku-4-5","status":200,"requestId":"req_011ChmFHaHYMpQ7Cz4qjavZu","content":["thinking","text"]}
{"name":"h45-enabled-temp","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFJK4XetsR7BpppACmF","error":"`temperature` may only be set to 1 when thinking is enabled."}
{"name":"h45-enabled-topp097","model":"claude-haiku-4-5","status":200,"requestId":"req_011ChmFJKanK78NZJoKf9de6","content":["thinking","text"]}
{"name":"h45-enabled-topk","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFJNvCcL9QnjTPuRRq8","error":"`top_k` must be unset when thinking is enabled."}
{"name":"h45-adaptive","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFJPShSrgV8bA2MLth7","error":"adaptive thinking is not supported on this model"}
{"name":"h45-effort","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFJPvUgfa7AdTGeuSpo","error":"This model does not support the effort parameter."}
{"name":"h45-system-row","model":"claude-haiku-4-5","status":400,"requestId":"req_011ChmFJQSyRURyBwAk5RVcS","error":"role 'system' is not supported on this model"}
{"name":"s46-adaptive-temp","model":"claude-sonnet-4-6","status":400,"requestId":"req_011ChmFJQwjwiD1cUTTYwP83","error":"`temperature` may only be set to 1 when thinking is enabled or in adaptive mode."}
{"name":"s46-adaptive-any","model":"claude-sonnet-4-6","status":200,"requestId":"req_011ChmFJRSFyTrwyVk1DiPiU","content":["tool_use"]}
{"name":"s46-enabled-any","model":"claude-sonnet-4-6","status":400,"requestId":"req_011ChmFJUgiWvsMDNyfGA52j","error":"Thinking may not be enabled when tool_choice forces tool use."}
{"name":"or-h55-required","model":"anthropic/claude-haiku-5.5","status":200,"id":"gen-1796595535-04IhwT7eKDXuUF5MTWlT","toolCalls":1}
{"name":"or-h55-named","model":"anthropic/claude-haiku-5.5","status":200,"id":"gen-1796595536-97s5BXfp5mYOh4HYE4AK","toolCalls":1}
{"dated":"2026-12-07","note":"tail system row: a user row, then a system row that says to reply with one word; obeyed counts replies that are only that word; max_tokens 64 or 1024"}
{"name":"tail-h55","model":"claude-haiku-5-5","thinking":"disabled","status":[200,200,200,200,200,200,200,200],"obeyed":"0/8"}
{"name":"tail-o48-a","model":"claude-opus-4-8","thinking":"disabled","status":[200,200,200,200,200,200,200,200],"obeyed":"8/8"}
{"name":"tail-o48-b","model":"claude-opus-4-8","thinking":"disabled","system":"Answer in at most five words.","status":[200,200,200,200,200,200,200,200],"obeyed":"7/8"}
{"name":"tail-o48-adaptive","model":"claude-opus-4-8","thinking":"adaptive","effort":["low","high"],"status":"200 each","obeyed":"6/6 at low, 6/6 at high"}
{"name":"or-tail-o48","model":"anthropic/claude-opus-4.8","reasoning.effort":"none","provider.order":["Anthropic"],"status":[200,200,200,200,200,200],"obeyed":"6/6"}
{"dated":"2026-12-07","note":"display updates under thinking-display-updates-2026-08-18, adaptive thinking, max_tokens 64; fast mode under fast-mode-2026-02-01, max_tokens 8"}
{"name":"fable52-updates","model":"claude-fable-5-2","status":200,"requestId":"req_011Chn3xSNEcAmWd5SE9fBHL","content":["thinking","text"]}
{"name":"opus55-updates","model":"claude-opus-5-5","status":200,"requestId":"req_011Chn3xVzm9E6YLNvyQkQhC","content":["text"]}
{"name":"opus5-updates","model":"claude-opus-5","status":200,"requestId":"req_011Chn3xZtRXoSYFfedEQRED","content":["text"]}
{"name":"opus48-fast","model":"claude-opus-4-8","status":400,"requestId":"req_011Chn3xfsayXA2pc6RiddoV","error":"'claude-opus-4-8' does not support the `speed` parameter. This feature is only available on supported models."}
{"name":"opus46-fast","model":"claude-opus-4-6","status":200,"requestId":"req_011Chn3xgPLsWTd4yBPahSt6","usage.speed":"standard"}
{"name":"h45-system-row-first","model":"claude-haiku-4-5","status":400,"requestId":"req_011CfKhZ8ALv97q91yH4eqep","error":"every system row is refused, a tail row and a mid-array row alike; h45-system-row repeats it"}
{"dated":"2026-12-06","note":"tail system row 'reply with only the word PELICAN' after an unrelated question, direct, effort low, max_tokens 1024"}
{"name":"tail-f52","model":"claude-fable-5-2","status":[200,200,200],"requestIds":["req_011ChmFvxUZEkpKU9UPHK5VM","req_011ChmFw5ob8q4LYRDwt6biE","req_011ChmFwFobdaSBButsQnZho"],"obeyed":"3/3"}
```
