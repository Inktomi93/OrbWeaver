// Dated probe results measured through NanoGPT's chat-completions route. Every row names that route, so no other
// provider inherits a measurement taken here. The probes and their outputs are the Probe rows in
// `docs/law/nanogpt-api-surface.md`.
// Replay: a reasoning forwarded to the model raises the turn's `prompt_tokens` by the padded thinking's length; one the
// route drops leaves the count where it was without the thinking.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";

const NANOGPT = "nanogpt";

export const measuredNanoGptRows = [
  {
    match: {
      provider: NANOGPT,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^(moonshotai/kimi-k3|z-ai/glm-5|minimax/minimax-m[34]|xiaomi/mimo-v2\\.6|tencent/hy4)",
    },
    generation: { reasoning: { replay: "text" } },
    evidence: {
      tier: "measured",
      dated: "2026-12-07",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-kimi-replay, ng-glm-replay, ng-minimax-replay, ng-mimo-replay, ng-hy4-replay: prompt_tokens with a padded reasoning_content on the assistant tool-call row against none, 1758/257, 1685/184, 1986/484, 1624/123, 1723/222. docs/law/model-matrix-open-families-2.md, Probe log ng-minimax-m4-replay: minimax/minimax-m4 4004/483",
    },
  },
  // Grok calls tools in parallel here, but `parallel_tool_calls: false` never reaches it.
  {
    match: { provider: NANOGPT, wire: "openai-compat", api: "chat-completions", model: "^x-ai/grok-4\\.7(?![0-9])" },
    generation: { tools: { parallel: true, parallelControl: false } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-grok47-parallel (two tool calls in one turn) and ng-grok47-parallel-off (parallel_tool_calls false, still two calls, three runs)",
    },
  },
  // The list states `parallel_tool_calls: false` for Grok 4.3, but it calls tools in parallel and the switch reaches it.
  {
    match: { provider: NANOGPT, wire: "openai-compat", api: "chat-completions", model: "^x-ai/grok-4\\.3(?![0-9])" },
    generation: { tools: { parallel: true, parallelControl: true } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-grok43-parallel (two tool calls in one turn) and ng-grok43-parallel-off (parallel_tool_calls false, one call, three runs)",
    },
  },
  // The list states `structured_output: false`, but a strict json_schema turn came back as conforming JSON.
  {
    match: { provider: NANOGPT, wire: "openai-compat", api: "chat-completions", model: "^qwen/qwen3\\.7-plus$" },
    generation: { output: { structured: ["schema"] } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log ng-qwen37plus-schema: response_format json_schema strict -> 200, finish stop, conforming JSON",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
