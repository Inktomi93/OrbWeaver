---
kind: law
status: active
updated: 2026-12-07
---

# Model matrix — open and third-party families on the hosted routers

This matrix states, per model and per route, what OpenRouter, LiteRouter and NanoGPT list, what the model's author documents, and what our capability record resolves from those lists. Our cells report the rows under `packages/inference/src/capability/sources/`. Those rows are the truth, and no checker compares this doc with them.
It covers the newest Qwen, Kimi, GLM, MiniMax, DeepSeek, Llama, Meta Muse, Mistral, Grok, Hermes, Gemma and MiMo models, and the other chat models in OpenRouter's weekly usage ranking.
The second half (thinking, combinations, turns, samplers, caching and the probe log) is `docs/law/model-matrix-open-families-2.md`.
Router-level facts live in `docs/law/openrouter-api-surface.md`, `docs/law/literouter-api-surface.md` and `docs/law/nanogpt-api-surface.md`; this doc does not restate them.

## Reading the cells

- Routes: `OR` is OpenRouter chat completions, `LR` is LiteRouter chat completions, `NG` is NanoGPT chat completions. OpenRouter's Responses and Messages routes get their own cell only where a probe showed a difference.
- Tags: `LIST` is the router's model list, `DOCS` is the author's page or model card, `TPL` is the author's published chat template, `PROBE` is a live call recorded in the probe log of `docs/law/model-matrix-open-families-2.md`.
- `≠` marks a cell where a router's list disagrees with the author.
- Our marks: `MATCH` (we resolve what the vendor states), `MISSING` (we state nothing, so `GENERATION_FLOOR` or `TURNS_FLOOR` applies), `WRONG` (we state something different).
- A dash means the router does not list the model.
- Modalities: `T` text, `I` image, `V` video, `A` audio, `F` file or PDF.

## How our record resolves these models

Every family here reaches us only through the three routers or a custom endpoint; no builtin provider serves Moonshot, Z.AI, MiniMax, Mistral, xAI, Meta, Nous, Google Gemma, Xiaomi, Tencent, NVIDIA, Baidu or Amazon directly (`packages/contracts/src/inference/builtin-providers.ts`).

| Route | What our reader keeps | Where |
| - | - | - |
| OR | Window, output cap, modalities, `structured_outputs` as the schema vehicle, the reasoning object (efforts minus `none`, mandatory, default), samplers every upstream takes | `generationPatchOf` in `packages/inference/src/capability/sources/advertised/openrouter.ts` |
| OR | Tool forms: a form is stated refused when any upstream that takes `tools` lacks `tool_choice` or flags that form false; parallel only when every such upstream lists `parallel_tool_calls` | `toolFactsOf` in `packages/inference/src/capability/sources/advertised/openrouter.ts` |
| OR | Effort list: `supported_efforts` null means every level | `packages/inference/src/capability/sources/advertised/openrouter.ts` |
| LR | Window by variant, output cap, modalities, `tools` as parallel `false` with no forms, `structured_output: true` as schema, reasoning levels only from `reasoning_hint`, the parameter list as the sampler set | `literouterModel` in `packages/inference/src/catalog/readers/literouter.ts` |
| NG | Window, output cap, modalities, `tool_calling` with its parallel flag and no forms, `structured_output: true` as schema, `reasoning_efforts` as levels (no `none` means mandatory) | `nanoGptModel` in `packages/inference/src/catalog/readers/nanogpt.ts` |
| LR, NG | A list's `structured_output: false` states the EMPTY SET: a family row's schema claim cannot outlive it, and only a measured row — a probe answering 200 — restores a schema vehicle | `packages/inference/src/capability/sources/advertised/openai-compat.ts` + `STRUCTURED` in `tests/inference/resolve/router-model-facts.int.test.ts` |
| all | Curated family rows under the advertised tier: Qwen tools parallel `true` and schema for every id matching `(^\|/)qwen` | `qwenRows` in `packages/inference/src/capability/sources/curated/qwen.ts` |
| all | Curated reasoning `none` for `^(meta-llama/)?llama`, `^mistralai/`, `^(x-ai/)?grok`, `^deepseek/`; the advertised reasoning object replaces it where a list states one | `metaRows` in `packages/inference/src/capability/sources/curated/meta.ts`, `mistralRows` in `packages/inference/src/capability/sources/curated/mistral.ts`, `xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`, `deepseekRows` in `packages/inference/src/capability/sources/curated/deepseek.ts` |
| all | Grok effort levels, mandatory flag and windows by id | `xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts` |
| all | Turn cells: no row for any family here, so `TURNS_FLOOR` (strict, no prefill, no system rows in history) | `TURNS_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` |
| OR, NG | Reasoning replay `text` where a probe saw the route forward a replayed reasoning; every other model and route keeps `REASONING_REPLAY_FLOOR` (`none`) and carry turns off | `packages/inference/src/capability/sources/measured/openrouter.ts`, `packages/inference/src/capability/sources/measured/nanogpt.ts`, `REASONING_REPLAY_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` |
| all | An unstated output cap falls to the floor's 4096, marked assumed | `GENERATION_FLOOR` in `packages/contracts/src/inference/capability/generation.ts` |

