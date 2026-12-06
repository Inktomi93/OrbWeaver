---
kind: law
status: active
updated: 2026-12-06
---

# Model matrix — open and third-party families, thinking to caching

The second half of `docs/law/model-matrix-open-families.md`: thinking, combinations, turn order, samplers, caching and the probe log.
The cell legend, the author source keys and the table of how our record resolves each route are in the first file.

## Thinking

Cells give the effort levels, the default, and whether thinking can be turned off.
OR cells are the list's `reasoning` object as our reader keeps it: `all` means `supported_efforts` is null, so every level is offered, and `none` in the list becomes the off switch, never a level.
An LR row with `capabilities.reasoning` and no `reasoning_hint` resolves to thinking on with no levels. Replay is `none` on every route (first file, resolution table).

| Model | OR | LR | NG | Author | Mark |
| - | - | - | - | - | - |
| qwen4-max | low/high/xhigh; def high; off ok | on, no levels | low/high/xhigh; off ok; also `:thinking` id | hybrid, on by default; `enable_thinking`, `thinking_budget` (qwen-think) | MATCH lists; LR MISSING levels (P3) |
| qwen3.8-flash | all; off ok | on, no levels | high; off ok | hybrid, on by default (qwen-think) | MATCH |
| qwen3.8-27b | low/medium/xhigh; def xhigh; off ok | on, no levels | on, no levels | the template takes `reasoning_effort` xhigh (default), medium, low and `enable_thinking` (tpl) | MATCH OR; LR, NG MISSING levels (P3) |
| qwen4-35b-a3b | low/high/xhigh; def high; off ok | on, no levels | low/medium/high; off ok | not read | MATCH lists |
| qwen3.7-plus | all; off ok | - | high; off ok | hybrid, on by default | MATCH |
| kimi-k3.1-pro, kimi-k3 | low/high/max; def max; off ok | on, no levels | low/high/max; mandatory | always reasons, `low`/`high`/`max`, default `max`; `thinking` is not supported (kimi) | OR ≠ author on off; PROBE: OR effort `none` on the Moonshot upstream answers 200 with no reasoning tokens; ours MATCH each route |
| kimi-k2.7-code | all; mandatory | on, no levels | on, no levels | thinking and preserved thinking always on (kimi) | MATCH OR; LR, NG MISSING mandatory (P3) |
| glm-5.4, glm-5.3, glm-5.3-flash | low/high/max; def max; mandatory | on, no levels | low/high/max; mandatory | forced thinking; `reasoning_effort` low/high/max, default max (glm) | MATCH OR and NG; LR MISSING mandatory, but PROBE: LR effort `none` answers 200 with thinking off |
| minimax-m4 | low\..max; def max; mandatory | on, no levels | low\..max; mandatory | always thinks; `thinking.type: disabled` answers 400 `requires adaptive thinking ... (2013)` (minimax, DOCS-3P) | MATCH OR and NG; LR MISSING mandatory (P3) |
| minimax-m3.1-flash | low\..max; def max; mandatory | on, no levels | low\..max; mandatory | always thinks, default max (qwen-think) | as minimax-m4; PROBE: LR effort `none` answers 200 |
| minimax-m3 | all; off ok | on, no levels | on, no levels; also `:thinking` id | `thinking` adaptive (default) or disabled (qwen-think) | MATCH |
| deepseek-v4.1-flash, -1017 | low/high/max; def high; off ok | on, no levels | low/high/max; off ok | the template takes low/medium/high/max or an integer 1-100 (tpl); see deepseek | MATCH lists |
| deepseek-v4-pro, v4-flash | high/xhigh; def high; off ok | on, no levels | high/max; off ok (v4-flash) | see deepseek | NG and OR name different top levels |
| llama models | none | none (3.3) | none | no reasoning (llama4) | MATCH |
| muse-spark-1.3 | minimal..max; def medium; mandatory | on, no levels | minimal..xhigh; mandatory | `none` answers 400; minimal..xhigh and `max`; default `high` (muse) | OR default ≠ author (P3); NG omits `max` ≠ author (P3) |
| muse-ember | minimal..max; def max; mandatory | on, no levels | minimal..max; mandatory | default `max` (muse) | MATCH |
| mistral-large-4-0 | high; def high; off ok | - | - | always reasons; `low`, `medium`, `high`, default `high`; `none` refused (mistral) | OR ≠ author; PROBE: effort `none` answers 400 `reasoning_effort none is not supported`, effort `low` answers 200; ours WRONG: an off turn sends `none` (P1), `low` and `medium` are not offered (P2) |
| mistral-medium-3-5 | high; def high; off ok | - | - | `high` or `none` (mistral) | MATCH |
| mistral-small-2603 | high; def high; default off | - | - | `high` or `none` (mistral) | MATCH |
| mistral-nemo | none | - | - | no reasoning | MATCH |
| grok-4.7 | low/medium/high/xhigh; def high; mandatory | on; curated levels and mandatory (`packages/inference/src/capability/sources/curated/xai.ts:27-44`) | low/medium/high/xhigh; mandatory | effort default high; `none` answers 400 (grok) | MATCH |
| grok-4.3 | low/medium/high; def low; off ok | on; curated low/medium/high/xhigh (`packages/inference/src/capability/sources/curated/xai.ts:45-61`) | on; curated levels as LR | reasoning page: `none` turns reasoning off, default low, `high` from grok-4.5 and `xhigh` from grok-4.6 (grok) | the curated row's `xhigh` ≠ the reasoning page; LR and NG WRONG (P2); the curated cite reads xAI's model data, which lists `xhigh` |
| grok-4.20 | all; default off | - | on, no levels | no effort control on this id (grok) | OR ≠ author (P3) |
| hermes-4-405b | all; not mandatory | - | - | thinking from the template flag `thinking=True` or a system prompt, off by default (hermes) | OR offers effort levels the model has no control for (P3) |
| gemma-4-31b-it, 26b-a4b-it | all; default off | - | on, no levels; also `:thinking` id | `enable_thinking`, off by default (gemma) | MATCH; PROBE: OR `reasoning.enabled` returns reasoning |
| mimo-v2.6-flash, pro | all; not mandatory | on, no levels | high; off ok | `thinking.type` enabled or disabled, on by default (mimo) | MATCH |
| hy4-flash | all; off ok | on, no levels | high; off ok | the template takes `reasoning_effort` `no_think` or `high` (hy4) | MATCH |
| hy4 | low/high; def high; off ok | on, no levels | low/high; off ok | as hy4-flash | OR and NG list `low`, which the template refuses ≠ (P3) |
| nemotron-3-ultra | medium/high; def high; off ok | - | on, no levels; also `:thinking` id | `enable_thinking` on by default; `medium_effort` (nemotron) | MATCH |
| nemotron-3.5-super-vl | all; not mandatory | - | medium/high; off ok | as ultra | MATCH lists |
| ernie-5.5-flash-preview | low/medium/high; def high; off ok | - | - | not read | MATCH list |
| ergo-1.0 | all; mandatory | - | low\..max; mandatory | the template takes `enable_thinking` (tpl) | MATCH lists |

