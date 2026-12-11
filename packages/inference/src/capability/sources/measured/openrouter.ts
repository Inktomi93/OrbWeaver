// DATED PROBE RECEIPTS measured THROUGH OpenRouter's chat-completions route (`match.provider: OPENROUTER_PROVIDER_ID` on the
// `openai-compat` wire and the `chat-completions` api, any model family). Every row names that route, so another
// OpenRouter route never inherits a measurement taken on this one, except a row whose fact is the model's own on every api.
// A tier above the advertisement exists because OpenRouter's `GET /models` `supported_parameters` is per-model while its
// upstream normalisation is per-provider, and the two can disagree: the list can advertise `temperature` for a Claude id
// while the body OR builds upstream carries no `temperature`/`top_p` and nothing warns. A measured `sampling: {}` row keeps
// the stated set empty if a list row advertises one (the fold REPLACES `sampling`, see
// `packages/inference/src/capability/synthesize.ts`), so a preset value drops with `sampling_knob_dropped` instead of the
// record claiming it applied.
// Script: `debug.echo_upstream_body` on a streamed chat request, which returns the body OR sent upstream.

import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { ShippedRowInput } from "../rows.ts";

export const measuredOpenRouterRows = [
  // The levels are the upstream model's own on every api: OpenRouter's catalog lists none, which reads as every level.
  {
    match: { provider: OPENROUTER_PROVIDER_ID, model: "^openai/o3-pro$" },
    generation: { reasoning: { effortLevels: ["low", "medium", "high"] } },
    evidence: {
      dated: "2026-12-08",
      cite: "reasoning.effort xhigh: 400 upstream \"Unsupported value: 'xhigh' is not supported with the 'o3-pro-2025-06-10' model. Supported values are: 'low', 'medium', and 'high'.\" (gen-1796754136-v7oXB6jcGMyfVAOZxfci, reports/inference-reasoning-audit/2026-12-08-verified.md, C5); (docs/law/model-matrix-openai.md, Efforts of o3-pro and the codex ids)",
    },
  },
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^anthropic/claude-opus-5",
    },
    generation: {
      sampling: {},
    },
    evidence: {
      dated: "2026-09-20",
      cite: "probe or-echo-opus5 — gen-1789884252-n94Ebcm1uMVMG1XhxsbB: temperature 0.7 + topP 0.9 sent; the echoed upstream body carried neither (thinking adaptive/summarized, max_tokens, stop_sequences only); no 400, no warning",
    },
  },
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^anthropic/claude-opus-4[-.]8",
    },
    generation: {
      sampling: {},
    },
    evidence: {
      dated: "2026-09-20",
      cite: "probe or-echo-opus48 — gen-1789884543-OomBi0lVg4zDXFmCZ3Pk: temperature 0.7 + topP 0.9 sent; the echoed upstream body carried neither (thinking disabled, max_tokens, stop_sequences only); no 400, no warning",
    },
  },
  // The catalog's reasoning object carries no thinking TYPE, so the advertised tier spells every reasoning model
  // `mode: "effort"`. What OpenRouter actually sends Anthropic for a `reasoning.effort` on these ids is adaptive
  // thinking plus `output_config.effort`, so the measured mode outranks that spelling and the house default effort
  // (`ADAPTIVE_DEFAULT_EFFORT`) reaches this route the same as the direct and agent-sdk ones.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^anthropic/claude-(opus-5|fable-5|sonnet-5|(opus|sonnet)-4[-.]6|opus-4[-.][78]|haiku-5[-.]5)",
    },
    generation: {
      reasoning: {
        mode: "adaptive",
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: 'probe wire-fixes-or-echo, reasoning.effort "high" + debug.echo_upstream_body, upstream thinking {type:"adaptive",display:"summarized"} + output_config.effort "high" on every id: opus-5 gen-1790141847-svcaPqDtmlhF34sxweVp, opus-5.5 gen-1790141848-AAT0DrIn490dia4WrPeZ, fable-5 gen-1790141850-miDQ7EvBTSfb094Vfizh, fable-5.1 gen-1790141854-B8vCTCWKmFmNVeTy79fm, sonnet-5 gen-1790141857-ck66LEE8k2VXqYoS3f6i, opus-4.8 gen-1790141839-NIM1Oo4iEXg70CSFDnfh, opus-4.7 gen-1790141840-K2jBVGtiQQxYNsqWgpf7; haiku-5.5 gen-1796596309-354wD6G9GvZKoXGbeYSf (2026-12-06). Mythos 5, 5.1 and 5.2 answered 404 on 2026-12-06 (every endpoint BYOK-only or tier-gated for the probe key), so they stay at the advertised spelling; opus-4.6 and sonnet-4.6 effort max and xhigh both went upstream as thinking {type:"adaptive"} (gen-1796753917-m4mj4GRczJMAClq27qgp, gen-1796753914-rPwloCwEPC2z5rOFD7Bg, reports/inference-reasoning-audit/2026-12-08-verified.md, C1)',
    },
  },
  // OpenRouter's chat body has no spelling for Sonnet 5.5's `between_tools`, and it refuses every off it does have,
  // so an off turn on this route clamps up to the lowest effort instead of spending a request on the 400.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^anthropic/claude-sonnet-5[-.]5(?![0-9])",
    },
    generation: {
      reasoning: {
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-10-03",
      cite: 'OR-14 (the OpenRouter probe sweep), Anthropic pinned: reasoning {effort:"none"} and {enabled:false} both -> 400 "Reasoning is mandatory for this endpoint and cannot be disabled"; control reasoning.effort "high" -> 200 with upstream thinking {type:"adaptive",display:"summarized"} + output_config.effort "high" (gen-1790992425-FFU2VVqASPD1EKOpi6RQ); tool_choice "required" -> upstream 400 "tool_choice: type tool and any are not supported for this model" (req_011CfeUBBXSm15nSnRHEqM1Y); the catalog agrees (GET /api/v1/models 2026-10-03: reasoning.mandatory true). OpenRouter\'s Messages endpoint (/api/v1/messages) does take thinking between_tools (gen-1790993688-wJirlq1BbjQ0C7PB0zwh), but this route is chat completions',
    },
  },
  // The list states `required: false` and `function: false` for Haiku 5.5 on every upstream, but the Anthropic upstream
  // this route pins serves both forced choices.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^anthropic/claude-haiku-5[-.]5(?![0-9])",
    },
    generation: {
      // A tools cell must state `parallel`; this one restates the list's `false` (no `parallel_tool_calls` listed), the
      // value every sibling Claude id on this route reads, because the probe measured only the two choices.
      tools: {
        parallel: false,
        requiredChoice: true,
        namedChoice: true,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: 'docs/law/model-matrix-anthropic.md, Probe capture: OpenRouter chat completions pinned to the Anthropic upstream, fallbacks off, anthropic/claude-haiku-5.5 tool_choice "required" -> 200 with one tool call (gen-1796595535-04IhwT7eKDXuUF5MTWlT) and a named function -> 200 with one tool call (gen-1796595536-97s5BXfp5mYOh4HYE4AK); direct claude-haiku-5-5 any and tool -> 200 tool_use (req_011ChmFFpDPFwBng7jzfDAGY, req_011ChmFFsW5M9VcjZWNxM6Fb)',
    },
  },
  // The list states `supported_efforts: ["high"]` and no mandatory thinking, but Mistral refuses effort none and takes
  // low, medium and high, so an off turn clamps up to low instead of spending a request on the 400.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^mistralai/mistral-large-4",
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        mandatory: true,
        effortLevels: ["low", "medium", "high"],
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: 'docs/law/model-matrix-open-families-2.md, Probe log: or-ml4-none reasoning effort none -> 400 "reasoning_effort none is not supported for this model, supported values: [high, low, medium]" (upstream Mistral); or-ml4-low and or-ml4-medium -> 200 with reasoning tokens',
    },
  },
  // A replayed `reasoning` on an assistant tool-call row reaches these upstreams as `reasoning_content`: the echoed
  // upstream body carries it, and `prompt_tokens` grows by the padded thinking's length.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^(moonshotai/kimi-k(3|2\\.7)|z-ai/glm-5|minimax/minimax-m[34]|xiaomi/mimo-v2\\.6|tencent/hy4|deepseek/deepseek-v4)",
    },
    generation: {
      reasoning: {
        replay: "text",
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/openrouter-api-surface.md, Probe rows or-kimi-replay, or-glm-replay, or-minimax-replay, or-mimo-replay, or-hy4-replay, or-deepseek-replay: debug.echo_upstream_body shows reasoning_content on the assistant row; prompt_tokens with a padded reasoning against none 1758/257, 1684/183, 1973/471, 1624/123, 1723/222, 1854/353. docs/law/model-matrix-open-families-2.md, Probe log or-minimax-m4-replay: minimax/minimax-m4 4004/483, or-kimi27-replay: moonshotai/kimi-k2.7-code 3613/93",
    },
  },
  // The list names no `parallel_tool_calls` for these, but each answered a two-tool ask with both calls in one turn.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^(qwen/qwen(4-max|3\\.8-flash|3\\.8-27b|3\\.7-plus)|mistralai/mistral-large-4([-.]0)?)$",
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log or-qwen4-max-parallel, or-qwen3.8-flash-parallel, or-qwen3.7-plus-parallel (Alibaba), or-qwen3.8-27b-parallel (River), or-mistral-large-4-0-parallel (Mistral): two tool calls in one turn, finish tool_calls",
    },
  },
  // The list names no `parallel_tool_calls` for these Gemini ids, but default routing emitted two calls in one turn. A
  // curated row here would lose to the list's serial tools, so the probe stands as a measurement.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^google/gemini-(3\\.8-flash|3\\.1-pro-preview)$",
    },
    generation: {
      tools: {
        parallel: true,
        parallelControl: false,
      },
    },
    evidence: {
      dated: "2026-10-05",
      cite: "the Gemini capabilities probe sweep: current OpenRouter endpoint rows advertise no parallel_tool_calls; default routing emitted two calls with the field false on both model ids. Strict parameter routing returned 404; the precise refusal wording is unclassified.",
    },
  },
  // The list names no `parallel_tool_calls` for Grok, but the xAI upstream called both tools in one turn, and with the
  // switch off it called one and the echoed upstream body carried `parallel_tool_calls: false`.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^x-ai/grok-4\\.[37](?![0-9])",
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/openrouter-api-surface.md, Probe rows or-grok47-parallel, or-grok43-parallel (xAI pinned: two tool calls in one turn) and or-grok47-parallel-off, or-grok43-parallel-off (one call; echoed upstream parallel_tool_calls false)",
    },
  },
  // Hermes 4 405B's one upstream strips the think tags: a reasoning turn returns its reasoning as plain reply text, with no
  // field and no delimiter to split it on. The route therefore offers no reasoning, and an unset turn answers directly.
  {
    // Every api: the upstream strips the tags whichever route asks, and a row on chat completions alone would send a
    // turn that asks for an effort to the Responses route, where the list still offers one.
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      model: "^nousresearch/hermes-4-405b$",
    },
    generation: {
      reasoning: {
        enabled: false,
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log or-hermes-4-405b-effort and or-hermes-4-405b-tags (Nebius, the only upstream): reasoning on, generated and streamed, returns the reasoning as content prose with no <think> pair, no reasoning field and 0 reasoning tokens; or-hermes-4-405b-off and or-hermes-4-405b-unset: reasoning off or unset answers directly",
    },
  },
  // A thinking turn runs these at the author's fixed temperature and top-p: three calls at temperature 0 gave three
  // replies. MiMo honours both with thinking off; MiniMax M4 always thinks. The lock is the model's, so this row holds on
  // every OpenRouter api: scoped to chat completions, it would send a stated temperature to the Responses route instead.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      model: "^(minimax/minimax-m4|xiaomi/mimo-v2\\.6-flash)$",
    },
    generation: {
      reasoning: {
        offOnlySamplers: ["temperature", "topP"],
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log or-minimax-m4-temp and or-mimo-v2.6-flash-temp (effort low): temperature 0 three times gave three replies; or-mimo-v2.6-flash-off-temp (effort none) and the control or-kimi-k3-temp: one reply. top_p: the MiMo author docs and the MiniMax parameters quoted at https://aihubmix.com/blog/minimax-m3-to-m4-migration-which-api-parameters-to-change fix temperature 1.0 and top_p 0.95 while thinking",
    },
  },
] as const satisfies readonly ShippedRowInput[];