## Author sources

| Key | Author source |
| - | - |
| qwen-fc | `https://help.aliyun.com/en/model-studio/qwen-function-calling` |
| qwen-think | `https://help.aliyun.com/en/model-studio/deep-thinking` |
| qwen-so | `https://help.aliyun.com/en/model-studio/qwen-structured-output` |
| qwen-max | `https://www.alibabacloud.com/help/en/model-studio/qwen4-max` |
| kimi | `https://platform.kimi.ai/docs/api/models-overview`, `https://platform.kimi.ai/docs/guide/use-tool-choice`, `https://platform.kimi.ai/docs/guide/use-thinking-models`, `https://platform.kimi.ai/docs/api/chat` |
| glm | `https://docs.z.ai/api-reference/llm/chat-completion`, `https://docs.z.ai/guides/capabilities/thinking-mode` |
| minimax | `https://platform.minimax.io/docs/guides/text-m3-function-call`; the M4 refusal text is quoted by a third party at `https://aihubmix.com/blog/minimax-m3-to-m4-migration-which-api-parameters-to-change` (tag `DOCS-3P`) |
| deepseek | `docs/law/deepseek-api-surface.md` |
| llama4 | `https://github.com/meta-llama/llama-models/blob/main/models/llama4/prompt_format.md` |
| muse | `https://dev.meta.ai/docs/reasoning`, `https://dev.meta.ai/docs/tool-calling`, `https://dev.meta.ai/docs/protocols/chat-completions` |
| mistral | `https://docs.mistral.ai/inference/conversations/reasoning`, `https://docs.mistral.ai/inference/conversations/function-calling`, `https://docs.mistral.ai/resources/known-limitations` |
| grok | `https://docs.x.ai/developers/tools/function-calling`, `https://docs.x.ai/developers/model-capabilities/text/reasoning`, `https://docs.x.ai/developers/rest-api-reference/inference/chat-completions` |
| hermes | `https://huggingface.co/NousResearch/Hermes-4-405B` and its `chat_template.jinja` |
| gemma | `https://ai.google.dev/gemma/docs/core/prompt-formatting-gemma4`, `https://ai.google.dev/gemma/docs/capabilities/thinking`, `https://ai.google.dev/gemma/docs/capabilities/text/function-calling-gemma4` |
| mimo | `https://platform.xiaomimimo.com/docs/en-US/usage-guide/passing-back-reasoning_content` |
| hy4 | `https://huggingface.co/tencent/Hy4` `chat_template.jinja`, `https://www.tencentcloud.com/document/product/1300/80695` |
| nemotron | `https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b/modelcard` and the Hugging Face `chat_template.jinja` |
| tpl | The `chat_template.jinja` of each open-weight Hugging Face repo OpenRouter names in `hugging_face_id` |

## Models in scope