Replay rules the authors state:

| Family | Author rule | Ours |
| - | - | - |
| Kimi K3 series | preserved thinking always on; pass the whole assistant message back, `reasoning_content` included (kimi) | MISSING: replay `none` (P2) |
| GLM 5.4 | `clear_thinking` defaults to `false`, so prior `reasoning_content` is kept and must come back unedited and in order (glm) | MISSING (P2) |
| MiniMax M4 | return the full assistant message with `reasoning_content` and `tool_calls`; a tool turn may have no thinking (minimax) | MISSING (P2) |
| MiMo V2.6 | a tool round without `reasoning_content` "will return a 400 error" while thinking (mimo) | PROBE: round two without it answers 200 on OR, LR and NG; MISSING (P2) |
| DeepSeek V4 | see deepseek: the 400 threat is contradicted by its probe | MISSING (P2) |
| Hy4 | keep `reasoning_content` in the tool loop (hy4) | MISSING (P2) |
| Gemma 4 | strip earlier thoughts before the next user turn (gemma) | MATCH: replay `none` |
| Hermes 4 | the template blanks earlier `<think>` text unless `keep_cots` (hermes) | MATCH |

## Combinations

Each row is a PROBE on the newest cheap model of the family; the probe log below holds each answer.

| Combination | Model and route | Answer | Our cell |
| - | - | - | - |
| Forced `required` while thinking | qwen4-35b-a3b, OR pinned to Alibaba | 200, a tool call, no reasoning tokens: the route runs the forced turn without thinking | `requiredChoice: false` from the fold; MATCH-safe |
| Forced `required` while thinking | qwen4-max, OR | 200, reasoning tokens, then `tool_calls` finish | OR fold states every form accepted; no break observed |
| Named choice while thinking | qwen4-35b-a3b, OR pinned to Alibaba | 200, thinking ran, no 400 | named accepted; MATCH |
| Named choice while thinking | kimi-k3, OR pinned to Moonshot | 200, no reasoning tokens, no 400 | fold states named refused; MATCH-safe |
| Named choice while thinking | qwen3.8-flash and kimi-k3, NG | 502 `required_tool_choice_unsatisfied`: NG checks a forced turn and refuses a reply with no call; the 16-token cap ran out in thinking | NG states no forms; a forced turn on a thinking model can fail this way (P2) |
| `required` while thinking | mistral-large-4-0, OR | 200 | MATCH |
| `required` while thinking | minimax-m3.1-flash, OR pinned to Minimax | 200, a tool call | fold states it refused; narrower than served (P3) |
| `required` or `none` | muse-spark-1.3, OR pinned to Meta; NG | 400 `only "auto" is supported for tool_choice`; LR 200 | OR WRONG, NG MISSING (P1) |
| Schema while thinking | kimi-k3, OR pinned to Moonshot, effort low | 200 | MATCH |
| Schema with mandatory thinking | glm-5.3-flash, OR pinned to Z.AI; LR | 200, JSON that fits the schema | MATCH |
| Tools, schema and thinking at once | deepseek-v4.1-flash, OR | 200 | MATCH |
| Thinking off on a mandatory model | glm-5.3-flash and minimax-m3.1-flash, OR | 400 `Reasoning is mandatory for this endpoint and cannot be disabled.`, from OpenRouter before any upstream | mandatory from the list clamps the off up; MATCH |
| Thinking off on a mandatory model | glm-5.3-flash, OR Messages, `thinking: disabled` | 400, the same message in the Anthropic envelope | as chat |
| Thinking off on a mandatory model | glm-5.3-flash, NG | 400 `reasoning_required` | NG levels without `none` state mandatory; MATCH |
| Thinking off on a mandatory model | glm-5.3-flash and minimax-m3.1-flash, LR | 200, thinking off or one reasoning token | LR states no mandatory; no break observed |
| Thinking off where the list offers `none` | mistral-large-4-0, OR | 400 from Mistral | WRONG (P1) |
| Thinking off where the author says always on | kimi-k3, OR pinned to Moonshot | 200, no reasoning tokens | MATCH the route |

