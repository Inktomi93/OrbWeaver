---
kind: law
status: active
updated: 2026-12-07
---

# Model matrix — open and third-party families, thinking to caching

The second half of `docs/law/model-matrix-open-families.md`: thinking, combinations, turn order, samplers, caching and the probe log.
The cell legend, the author source keys and the table of how our record resolves each route are in the first file.

## Thinking

Cells give the effort levels, the default, and whether thinking can be turned off.
OR cells are the list's `reasoning` object as our reader keeps it: `all` means `supported_efforts` is null, so every level is offered, and `none` in the list becomes the off switch, never a level.
An LR row with `capabilities.reasoning` and no `reasoning_hint` resolves to thinking on with no levels. Replay is `none` unless a probe saw the route forward it (first file, resolution table).

| Model | OR | LR | NG | Author | Mark |
| - | - | - | - | - | - |
| qwen4-max | low/high/xhigh; def high; off ok | on, no levels | low/high/xhigh; off ok; also `:thinking` id | hybrid, on by default; `enable_thinking`, `thinking_budget` (qwen-think) | MATCH lists; LR: PROBE low, high and xhigh answer 200 with 72, 74 and 89 reasoning tokens, so no level shows an effect; ours offers none there: recorded |
| qwen3.8-flash | all; off ok | on, no levels | high; off ok | hybrid, on by default (qwen-think) | MATCH |
| qwen3.8-27b | low/medium/xhigh; def xhigh; off ok | on, no levels | on, no levels | the template takes `reasoning_effort` xhigh (default), medium, low and `enable_thinking` (tpl) | MATCH OR; LR, NG: PROBE low, medium and xhigh answer 200 with reasoning that does not rise with the level (LR 760/1147/840, NG 176/845/397), so no level shows an effect; ours offers none there: recorded |
| qwen4-35b-a3b | low/high/xhigh; def high; off ok | on, no levels | low/medium/high; off ok | not read | MATCH lists |
| qwen3.7-plus | all; off ok | - | high; off ok | hybrid, on by default | MATCH |
| kimi-k3.1-pro, kimi-k3 | low/high/max; def max; off ok | on, no levels | low/high/max; mandatory | always reasons, `low`/`high`/`max`, default `max`; `thinking` is not supported (kimi) | OR ≠ author on off; PROBE: OR effort `none` on the Moonshot upstream answers 200 with no reasoning tokens; ours MATCH each route |
| kimi-k2.7-code | all; mandatory | on, no levels | on, no levels | thinking and preserved thinking always on (kimi) | MATCH: PROBE LR effort `none` answers 502 `Reasoning must be enabled`, NG effort `none` still reasons; measured mandatory on both (`packages/inference/src/capability/sources/measured/literouter.ts`, `packages/inference/src/capability/sources/measured/nanogpt.ts`) |
| glm-5.4, glm-5.3, glm-5.3-flash | low/high/max; def max; mandatory | on, no levels | low/high/max; mandatory | forced thinking; `reasoning_effort` low/high/max, default max (glm) | MATCH OR and NG; LR MISSING mandatory, but PROBE: LR effort `none` answers 200 with thinking off |
| minimax-m4 | low\..max; def max; mandatory | on, no levels | low\..max; mandatory | always thinks; `thinking.type: disabled` answers 400 `requires adaptive thinking ... (2013)` (minimax, DOCS-3P) | MATCH: PROBE LR effort `none` still reasons; measured mandatory on LR |
| minimax-m3.1-flash | low\..max; def max; mandatory | on, no levels | low\..max; mandatory | always thinks, default max (qwen-think) | as minimax-m4; PROBE: LR effort `none` answers 200 |
| minimax-m3 | all; off ok | on, no levels | on, no levels; also `:thinking` id | `thinking` adaptive (default) or disabled (qwen-think) | MATCH |
| deepseek-v4.1-flash, -1017 | low/high/max; def high; off ok | on, no levels | low/high/max; off ok | the template takes low/medium/high/max or an integer 1-100 (tpl); see deepseek | MATCH lists |
| deepseek-v4-pro, v4-flash | high/xhigh; def high; off ok | on, no levels | high/max; off ok (v4-flash) | see deepseek | NG and OR name different top levels |
| llama models | none | none (3.3) | none | no reasoning (llama4) | MATCH |
| muse-spark-1.3 | minimal..max; def medium; mandatory | on, no levels | minimal..xhigh; mandatory | `none` answers 400; minimal..xhigh and `max`; default `high` (muse) | NG `max` MATCH: PROBE effort `max` answers 200 with reasoning, measured on NG; OR default ≠ author, unprobeable: a reply cannot show which level ran by default |
| muse-ember | minimal..max; def max; mandatory | on, no levels | minimal..max; mandatory | default `max` (muse) | MATCH |
| mistral-large-4-0 | high; def high; off ok | - | - | always reasons; `low`, `medium`, `high`, default `high`; `none` refused (mistral) | OR ≠ author; PROBE: effort `none` answers 400 `reasoning_effort none is not supported`, effort `low` answers 200; ours WRONG: an off turn sends `none` (P1), `low` and `medium` are not offered (P2) |
| mistral-medium-3-5 | high; def high; off ok | - | - | `high` or `none` (mistral) | MATCH |
| mistral-small-2603 | high; def high; default off | - | - | `high` or `none` (mistral) | MATCH |
| mistral-nemo | none | - | - | no reasoning | MATCH |
| grok-4.7 | low/medium/high/xhigh; def high; mandatory | on; curated levels and mandatory (`xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`) | low/medium/high/xhigh; mandatory | effort default high; `none` answers 400 (grok) | MATCH |
| grok-4.3 | low/medium/high; def low; off ok | on; curated low/medium/high/xhigh (`xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`) | on; curated levels as LR | reasoning page: `none` turns reasoning off, default low, `high` from grok-4.5 and `xhigh` from grok-4.6 (grok) | the curated row's `xhigh` ≠ the reasoning page, but xAI's model data lists it; PROBE: `xhigh` answers 200 with reasoning on LR and NG; ours MATCH the routes |
| grok-4.20 | all; default off | - | on, no levels | no effort control on this id (grok) | OR ≠ author; PROBE on the xAI upstream: effort `none` 0 reasoning tokens, `low` 598, `high` 918, so the route's levels act; ours MATCH OR |
| hermes-4-405b | all; not mandatory | - | - | thinking from the template flag `thinking=True` or a system prompt, off by default (hermes) | PROBE: on the one upstream (Nebius fp8) a reasoning turn returns its reasoning as untagged `content` prose, no `<think>` pair and no reasoning field; off or unset answers directly. Ours on OR: measured `enabled: false` (`packages/inference/src/capability/sources/measured/openrouter.ts`), so no turn turns it on; a reasoning channel for it is unprovable on this route |
| gemma-4-31b-it, 26b-a4b-it | all; default off | - | on, no levels; also `:thinking` id | `enable_thinking`, off by default (gemma) | MATCH; PROBE: OR `reasoning.enabled` returns reasoning |
| mimo-v2.6-flash, pro | all; not mandatory | on, no levels | high; off ok | `thinking.type` enabled or disabled, on by default (mimo) | MATCH |
| hy4-flash | all; off ok | on, no levels | high; off ok | the template takes `reasoning_effort` `no_think` or `high` (hy4) | MATCH |
| hy4 | low/high; def high; off ok | on, no levels | low/high; off ok | as hy4-flash | OR and NG list `low`, which the template refuses ≠; PROBE: OR `low` answers 200 with reasoning; ours MATCH the route |
| nemotron-3-ultra | medium/high; def high; off ok | - | on, no levels; also `:thinking` id | `enable_thinking` on by default; `medium_effort` (nemotron) | MATCH |
| nemotron-3.5-super-vl | all; not mandatory | - | medium/high; off ok | as ultra | MATCH lists |
| ernie-5.5-flash-preview | low/medium/high; def high; off ok | - | - | not read | MATCH list |
| ergo-1.0 | all; mandatory | - | low\..max; mandatory | the template takes `enable_thinking` (tpl) | MATCH lists |