The rank is OpenRouter's `?order=top-weekly` position; its markdown view lists 30 rows, so ranks past 30 are not stated.
Ranked models from Anthropic, OpenAI and Google Gemini belong to their own vendor matrices.
`typesafe/jev-1.13` and `typesafe/jev-1.14` output `decisions`, not chat, and `meta/muse-spark-1.3-contributor` is absent from the chat list, so they have no rows.

| OR id | Rank | LR id | NG id | Notes |
| - | - | - | - | - |
| `qwen/qwen4-max` | - | `qwen4-max` | same as OR | closed weights; NG also lists `:thinking` |
| `qwen/qwen3.8-flash` | - | `qwen3.8-flash` | same | |
| `qwen/qwen3.8-27b` | - | `qwen3.8-27b` | same | NG also lists `:thinking` |
| `qwen/qwen4-35b-a3b` | - | `qwen4-35b-a3b` | same | NG answered 503 `all_fallbacks_failed` twice (PROBE) |
| `qwen/qwen3.7-plus` | - | - | same | NG also lists `:thinking` |
| `moonshotai/kimi-k3.1-pro` | 8 | `kimi-k3.1-pro` | same | |
| `moonshotai/kimi-k3` | - | `kimi-k3` | same | |
| `moonshotai/kimi-k2.7-code` | - | `kimi-k2.7-code` | same | |
| `z-ai/glm-5.4` | - | `glm-5.4` | same | NG also lists `:thinking` |
| `z-ai/glm-5.3` | 10 | `glm-5.3` | same | NG also lists `:thinking` |
| `z-ai/glm-5.3-flash` | 4 | `glm-5.3-flash` | same | |
| `minimax/minimax-m4` | - | `minimax-m4` | same | closed weights |
| `minimax/minimax-m3.1-flash` | 7 | `minimax-m3.1-flash` | same | |
| `minimax/minimax-m3` | - | `minimax-m3` | same | NG also lists `:thinking` |
| `deepseek/deepseek-v4.1-flash` | 2 | `deepseek-v4.1-flash` | same | |
| `deepseek/deepseek-v4.1-flash-1017` | 1 | `deepseek-v4.1-flash-1017` | same | |
| `deepseek/deepseek-v4-pro` | - | `deepseek-v4-pro` | - | |
| `deepseek/deepseek-v4-flash` | 24 | `deepseek-v4-flash` | same | |
| `meta-llama/llama-4-maverick` | - | - | same | |
| `meta-llama/llama-4-scout` | - | - | same | |
| `meta-llama/llama-3.3-70b-instruct` | - | `llama-3.3-70b-instruct` | same | |
| `meta/muse-spark-1.3` | - | `muse-spark-1.3` | same | closed weights |
| `meta/muse-ember` | 29 | `muse-ember` | same | closed weights |
| `mistralai/mistral-large-4-0` | - | - | - | |
| `mistralai/mistral-medium-3-5` | - | - | - | OR `expiration_date` `2027-01-31` |
| `mistralai/mistral-small-2603` | - | - | - | |
| `mistralai/mistral-nemo` | - | - | - | |
| `x-ai/grok-4.7` | - | `grok-4.7` | same | closed weights |
| `x-ai/grok-4.3` | - | `grok-4.3` | same | |
| `x-ai/grok-4.20` | - | - | same | |
| `nousresearch/hermes-4-405b` | - | - | - | one OR upstream (Nebius) |
| `google/gemma-4-31b-it` | - | - | same | NG also lists `:thinking` |
| `google/gemma-4-26b-a4b-it` | - | - | same | NG also lists `:thinking` |
| `xiaomi/mimo-v2.6-flash` | 20 | `mimo-v2.6-flash` | same | |
| `xiaomi/mimo-v2.6-pro` | - | `mimo-v2.6-pro` | same | |
| `tencent/hy4-flash` | 3 | `hy4-flash` | same | |
| `tencent/hy4` | 30 | `hy4` | same | |
| `nvidia/nemotron-3-ultra-550b-a55b` | 9 (`:free`) | - | same | NG also lists `:thinking` |
| `nvidia/nemotron-3.5-super-vl` | 16 (`:free`) | - | same | |
| `baidu/ernie-5.5-flash-preview:free` | 14 | - | - | |
| `amazon/ergo-1.0` | 23 | - | same | |