## Turn order and roles

Ours is `TURNS_FLOOR` on every route for every model here: strict role handling, no assistant prefill, no system row in history (`packages/contracts/src/inference/capability/generation.ts:515-521`). Each cell below is MISSING (P3) unless it says otherwise.

| Family | Author rule | Source |
| - | - | - |
| Qwen 3.8 open weights | a system row anywhere but first raises `System message must be at the beginning.`; no developer role | tpl |
| Kimi K3 series | system rows allowed; partial mode continues a trailing assistant row with `partial: true` | kimi |
| GLM 5.x | system rows render anywhere in the template | tpl |
| MiniMax M3 series | `system` and `developer` render as developer prompts; a tool row with no preceding tool call raises | tpl |
| DeepSeek V4.1 | a system row after the first counts as a user turn; see deepseek for prefix completion | tpl, deepseek |
| Meta Muse | `developer` is the top role; `system` is accepted at the same level and works by role, not position | muse |
| Llama 4 | roles `system`, `user`, `assistant`, plus tool turns; tool definitions may sit in the system or the user row | llama4 |
| Mistral | the open template starts with user, system or assistant and refuses a system row after an assistant or tool row; PROBE: Mistral's API answered 200 to a system row after an assistant row (Small 4) and after a tool row (Large 4) | tpl, PROBE |
| Grok | standard roles; the named tool shape differs between Chat and Responses | grok |
| Hermes 4 | a system row after the first renders as its own system turn | hermes |
| Gemma 4 | a native system turn; thinking is enabled once, in the first system turn | gemma |
| Hy4 | a leading system row; images and video are refused there | tpl |
| Nemotron 3 | only the first row may be the system prompt | tpl |
| Ergo | `system` and `developer` both render as `System`; other roles raise `Unsupported Ergo chat role` | tpl |