Replay rules the authors state:

| Family | Author rule | Ours |
| - | - | - |
| Kimi K3 series | preserved thinking always on; pass the whole assistant message back, `reasoning_content` included (kimi) | MISSING: replay `none` (P2) |
| GLM 5.4 | `clear_thinking` defaults to `false`, so prior `reasoning_content` is kept and must come back unedited and in order (glm) | MISSING (P2) |
| MiniMax M4 | return the full assistant message with `reasoning_content` and `tool_calls`; a tool turn may have no thinking (minimax) | PROBE: a padded reasoning reaches the model on OR and NG; MATCH there (`packages/inference/src/capability/sources/measured/openrouter.ts`, `packages/inference/src/capability/sources/measured/nanogpt.ts`); LR drops it, as for every family |
| MiMo V2.6 | a tool round without `reasoning_content` "will return a 400 error" while thinking (mimo) | PROBE: round two without it answers 200 on OR, LR and NG; MISSING (P2) |
| DeepSeek V4 | see deepseek: the 400 threat is contradicted by its probe | OR `text` (measured); NG drops a replayed reasoning (PROBE `ng-deepseek-v4-flash-replay` 346/346), so `none` there MATCH |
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
| `required` while thinking | minimax-m3.1-flash, OR pinned to Minimax | 200, a tool call | fold states it refused because other upstreams refuse the form, and an unpinned turn can reach them; MATCH the route |
| `required` or `none` | muse-spark-1.3, OR pinned to Meta; NG | 400 `only "auto" is supported for tool_choice`; LR 200 | OR WRONG, NG MISSING (P1) |
| Schema while thinking | kimi-k3, OR pinned to Moonshot, effort low | 200 | MATCH |
| Schema with mandatory thinking | glm-5.3-flash, OR pinned to Z.AI; LR | OR 200, JSON that fits the schema; LR 200 with keys outside the schema (`lr-glm-5.3-flash-schema`) | MATCH: schema on OR, none on LR |
| Tools, schema and thinking at once | deepseek-v4.1-flash, OR | 200 | MATCH |
| Thinking off on a mandatory model | glm-5.3-flash and minimax-m3.1-flash, OR | 400 `Reasoning is mandatory for this endpoint and cannot be disabled.`, from OpenRouter before any upstream | mandatory from the list clamps the off up; MATCH |
| Thinking off on a mandatory model | glm-5.3-flash, OR Messages, `thinking: disabled` | 400, the same message in the Anthropic envelope | as chat |
| Thinking off on a mandatory model | glm-5.3-flash, NG | 400 `reasoning_required` | NG levels without `none` state mandatory; MATCH |
| Thinking off on a mandatory model | glm-5.3-flash and minimax-m3.1-flash, LR | 200, thinking off or one reasoning token | LR states no mandatory; no break observed |
| Thinking off where the list offers `none` | mistral-large-4-0, OR | 400 from Mistral | WRONG (P1) |
| Thinking off where the author says always on | kimi-k3, OR pinned to Moonshot | 200, no reasoning tokens | MATCH the route |