LiteRouter serves each id also under the variants `docs/law/literouter-api-surface.md` names; the cells below read the base row, and a probe uses `:full-context`.

## Limits

Window and output cap as `window/output` tokens (LIST). OpenRouter's model row states the largest upstream; a request with `max_tokens` routes only to upstreams that serve it. "unstated" means our cap falls to the assumed 4096.

| Model | OR | LR | NG | Author (DOCS) | Mark |
| - | - | - | - | - | - |
| qwen4-max | 1000000/131072 | 1000000/131072 | 1000000/131072 | window 1,000,000; input 991,808; output 131,072, 262,144 with thinking (qwen-max) | MATCH; thinking cap not stated by any list |
| qwen3.8-flash | 1000000/131072 | 1000000/131072 | 1000000/131072 | not read | MATCH lists |
| qwen3.8-27b | 1024000/235929 | 1024000/235929 | 1048576/65536 | not read | MATCH lists |
| qwen4-35b-a3b | 1048576/65536 | 1048576/65536 | 262144/32768 | not read | NG serves a smaller window; MATCH per route |
| qwen3.7-plus | 1000000/131072 | - | 991808/65536 | not read | MATCH lists |
| kimi-k3.1-pro | 1048576/943718 | 1048576/943718 | 1048576/unstated | window 1M (kimi) | NG MISSING output (P2) |
| kimi-k3 | 1048576/943718 | 1048576/943718 | 1048576/unstated | window 1M (kimi) | NG MISSING output (P2) |
| kimi-k2.7-code | 262144/235929 | 262144/235929 | 262144/65536 | window 256K (kimi) | MATCH |
| glm-5.4 | 1048576/943718 | 1048576/943718 | 1048576/131072 | output at most 131,072 (glm) | OR, LR ≠ author; PROBE: `max_tokens` 200,000 answers 200 on OR (Modal upstream) and LR, so the lists state what the route serves; MATCH lists |
| glm-5.3 | 1048576/943718 | 1048576/943718 | 1048576/131072 | output at most 131,072 (glm) | OR, LR ≠ author; PROBE: `max_tokens` 200,000 answers 200 on OR (Wafer upstream) and LR; MATCH lists |
| glm-5.3-flash | 1048576/131072 | 1048576/131072 | 1048576/131072 | output at most 131,072 (glm) | MATCH |
| minimax-m4 | 1000000/524288 | 1000000/524288 | 1000000/524288 | not stated on the pages read | MATCH lists |
| minimax-m3.1-flash | 1048576/524288 | 1048576/524288 | 1048576/524288 | not stated | MATCH lists |
| minimax-m3 | 1048576/512000 | 1048576/512000 | 512000/80000 | not stated | NG serves a smaller window |
| deepseek-v4.1-flash | 1048576/943718 | 1048576/943718 | 1048576/384000 | see deepseek | MATCH lists |
| deepseek-v4.1-flash-1017 | 1048576/384000 | 1048576/384000 | 1048576/393216 | see deepseek | MATCH lists |
| deepseek-v4-pro | 1048576/393216 | 1048576/393216 | - | 1,048,576/393,216 (deepseek) | MATCH |
| deepseek-v4-flash | 1048576/393216 | 1048576/393216 | 1048576/384000 | 1,048,576/393,216 (deepseek) | MATCH |
| llama-4-maverick | 524288/32768 | - | 1048576/65536 | not read | MATCH lists |
| llama-4-scout | 327680/16384 | - | 328000/65536 | not read | MATCH lists |
| llama-3.3-70b | 131072/32768 | 131072/32768 | 131072/16384 | not read | MATCH lists |
| muse-spark-1.3 | 1048576/943718 | 1048576/943718 | 1048576/unstated | not read | NG MISSING output (P2) |
| muse-ember | 1048576/524288 | 1048576/524288 | 1048576/unstated | not read | NG MISSING output (P2) |
| mistral-large-4-0 | 1048576/262144 | - | - | not on the limits page | MATCH list |
| mistral-medium-3-5 | 262144/209715 | - | - | 256K (mistral) | MATCH |
| mistral-small-2603 | 262144/209715 | - | - | 256K (mistral) | MATCH |
| mistral-nemo | 131072/16384 | - | - | 128K (mistral) | MATCH |
| grok-4.7 | 500000/450000 | 500000/450000 | 500000/unstated | 500,000 (`xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`); `max_completion_tokens` default 128,000, visible tokens only (grok) | NG MISSING output (P2) |
| grok-4.3 | 1000000/900000 | 1000000/900000 | 1000000/unstated | 1,000,000 (`xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`) | NG MISSING output (P2) |
| grok-4.20 | 2000000/1800000 | - | 2000000/131072 | curated row states 1,000,000 for every `grok-4.20-*` id (`xaiRows` in `packages/inference/src/capability/sources/curated/xai.ts`) | ≠: lists say 2M; curated row is outranked by the lists; unprobeable inside a lane's budget: a prompt past 1M tokens costs more than the probe allowance |
| hermes-4-405b | 131072/117964 | - | - | not stated | MATCH list |
| gemma-4-31b-it | 262144/16384 | - | 262144/131072 | not read | MATCH lists |
| gemma-4-26b-a4b-it | 262144/235929 | - | 262144/131072 | not read | MATCH lists |
| mimo-v2.6-flash | 1048576/131072 | 1048576/131072 | 1048576/131072 | not stated | MATCH lists |
| mimo-v2.6-pro | 1048576/131072 | 1048576/131072 | 1048576/131072 | not stated | MATCH lists |
| hy4-flash | 1048576/65536 | 1048576/65536 | 1048576/65536 | not stated | MATCH lists |
| hy4 | 1048576/943718 | 1048576/943718 | 1048576/65536 | not stated | MATCH lists |
| nemotron-3-ultra | 262144/235929 | - | 512288/65536 | not stated | NG states a larger window than OR |
| nemotron-3.5-super-vl | 1048576/943718 | - | 262144/16384 | not stated | NG serves a smaller window |
| ernie-5.5-flash-preview | 1024000/921600 | - | - | not read | MATCH list |
| ergo-1.0 | 1048576/131072 | - | 1000000/131072 | not read | MATCH lists |