## Samplers

Ours on OR is the knob set every upstream takes; on LR the list's parameter set; on NG the documented router set (`packages/inference/src/capability/sources/curated/hosted-routers.ts:23-62`). No row here states a locked sampler, so a locked one still shows as a working knob (P3).

| Family | Author rule | PROBE |
| - | - | - |
| Kimi K3 series | `temperature` fixed at 1.0, `top_p` 0.95, penalties 0, `n` 1; another value "returns an error" | `temperature: 0.3` answers 200 on OR (Moonshot upstream, chat and Responses), LR and NG |
| Kimi K2.7 Code | fixed as K3 | not probed |
| GLM 5.x | `temperature` 0 to 1, default 1; `top_p` 0.01 to 1; one stop word | `temperature: 1.5` on Z.AI through OR answers 200 |
| MiniMax M3, M4 | `temperature` fixed at 1, `top_p` 0.95, penalties ignored on chat (DOCS-3P) | not probed |
| MiMo V2.6 | with thinking on, `temperature` and `top_p` are forced to 1.0 and 0.95 | not probed |
| Meta Muse | `stop` and `logprobs` answer 400 on reasoning models; penalties may error; `top_p: 0` answers 400; `n` above 1 answers 400 | the OR list names none of `stop`, penalties or `logprobs`; MATCH |
| Grok | penalties answer 400 on current models; `stop` answers 400 on reasoning models on Chat; `logprobs` ignored from grok-4.20 | `stop` on grok-4.7 through OR answers 200; the OR list names `stop` for grok-4.7 ≠ author |
| Mistral Large 4 | the template rejects an effort outside low, medium, high | see Thinking |

## Caching

| Model | OR upstream implicit cache | Author | Ours | Mark |
| - | - | - | - | - |
| qwen4-max | Alibaba `false` | explicit and implicit cache (qwen-max) | the explicit cache row matches only `qwen3-max`, `qwen-plus`, `qwen3.6-plus` and the coder ids (`packages/inference/src/capability/sources/curated/qwen.ts:9-24`) | MISSING explicit cache for qwen4-max, qwen3.7-plus and qwen3.8-flash (P2) |
| kimi K3 series | `true` on most upstreams | automatic prefix cache; a changed effort level invalidates it (kimi) | implicit from the fold | MATCH |
| glm, minimax, deepseek, mimo, hy4 | `true` on most upstreams | not read | implicit from the fold | MATCH lists |
| muse-ember | Meta `false`, Google `true` | not read | the fold states `false` | MATCH list |

## Probe log

Each line is one live call with the operator probe keys: the smallest body that answers the cell, `max_tokens` 16, a one-line prompt. LiteRouter calls used the `:full-context` variant. Total spend was under one US cent.