## Turn order and roles

Ours is `TURNS_FLOOR` on every route for every model here: strict role handling, no assistant prefill, no system row in history (`TURNS_FLOOR` in `packages/contracts/src/inference/capability/generation.ts`). This is deliberate: a turns cell is derived from a measured wire shape and never guessed (D69), and an author's template does not show what a router's upstream renders. The floor only folds or merges rows the author would take. Each row below records the author rule; a route probe that measures a cell raises it.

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

Ours on OR is the knob set every upstream takes; on LR the list's parameter set; on NG the documented router set (`packages/inference/src/capability/sources/curated/hosted-routers.ts`). A locked sampler is stated where a probe showed it ignored: `offOnlySamplers` on OR for MiniMax M4 and MiMo V2.6 Flash (`packages/inference/src/capability/sources/measured/openrouter.ts`).

| Family | Author rule | PROBE |
| - | - | - |
| Kimi K3 series | `temperature` fixed at 1.0, `top_p` 0.95, penalties 0, `n` 1; another value "returns an error" | `temperature: 0.3` answers 200 on OR (Moonshot upstream, chat and Responses), LR and NG; on OR temperature 0 three times gave one reply and 1.5 gave three, so the knob acts there; ours MATCH |
| Kimi K2.7 Code | fixed as K3 | not probed |
| GLM 5.x | `temperature` 0 to 1, default 1; `top_p` 0.01 to 1; one stop word | `temperature: 1.5` on Z.AI through OR answers 200; unprobeable whether Z.AI clamps it: no reply shows a temperature above 1 from one at 1; recorded |
| MiniMax M3, M4 | `temperature` fixed at 1, `top_p` 0.95, penalties ignored on chat (DOCS-3P) | M4 on OR: temperature 0 three times gave three replies; `stop` acts; ours MATCH: `offOnlySamplers` with mandatory thinking drops temperature and top-p every turn |
| MiMo V2.6 | with thinking on, `temperature` and `top_p` are forced to 1.0 and 0.95 | OR: temperature 0 gave three replies with thinking on and one with it off; ours MATCH: `offOnlySamplers` |
| Meta Muse | `stop` and `logprobs` answer 400 on reasoning models; penalties may error; `top_p: 0` answers 400; `n` above 1 answers 400 | the OR list names none of `stop`, penalties or `logprobs`; MATCH |
| Grok | penalties answer 400 on current models; `stop` answers 400 on reasoning models on Chat; `logprobs` ignored from grok-4.20 | `stop` on grok-4.7 through OR answers 200; the OR list names `stop` for grok-4.7 ≠ author |
| Mistral Large 4 | the template rejects an effort outside low, medium, high | see Thinking |