## Input modalities

| Model | OR | LR | NG | Author | Mark |
| - | - | - | - | - | - |
| qwen4-max, qwen3.8-flash, qwen3.8-27b | TIV | TIV | TIV | the 27B template refuses an image or video in a system row (tpl) | MATCH |
| qwen4-35b-a3b | TIV | TIV | T | not read | NG serves text only |
| qwen3.7-plus | TI | - | TIV | not read | OR and NG differ on video |
| kimi-k3.1-pro, kimi-k3 | TIV | TIV | TIV | not read | MATCH lists |
| kimi-k2.7-code | TI | TI | TI | not read | MATCH lists |
| glm-5.4, glm-5.3-flash | TIV | TIV | TIV | not read | MATCH lists; LR `capabilities.vision` is false while `input_modalities` lists image, and our reader takes the modality list |
| glm-5.3 | T | T | T | not read | MATCH |
| minimax-m4, minimax-m3.1-flash | TIV | TIV | TIV | not read | MATCH lists |
| minimax-m3 | TIV | TIV | TI | not read | NG drops video |
| deepseek-v4.1-flash, -1017 | TI | TI | TI | not read | MATCH lists |
| deepseek-v4-pro, v4-flash | T | T | T | text only (deepseek) | MATCH |
| llama-4-maverick, scout | TI | - | TI | not read | MATCH lists |
| llama-3.3-70b | T | T | T | text | MATCH |
| muse-spark-1.3 | TIVF | TIVF | TIVA | not read | ≠ between routers: NG lists audio, not file |
| muse-ember | TIVAF | TIVAF | TIVA | not read | NG omits file |
| mistral-large-4-0, small-2603 | TI | - | - | not read | MATCH list |
| mistral-medium-3-5 | TIF | - | - | not read | MATCH list |
| grok-4.7, 4.3, 4.20 | TIF | TIF | TI | not read | NG omits file |
| hermes-4-405b | T | - | - | text | MATCH |
| gemma-4-31b-it, 26b-a4b-it | TIV | - | TIV | not read | MATCH lists |
| mimo-v2.6-flash, pro | TIVA | TIVA | TIVA | not read | MATCH lists |
| hy4-flash, hy4 | TI | TI | TI | the template refuses an image or video in a system row (tpl) | MATCH |
| nemotron-3-ultra | T | - | T | text | MATCH |
| nemotron-3.5-super-vl | TIV | - | TIV | not read | MATCH lists |
| ernie-5.5-flash-preview, ergo-1.0 | T | - | T | Ergo's template refuses any non-text part (tpl) | MATCH |