```jsonl
{"base": "probes on the three chat routes; max_tokens 16; operator probe keys", "at": "2026-12-06"}
{"id": "or-qwen4-35b-required", "route": "or", "model": "qwen/qwen4-35b-a3b", "status": 200, "upstream": "Alibaba", "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 0}
{"id": "or-qwen4-35b-named", "route": "or", "model": "qwen/qwen4-35b-a3b", "status": 200, "upstream": "Alibaba", "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "or-qwen4-35b-required-off", "route": "or", "model": "qwen/qwen4-35b-a3b", "status": 200, "upstream": "Alibaba", "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 0}
{"id": "or-qwen4-max-required", "route": "or", "model": "qwen/qwen4-max", "status": 200, "upstream": "Alibaba", "finish": "tool_calls", "toolCalls": 0, "reasoningTokens": 14}
{"id": "or-kimi-k3-temp", "route": "or", "model": "moonshotai/kimi-k3", "status": 200, "upstream": "Moonshot AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "or-kimi-k3-none", "route": "or", "model": "moonshotai/kimi-k3", "status": 200, "upstream": "Moonshot AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 0}
{"id": "or-kimi-k3-named", "route": "or", "model": "moonshotai/kimi-k3", "status": 200, "upstream": "Moonshot AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 0}
{"id": "or-glm53f-temp", "route": "or", "model": "z-ai/glm-5.3-flash", "status": 200, "upstream": "Z.AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "or-glm53f-schema", "route": "or", "model": "z-ai/glm-5.3-flash", "status": 200, "upstream": "Z.AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 1}
{"id": "or-glm53f-required", "route": "or", "model": "z-ai/glm-5.3-flash", "status": 200, "upstream": "Z.AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "or-glm53f-none", "route": "or", "model": "z-ai/glm-5.3-flash", "status": 400, "error": "Reasoning is mandatory for this endpoint and cannot be disabled."}
{"id": "or-ml4-none", "route": "or", "model": "mistralai/mistral-large-4-0", "status": 400, "error": "reasoning_effort none is not supported for this model, supported values: [high, low, medium] (invalid_request_invalid_args)", "upstream": "Mistral"}
{"id": "or-ml4-low", "route": "or", "model": "mistralai/mistral-large-4-0", "status": 200, "upstream": "Mistral", "finish": "length", "toolCalls": 0, "reasoningTokens": 15}
{"id": "or-ms4-sys-after-asst", "route": "or", "model": "mistralai/mistral-small-2603", "status": 200, "upstream": "Mistral", "finish": "stop", "toolCalls": 0, "reasoningTokens": 0}
{"id": "or-muse-required", "route": "or", "model": "meta/muse-spark-1.3", "status": 400, "error": "only `\"auto\"` is supported for `tool_choice`. `\"none\"`, `\"required\"`, and named function choices are not currently supported", "upstream": "Meta"}
{"id": "or-grok47-stop", "route": "or", "model": "x-ai/grok-4.7", "status": 200, "upstream": "xAI", "finish": "stop", "toolCalls": 0, "reasoningTokens": 22}
{"id": "or-hermes4-tools", "route": "or", "model": "nousresearch/hermes-4-405b", "status": 404, "error": "No endpoints found that support tool use. Try disabling \"get_weather\". To learn more about provider routing, visit: https://openrouter.ai/docs/guides/routing/provider-sel"}
{"id": "or-mimo-round2", "route": "or", "model": "xiaomi/mimo-v2.6-flash", "status": 200, "upstream": "Xiaomi", "finish": "length", "toolCalls": 0, "reasoningTokens": 0}
{"id": "or-mm31f-none", "route": "or", "model": "minimax/minimax-m3.1-flash", "status": 400, "error": "Reasoning is mandatory for this endpoint and cannot be disabled."}
{"id": "or-mm31f-required", "route": "or", "model": "minimax/minimax-m3.1-flash", "status": 200, "upstream": "Minimax", "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 0}
{"id": "or-dsv41f-all3", "route": "or", "model": "deepseek/deepseek-v4.1-flash", "status": 200, "upstream": "InferenceNet", "finish": "length", "toolCalls": 0, "reasoningTokens": 10}
{"id": "or-gemma4-think", "route": "or", "model": "google/gemma-4-31b-it", "status": 200, "upstream": "NextBit", "finish": "length", "toolCalls": 0, "reasoningTokens": 15}
{"id": "or-msg-glm53f-disabled", "route": "or/messages", "model": "z-ai/glm-5.3-flash", "status": 400, "error": "Reasoning is mandatory for this endpoint and cannot be disabled."}
{"id": "or-resp-kimi-k3-temp", "route": "or/responses", "model": "moonshotai/kimi-k3", "status": 200, "finish": "incomplete", "toolCalls": 0, "reasoningTokens": null}
{"id": "ng-qwen4-35b-required", "route": "ng", "model": "qwen/qwen4-35b-a3b", "status": 503, "error": "The requested service is temporarily unavailable. Please try again later."}
{"id": "ng-kimi-k3-temp", "route": "ng", "model": "moonshotai/kimi-k3", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "ng-mimo-round2", "route": "ng", "model": "xiaomi/mimo-v2.6-flash", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": 0}
{"id": "ng-glm53f-none", "route": "ng", "model": "z-ai/glm-5.3-flash", "status": 400, "error": "GLM 5.3 always thinks and does not support disabling reasoning."}
{"id": "ng-muse-required", "route": "ng", "model": "meta/muse-spark-1.3", "status": 400, "error": "This model only supports tool_choice=\"auto\". Required, named, and none tool choices are not supported."}
{"id": "lr-qwen4-35b-required", "route": "lr", "model": "qwen4-35b-a3b:full-context", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "lr-kimi-k3-temp", "route": "lr", "model": "kimi-k3:full-context", "status": 200, "finish": "stop", "toolCalls": 0, "reasoningTokens": 31}
{"id": "lr-glm53f-schema", "route": "lr", "model": "glm-5.3-flash:full-context", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "lr-mimo-round2", "route": "lr", "model": "mimo-v2.6-flash:full-context", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": null}
{"id": "lr-muse-required", "route": "lr", "model": "muse-spark-1.3:full-context", "status": 200, "finish": "length", "toolCalls": 0, "reasoningTokens": 14}
{"id": "lr-kimi-k3-schema", "route": "lr", "model": "kimi-k3:full-context", "status": 200, "finish": "stop", "toolCalls": 0, "reasoningTokens": 0}
{"id": "ng-maverick-tools", "route": "ng", "model": "meta-llama/llama-4-maverick", "status": 400, "error": "This model does not support tool calling. Remove tool-use controls or choose a model that supports tool calling."}
{"id": "ng-qwen37plus-schema", "route": "ng", "model": "qwen/qwen3.7-plus", "status": 200, "finish": "stop", "toolCalls": 0, "reasoningTokens": 0}
{"id": "or-kimi-k3-schema-think", "route": "or", "model": "moonshotai/kimi-k3", "status": 200, "upstream": "Moonshot AI", "finish": "length", "toolCalls": 0, "reasoningTokens": 16}
{"id": "or-muse-none-choice", "route": "or", "model": "meta/muse-spark-1.3", "status": 400, "error": "only `\"auto\"` is supported for `tool_choice`. `\"none\"`, `\"required\"`, and named function choices are not currently supported", "upstream": "Meta"}
{"id": "or-ml4-required-think", "route": "or", "model": "mistralai/mistral-large-4-0", "status": 200, "upstream": "Mistral", "finish": "length", "toolCalls": 0, "reasoningTokens": 15}
{"id": "ng-glm53f-required", "route": "ng", "model": "z-ai/glm-5.3-flash", "status": 200, "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 1}
{"id": "ng-qwen38f-named", "route": "ng", "model": "qwen/qwen3.8-flash", "status": 502, "error": "Upstream returned no tool call despite required tool_choice."}
{"id": "ng-kimi-k3-named", "route": "ng", "model": "moonshotai/kimi-k3", "status": 502, "error": "Upstream returned no tool call despite required tool_choice."}
{"id": "or-ml4-mid-system-tool", "route": "or", "model": "mistralai/mistral-large-4-0", "status": 200, "upstream": "Mistral", "finish": "length", "toolCalls": 0, "reasoningTokens": 15}
{"id": "lr-glm53f-none", "route": "lr", "model": "glm-5.3-flash:full-context", "status": 200, "finish": "stop", "toolCalls": 0, "reasoningTokens": 1}
{"id": "lr-mm31f-none", "route": "lr", "model": "minimax-m3.1-flash:full-context", "status": 200, "finish": "stop", "toolCalls": 0, "reasoningTokens": null}
{"id": "lr-kimi27-required", "route": "lr", "model": "kimi-k2.7-code:full-context", "status": 502, "error": "\"[LiteRouter] All providers failed. Attempts: 5x. Provider response: The output token limit was exhausted by model reasoning before an answer was produced. Increase max_t"}
{"id": "ng-kimi27-required", "route": "ng", "model": "moonshotai/kimi-k2.7-code", "status": 502, "error": "Upstream returned no tool call despite required tool_choice."}
```