## Caching

| Model | OR upstream implicit cache | Author | Ours | Mark |
| - | - | - | - | - |
| qwen4-max, qwen3.7-plus, qwen3.8-flash | Alibaba `false` | explicit and implicit cache (qwen-max); Alibaba's context-cache page lists all three under explicit cache | the OpenRouter explicit cache row in `packages/inference/src/capability/sources/curated/qwen.ts`; PROBE: a `cache_control` block on the Alibaba upstream reads back as `cached_tokens` on the second call | MATCH on OR |
| kimi K3 series | `true` on most upstreams | automatic prefix cache; a changed effort level invalidates it (kimi) | implicit from the fold | MATCH |
| glm, minimax, deepseek, mimo, hy4 | `true` on most upstreams | not read | implicit from the fold | MATCH lists |
| muse-ember | Meta `false`, Google `true` | not read | the fold states `false` | MATCH list |

## Probe log

Each line is one live call with the operator probe keys: the smallest body that answers the cell, `max_tokens` 16 unless the line states another, a one-line prompt. LiteRouter calls used the `:full-context` variant. Each dated batch spent under ten US cents.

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
{"base": "probes for the open P2 cells; one-line prompt unless noted; operator probe keys", "at": "2026-12-07"}
{"id": "or-glm-5.4-max200k", "route": "or", "model": "z-ai/glm-5.4", "max_tokens": 200000, "status": 200, "requestId": "gen-1796630744-G6M1kyvJyrL2lf0yy6o6", "upstream": "Modal", "finish": "stop"}
{"id": "or-glm-5.3-max200k", "route": "or", "model": "z-ai/glm-5.3", "max_tokens": 200000, "status": 200, "requestId": "gen-1796630744-f2QTp1gieq3CAXloxDys", "upstream": "Wafer", "finish": "stop"}
{"id": "lr-glm-5.4-max200k", "route": "lr", "model": "glm-5.4:full-context", "max_tokens": 200000, "status": 200, "requestId": "chatcmpl-j4w5ka2dech", "finish": "stop"}
{"id": "lr-glm-5.3-max200k", "route": "lr", "model": "glm-5.3:full-context", "max_tokens": 200000, "status": 200, "requestId": "chatcmpl-eblpmyhh6xm", "finish": "stop"}
{"id": "lr-glm-5.4-schema", "route": "lr", "model": "glm-5.4:full-context", "response_format": "json_schema strict {city, country}", "status": 200, "requestId": "chatcmpl-x6yx72tjedf", "finish": "stop", "keys": ["city", "country"]}
{"id": "lr-glm-5.3-flash-schema", "route": "lr", "model": "glm-5.3-flash:full-context", "response_format": "json_schema strict {city, country}", "status": 200, "requestId": "chatcmpl-ev56q03utzi", "finish": "stop", "keys": ["capital", "country"], "fenced": true}
{"id": "or-minimax-m4-schema", "route": "or", "model": "minimax/minimax-m4", "response_format": "json_schema strict {city, country}", "status": 200, "requestId": "gen-1796630767-sF0CMudekRXI7Hz3JOyH", "upstream": "Minimax", "keys": ["capital", "country"]}
{"id": "lr-minimax-m4-schema", "route": "lr", "model": "minimax-m4:full-context", "response_format": "json_schema strict {city, country}", "status": 200, "requestId": "chatcmpl-0gleexio89nm", "keys": ["capital", "country"]}
{"id": "ng-minimax-m4-schema", "route": "ng", "model": "minimax/minimax-m4", "response_format": "json_schema strict {city, country}", "status": [503, 503, 503], "requestId": ["req_9c2ad4f8-fc91-4635-9f7b-2e26fe8265c5", "req_7e650a8f-f4c6-457b-8fa5-172ccc0306c2", "req_af3de4d1-252a-4409-addf-f1c4ae86c7c3"], "error": "Service temporarily unavailable. Please try again later."}
{"id": "or-minimax-m4-replay", "route": "or", "model": "minimax/minimax-m4", "field": "reasoning", "prompt_tokens": {"with": 4004, "without": 483}, "requestId": ["gen-1796630773-eLl6qKnbWLVCMPhTorHj", "gen-1796630775-hVxO9CGeghpUucMrFrlw"]}
{"id": "ng-minimax-m4-replay", "route": "ng", "model": "minimax/minimax-m4", "field": "reasoning_content", "prompt_tokens": {"with": 4004, "without": 483}, "requestId": ["chatcmpl-f0d83cfc-d932-40fd-924d-7789ded4e892", "chatcmpl-dd3e1f08-937b-4fbb-8aac-83e350996dd4"]}
{"id": "or-qwen4-max-cache", "route": "or", "model": "qwen/qwen4-max", "provider.order": ["Alibaba"], "cache_write_tokens": [5185, 0], "cached_tokens": [0, 5185], "requestId": ["gen-1796630779-G0ZGeGvokQFt12RaS6Iu", "gen-1796630782-wwkb262v5VJGhrQ2g7LJ"]}
{"id": "or-qwen3.7-plus-cache", "route": "or", "model": "qwen/qwen3.7-plus", "provider.order": ["Alibaba"], "cache_write_tokens": [5173, 0], "cached_tokens": [0, 5173], "requestId": ["gen-1796630784-KvowXf5mf40MJCO1LDL0", "gen-1796630786-IfTkY9LUG6oFyAjioeu8"]}
{"id": "or-qwen3.8-flash-cache", "route": "or", "model": "qwen/qwen3.8-flash", "provider.order": ["Alibaba"], "cache_write_tokens": [0, 0], "cached_tokens": [0, 5173], "requestId": ["gen-1796630788-JVn95MTxbkypifFuiJoM", "gen-1796630789-8mgcX1KwvFhk6L3LIV1C"]}
{"id": "or-qwen3.6-plus-cache", "route": "or", "model": "qwen/qwen3.6-plus", "control": true, "provider.order": ["Alibaba"], "cache_write_tokens": [5173, 0], "cached_tokens": [0, 5173], "requestId": ["gen-1796630791-TFOp6VEwSrc4PoPUEXp8", "gen-1796630792-c1DSA3uNnTVHIAvmjt9W"]}
{"id": "ng-qwen38f-required-think", "route": "ng", "model": "qwen/qwen3.8-flash", "reasoning_effort": "high", "max_tokens": 2048, "status": 200, "requestId": "chatcmpl-088a6c90-e788-43c9-9600-e877017a7fea", "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 17}
{"id": "ng-qwen38f-named-think", "route": "ng", "model": "qwen/qwen3.8-flash", "reasoning_effort": "high", "max_tokens": 2048, "status": 200, "requestId": "chatcmpl-29f0ffe1-838a-478a-8236-f718d7af7a49", "finish": "tool_calls", "toolCalls": 1, "reasoningTokens": 16}
{"id": "lr-grok43-xhigh", "route": "lr", "model": "grok-4.3:full-context", "reasoning_effort": "xhigh", "max_tokens": 64, "status": 200, "requestId": "chatcmpl-uzrozvyhua", "reasoningTokens": 61}
{"id": "lr-grok43-high", "route": "lr", "model": "grok-4.3:full-context", "reasoning_effort": "high", "max_tokens": 64, "status": 200, "requestId": "chatcmpl-ts2lscdsr4p", "reasoningTokens": 61}
{"id": "ng-grok43-xhigh", "route": "ng", "model": "x-ai/grok-4.3", "reasoning_effort": "xhigh", "max_tokens": 64, "status": 200, "requestId": "chatcmpl-1d02a7fb-b4e0-4389-83b4-045722f82d97", "reasoningTokens": 72}
{"id": "ng-grok43-high", "route": "ng", "model": "x-ai/grok-4.3", "reasoning_effort": "high", "max_tokens": 64, "status": 200, "requestId": "chatcmpl-125ff305-3564-410f-b2af-9a9ac60dae21", "reasoningTokens": 178}
{"base": "probes for the open P3 cells; operator probe keys; max_tokens as stated", "at": "2026-12-07"}
{"id": "or-qwen4-max-parallel", "route": "or", "model": "qwen/qwen4-max", "status": 200, "requestId": "gen-1796632001-wC0CJiZJ9KcSwjKBcVMe", "upstream": "Alibaba", "toolCalls": 2}
{"id": "or-qwen3.8-flash-parallel", "route": "or", "model": "qwen/qwen3.8-flash", "status": 200, "requestId": "gen-1796632003-PWfUzXowcUOvCLt2Ch4z", "upstream": "Alibaba", "toolCalls": 2}
{"id": "or-qwen3.8-27b-parallel", "route": "or", "model": "qwen/qwen3.8-27b", "status": 200, "requestId": "gen-1796632004-sZvET5mJhmzkJVIH0jRq", "upstream": "River", "toolCalls": 2}
{"id": "or-qwen3.7-plus-parallel", "route": "or", "model": "qwen/qwen3.7-plus", "status": 200, "requestId": "gen-1796632005-O025nYzye0z2uh38HTy1", "upstream": "Alibaba", "toolCalls": 2}
{"id": "or-mistral-large-4-0-parallel", "route": "or", "model": "mistralai/mistral-large-4-0", "status": 200, "requestId": "gen-1796632008-uMLWTM8PVwgj4aeENOdn", "upstream": "Mistral", "toolCalls": 2}
{"id": "or-qwen3.7-plus-required-think", "route": "or", "model": "qwen/qwen3.7-plus", "reasoning.effort": "high", "status": 200, "requestId": "gen-1796632010-55CVfcjSnCWwPc8vdQgK", "upstream": "Alibaba", "toolCalls": 1, "reasoningTokens": 118}
{"id": "lr-minimax-m3.1-flash-schema", "route": "lr", "model": "minimax-m3.1-flash:full-context", "status": 200, "requestId": "chatcmpl-8xdluv7pb17", "keys": ["capital", "country"]}
{"id": "lr-hy4-schema", "route": "lr", "model": "hy4:full-context", "status": 200, "requestId": "chatcmpl-uahv8y4utck", "keys": ["city", "country"]}
{"id": "lr-hy4-flash-schema", "route": "lr", "model": "hy4-flash:full-context", "status": 200, "requestId": "chatcmpl-dv5nsxicnp5", "keys": ["capital", "country"]}
{"id": "lr-kimi27-none", "route": "lr", "model": "kimi-k2.7-code:full-context", "reasoning_effort": "none", "status": 502, "error": "Reasoning must be enabled for this endpoint and cannot be turned off."}
{"id": "ng-kimi27-none", "route": "ng", "model": "moonshotai/kimi-k2.7-code", "reasoning_effort": "none", "status": 200, "requestId": "chatcmpl-d1130556-e163-442e-af02-2c4919980274", "reasoningTokens": 28}
{"id": "or-kimi27-replay", "route": "or", "model": "moonshotai/kimi-k2.7-code", "field": "reasoning", "prompt_tokens": {"with": 3613, "without": 93}, "requestId": ["gen-1796632061-zADGoHaZSUiJ181EkskV", "gen-1796632062-laYFKVW22YMNABBlP7iw"]}
{"id": "ng-kimi27-replay", "route": "ng", "model": "moonshotai/kimi-k2.7-code", "field": "reasoning_content", "prompt_tokens": {"with": 3613, "without": 93}, "requestId": ["chatcmpl-8a0eb784-ddc1-463d-a85a-c53f335012c1", "chatcmpl-78281039-0596-4821-bc67-6d5601b58845"]}
{"id": "lr-minimax-m4-replay", "route": "lr", "model": "minimax-m4:full-context", "field": "reasoning_content", "prompt_tokens": {"with": 469, "without": 469}, "requestId": ["chatcmpl-jhbt0v712fj", "chatcmpl-5v5tjgev6x"]}
{"id": "lr-minimax-m4-none", "route": "lr", "model": "minimax-m4:full-context", "reasoning_effort": "none", "status": 200, "requestId": "chatcmpl-03oyhjef3ptk", "reasoningTokens": 16}
{"id": "ng-muse-max", "route": "ng", "model": "meta/muse-spark-1.3", "reasoning_effort": "max", "status": 200, "requestId": "chatcmpl-a1db9e64-6a7f-431a-9074-dd50292cb643", "reasoningTokens": 254}
{"id": "or-grok-4.20-effort", "route": "or", "model": "x-ai/grok-4.20", "upstream": "xAI", "reasoning.effort": ["none", "low", "high"], "status": [200, 200, 200], "reasoningTokens": [0, 598, 918], "requestId": ["gen-1796632076-WzrmViU21epCk9uGp3Mq", "gen-1796632077-LFFfnrSlRM4nOoxeySTX", "gen-1796632081-dTEitOKdL6pBRFSGOaWt"]}
{"id": "or-hermes-4-405b-effort", "route": "or", "model": "nousresearch/hermes-4-405b", "upstream": "Nebius", "reasoning.effort": ["low", "high"], "status": [200, 200], "reasoningTokens": [0, 0], "note": "both replies open with the reasoning inline in content", "requestId": ["gen-1796632088-WzKcyfsOOP1o0wVDyNVp", "gen-1796632118-hkDfmyS1xFuvhOsO7173"]}
{"id": "or-hy4-effort", "route": "or", "model": "tencent/hy4", "reasoning.effort": ["low", "high"], "status": [200, 200], "reasoningTokens": [883, 727], "upstream": ["Together", "DeepInfra"], "requestId": ["gen-1796632150-auabpjXymtGiSWkzz41x", "gen-1796632157-sWhJ17XO5rxwHqR3FRtf"]}
{"id": "or-kimi-k3-temp", "route": "or", "model": "moonshotai/kimi-k3", "reasoning.effort": "low", "temperature": [0, 1.5], "distinctReplies": [1, 3], "requestId": ["gen-1796632164-3o2yS9sDNoT4gJ7cErBv", "gen-1796632167-lQadaGEwMUTxeESKPMZc"]}
{"id": "or-minimax-m4-temp", "route": "or", "model": "minimax/minimax-m4", "reasoning.effort": "low", "temperature": [0, 1.5], "distinctReplies": [3, 3], "requestId": ["gen-1796632169-tKlDdmXTJp5TzN1CGvey", "gen-1796632172-QadBcUpz1rkphKFvI2mH"]}
{"id": "or-mimo-v2.6-flash-temp", "route": "or", "model": "xiaomi/mimo-v2.6-flash", "reasoning.effort": "low", "temperature": [0, 1.5], "distinctReplies": [3, 3], "requestId": ["gen-1796632176-L7vYKem47gw8VF1imsN6", "gen-1796632178-svE3Qqn3XZQqYQCy9xg5"]}
{"id": "or-mimo-v2.6-flash-off-temp", "route": "or", "model": "xiaomi/mimo-v2.6-flash", "reasoning.effort": "none", "temperature": [0, 1.5], "distinctReplies": [1, 3], "requestId": ["gen-1796632232-BLmx4DKIv6ppEnQsqKx7", "gen-1796632234-dEHcMKlESelFcyVe35RV"]}
{"id": "or-minimax-m4-stop", "route": "or", "model": "minimax/minimax-m4", "stop": ["five"], "status": 200, "requestId": "gen-1796632248-3ywnmJzY1Axu0rMXOjZL", "content": "one, two, three, four,", "finish": "stop"}
{"id": "ng-deepseek-v4-flash-replay", "route": "ng", "model": "deepseek/deepseek-v4-flash", "field": "reasoning_content", "prompt_tokens": {"with": 346, "without": 346}, "requestId": ["chatcmpl-b9b11ef3-550e-4930-8f98-d895be93a165", "chatcmpl-dc5e96eb-3e93-41c6-82bd-1376cdbad7d9"]}
{"id": "lr-qwen4-max-effort", "route": "lr", "model": "qwen4-max:full-context", "reasoning_effort": ["low", "high", "xhigh"], "status": [200, 200, 200], "reasoningTokens": [72, 74, 89], "requestId": ["chatcmpl-01xw66lawajk", "chatcmpl-zgwaopf8i", "chatcmpl-dd08513ebm9"]}
{"id": "ng-qwen3.8-27b-effort", "route": "ng", "model": "qwen/qwen3.8-27b", "reasoning_effort": ["low", "medium", "xhigh"], "status": [200, 200, 200], "reasoningTokens": [176, 845, 397], "requestId": ["chatcmpl-7d60da86-6d55-4d3b-9668-7d5284fbf557", "chatcmpl-9d95a974-3a50-4877-aef9-28e16f5fe270", "chatcmpl-e3753602-bb92-456c-8697-bfc40fa0176e"]}
{"id": "lr-qwen3.8-27b-effort", "route": "lr", "model": "qwen3.8-27b:full-context", "reasoning_effort": ["low", "medium", "xhigh"], "status": [200, 200, 200], "reasoningTokens": [760, 1147, 840], "requestId": ["chatcmpl-lbti7kr0cs", "chatcmpl-7f0emr9td3c", "chatcmpl-ei63faknd98"]}
{"id": "or-hermes-4-405b-tags", "route": "or", "model": "nousresearch/hermes-4-405b", "upstream": "Nebius", "reasoning.effort": "low", "status": [200, 200], "requestId": "gen-1796633398-SGwCZ0Rnpsk7wTQCodcb", "note": "generated and streamed: content opens with the reasoning, no <think> or </think> text, no reasoning delta, reasoning_tokens 0"}
{"id": "or-hermes-4-405b-off", "route": "or", "model": "nousresearch/hermes-4-405b", "upstream": "nebius/fp8", "reasoning": [{"effort": "low"}, {"enabled": false}], "status": [200, 200], "requestId": ["gen-1796633443-4UcfaZwjfIRIguesKFMO", "gen-1796633453-NuILjELjthouivxqPpit"], "contentLength": [1270, 69]}
{"id": "or-hermes-4-405b-unset", "route": "or", "model": "nousresearch/hermes-4-405b", "status": [200, 200], "requestId": ["gen-1796633466-qbXj8UtuaJQHdLJcmgW4", "gen-1796633467-0MGkguixEGn7tEyG7ep0"], "contentLength": [69, 69]}
```