## Tools

Cell form: whether tools are offered; `par` = parallel claimed; the forced forms `req` (required), `named` and `none` as our record states them.
OR cells are what the upstream fold resolves (the count is the upstreams that take `tools`). LR and NG lists state no forms, so every form reads as accepted there.
The parallel switch reads `no` on every OR row: no OR model here has every tool upstream listing `parallel_tool_calls`.

| Model | OR (LIST, fold) | LR | NG | Author (DOCS, TPL) | Mark |
| - | - | - | - | - | - |
| qwen4-max | tools; req ok, named ok, none ok (1 up) | tools | tools | parallel on by default with `parallel_tool_calls` control; `required` is not guaranteed with thinking off and refused with thinking on, as is a named choice: "The tool_choice parameter does not support being set to required or object in thinking mode" (qwen-fc) | OR ≠ author on the forced forms; PROBE: OR answers 200 and runs no thinking on a required turn, so ours MATCH the route; parallel MATCH on OR (PROBE: two tool calls in one turn) |
| qwen3.8-flash | tools; req no, named no, none ok (2 up) | tools | tools | as qwen4-max | MATCH on forms; PROBE: NG required and named while thinking answer 200 with one tool call, so NG MATCH; parallel MATCH on OR (PROBE: two tool calls in one turn) |
| qwen3.8-27b | tools; req no, named no, none no (23 up) | tools | tools | as qwen4-max | MATCH; parallel MATCH on OR (PROBE: two tool calls in one turn) |
| qwen4-35b-a3b | tools; req no, named ok, none ok (10 up) | tools | tools | as qwen4-max | OR named ok ≠ author; PROBE: named on the Alibaba upstream answers 200 while thinking |
| qwen3.7-plus | tools; req ok, named ok, none ok (2 up) | - | tools | as qwen4-max | OR ≠ author on forced forms; PROBE: `required` with effort high answers 200 with a tool call after thinking, so ours MATCH the route; parallel MATCH on OR (PROBE: two tool calls in one turn) |
| kimi-k3.1-pro | tools; req no, named no, none no (34 up) | tools | tools; par yes | `auto`, `none`, `required`; a named choice with thinking answers 400 `tool_choice 'specified' is incompatible with thinking enabled`; the `parallel_tool_calls` field is not supported (kimi, qwen-fc) | OR MATCH (narrower); LR, NG MISSING forms; PROBE: NG named answers 502 `required_tool_choice_unsatisfied` at a 16-token cap |
| kimi-k3 | tools; req no, named no, none no (27 up) | tools | tools | as kimi-k3.1-pro | as above |
| kimi-k2.7-code | tools; req no, named no, none ok (6 up) | tools | tools; par yes | `required` returns an error (kimi) | OR MATCH; LR, NG MISSING `requiredChoice: false` (P1 candidate, PROBE inconclusive: both answered 502 at a 16-token cap) |
| glm-5.4, glm-5.3, glm-5.3-flash | tools; req no, named no, none no | tools | tools; par yes on 5.4 and 5.3 | `tool_choice` takes only `auto`; at most 128 tools (glm) | OR MATCH; PROBE: NG required on 5.3 Flash answers 200 with a tool call; LR MISSING forms (unprobed); `maxToolDefinitions` MISSING (P3) |
| minimax-m4 | tools; req no, named no, none ok (1 up) | tools | tools; par yes | `tool_choice` has no effect; `parallel_tool_calls: false` is not honoured (qwen-fc) | OR MATCH; NG parallel yes ≠ author control |
| minimax-m3.1-flash | tools; req no, named no, none no (11 up) | tools | tools | `tool_choice` takes only `auto`; parallel not controllable (qwen-fc) | MATCH; PROBE: OR required on the Minimax upstream answers 200 with a tool call |
| minimax-m3 | tools; req no, named no, none no (7 up) | tools | tools | not stated | MATCH lists |
| deepseek-v4.1-flash, -1017, v4-pro, v4-flash | tools; all forms no | tools | tools; par yes on -1017 | see deepseek | OR narrower than the direct API; MATCH-safe |
| llama-4-maverick | tools; req ok, named ok, none no (1 up) | - | none | zero-shot tool calls defined in the system or user row, JSON or pythonic, parallel calls native (llama4) | NG ≠ author: the list says no tools and PROBE answers 400 `tool_choice_unsupported`; ours MATCH each route |
| llama-4-scout | tools; all forms ok (2 up) | - | tools | as maverick | MATCH |
| llama-3.3-70b | tools; req no, named no, none ok (4 up) | tools | tools | not read | MATCH lists |
| muse-spark-1.3 | tools; req ok, named ok, none ok (2 up) | tools | tools | only `auto`: `none`, `required` and named answer 400 `only "auto" is supported for tool_choice` (muse) | OR ≠ author: the Meta and Google upstreams flag every form true; PROBE: OR required and none answer 400, NG required answers 400; ours WRONG on OR and MISSING on NG (P1); LR PROBE answers 200 |
| muse-ember | tools; req no, named no, none no (2 up) | tools | tools | as muse-spark-1.3 | OR MATCH; NG MISSING forms (P1 by the same author rule, unprobed) |
| mistral-large-4-0, medium-3-5, small-2603 | tools; all forms ok (1 up) | - | - | `auto`, `none`, `any` (forces a call); `parallel_tool_calls` default true; at most 128 tools (mistral) | forms MATCH; parallel MATCH on OR (PROBE: two tool calls in one turn); `maxToolDefinitions` MISSING (P3); PROBE: Large 4 required while thinking answers 200 |
| mistral-nemo | tools; all forms no (3 up) | - | - | as above | OR narrower; MATCH-safe |
| grok-4.7, 4.3, 4.20 | tools; all forms ok (4-5 up) | tools | tools | `auto`, `required`, `none`, named; parallel default on with `parallel_tool_calls: false`; at most 1,000 tools; the named shape differs on Chat (`function.name`) and Responses (`name`) (grok) | forms MATCH; parallel MATCH on OR (PROBE: two tool calls in one turn); `maxToolDefinitions` MISSING (P3) |
| hermes-4-405b | none | - | - | tools rendered from the request's `tools` into `<tool_call>` turns (hermes) | ≠: the only upstream lists no `tools`; PROBE: OR answers 404 `No endpoints found that support tool use`; ours MATCH the route |
| gemma-4-31b-it, 26b-a4b-it | tools; all forms no (13-15 up) | - | tools | native tool tokens (gemma) | MATCH-safe |
| mimo-v2.6-flash | tools; all forms no (8 up) | tools | tools | not stated on the page read | MATCH lists |
| mimo-v2.6-pro | tools; req ok, named no, none no (3 up) | tools | tools | not stated | MATCH lists |
| hy4-flash, hy4 | tools; req no, named no, none ok | tools | tools | not stated | MATCH lists |
| nemotron-3-ultra | tools; req no, named no, none ok (8 up) | - | tools; par yes | tool calls with reasoning need `chat_template_kwargs` `enable_thinking` and `force_nonempty_content` on SGLang (nemotron) | MATCH lists |
| nemotron-3.5-super-vl | tools; req no, named no, none ok (12 up) | - | tools | as ultra | MATCH lists |
| ernie-5.5-flash-preview | tools; req ok, named ok, none no (1 up) | - | - | not read | MATCH list |
| ergo-1.0 | tools; all forms ok (13 up) | - | tools | the template refuses tool parameters that are not a JSON object (tpl) | MATCH lists |

## Structured output

`schema` means our record offers the `json_schema` vehicle. OR states it from `structured_outputs`; `rf only` means the list names `response_format` without `structured_outputs`.

| Model | OR | LR | NG | Author | Mark |
| - | - | - | - | - | - |
| qwen4-max | schema | unstated; curated schema stands | schema | `json_object` and strict `json_schema` (qwen-so) | MATCH |
| qwen3.8-flash | schema | schema | schema | `json_object` and `json_schema` | MATCH |
| qwen3.8-27b | schema | schema | schema | `json_object` only on the Alibaba host; the Alibaba upstream lists no `structured_outputs` | OR routes schema away from Alibaba; MATCH per route |
| qwen4-35b-a3b | schema | schema | false; resolves no schema vehicle (\[]) | `json_object` only on the Alibaba host | NG RIGHT: the reader keeps the list's stated false (`nanoGptModel` in `packages/inference/src/catalog/readers/nanogpt.ts`); the fold settles which tier stands (P2, unprobed: NG answered 503) |
| qwen3.7-plus | schema | - | false; a probed measured row restores the schema vehicle | `json_schema` supported | NG ≠ author; PROBE: NG `json_schema` answers 200 with conforming JSON; ours MATCH author |
| kimi-k3.1-pro | schema | schema | schema | `json_object` and `json_schema` (kimi) | MATCH |
| kimi-k3 | schema | unstated | schema | as above | LR ≠ author; PROBE: LR `json_schema` answers 200 with conforming JSON; ours MISSING on LR: no schema vehicle (P2) |
| kimi-k2.7-code | schema | schema | schema | as above | MATCH |
| glm-5.4 | schema | unstated; measured schema | schema | `text` and `json_object` only (glm) | lists ≠ author; PROBE: OR on Z.AI and LR with `json_schema` return conforming JSON; MATCH (`packages/inference/src/capability/sources/measured/literouter.ts`) |
| glm-5.3 | schema | schema | schema | as glm-5.4 | lists ≠ author; served per PROBE |
| glm-5.3-flash | schema | unstated | schema | as glm-5.4 | PROBE: LR `json_schema` answers 200 with keys outside the schema, so LR serves none; ours MATCH: no schema on LR |
| minimax-m4 | rf only | unstated | false | `json_schema` supported (qwen-so, MiniMax host) | lists ≠ author; PROBE: OR (Minimax upstream) and LR answer a strict `json_schema` with keys outside it, NG answers 503; ours MATCH the routes: no schema vehicle |
| minimax-m3.1-flash | schema | unstated | schema | not stated | PROBE: LR answers a strict schema with keys outside it; ours MATCH: none on LR |
| minimax-m3 | schema | schema | schema | not stated | MATCH lists |
| deepseek-v4.1-flash, -1017, v4-pro, v4-flash | schema | schema | schema | `json_schema` in thinking and non-thinking mode on the Alibaba host (qwen-so) | MATCH |
| llama models | schema | schema (3.3) | schema | no native vehicle; served by upstream guided decoding | MATCH lists |
| muse-spark-1.3, muse-ember | schema | schema | schema | `strict: true` validates the schema subset and answers 400 on a breach (muse) | MATCH |
| mistral models | schema | - | - | `json_object` and `json_schema` (mistral, tpl) | MATCH |
| grok models | schema | schema | schema | structured output supported (grok) | MATCH |
| hermes-4-405b | schema | - | - | not stated | MATCH list |
| gemma 4 models | schema | - | schema | not stated | MATCH lists |
| mimo, hy4 | schema | schema (mimo), unstated (hy4) | schema | not stated | PROBE: LR `hy4` returns conforming JSON, `hy4-flash` breaks the schema; ours MATCH: `hy4` measured schema on LR (`packages/inference/src/capability/sources/measured/literouter.ts`), none for `hy4-flash` |
| nemotron-3-ultra | schema | - | false | not stated | NG ≠ OR; ours: no curated row, so NG has none |
| nemotron-3.5-super-vl, ernie, ergo | schema | - | schema (where listed) | not stated | MATCH lists |
