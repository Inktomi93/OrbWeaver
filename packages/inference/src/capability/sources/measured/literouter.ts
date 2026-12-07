// Dated probe results measured through LiteRouter's chat-completions route. Every row names that route, so no other
// provider inherits a measurement taken here. The probes and their outputs are the Probe rows in
// `docs/law/literouter-api-surface.md`. No row states a reasoning replay: the route dropped a replayed
// `reasoning_content` for every family probed.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";

const LITEROUTER = "literouter";

export const measuredLiteRouterRows = [
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^grok-4\\.7(?![0-9])" },
    generation: { tools: { parallel: true } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/literouter-api-surface.md, Probe rows lr-grok47-parallel (two tool calls in one turn) and lr-grok47-parallel-off (parallel_tool_calls false, one call, three runs)",
    },
  },
  // Grok 4.3 calls tools in parallel here, but `parallel_tool_calls: false` never reaches it.
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^grok-4\\.3(?![0-9])" },
    generation: { tools: { parallel: true, parallelControl: false } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/literouter-api-surface.md, Probe rows lr-grok43-parallel (two tool calls in one turn) and lr-grok43-parallel-off (parallel_tool_calls false, still two calls, three runs)",
    },
  },
  // The list states `structured_output: false` for Kimi K3, but a strict json_schema turn came back as conforming JSON.
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^kimi-k3(?![0-9.])" },
    generation: { output: { structured: ["schema"] } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log lr-kimi-k3-schema: kimi-k3:full-context response_format json_schema strict -> 200, finish stop, conforming JSON",
    },
  },
  // The list states no structured output for GLM 5.4, but a strict json_schema turn came back as conforming JSON. GLM 5.3
  // Flash keeps none: its answer to the same turn broke the schema.
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^glm-5\\.4(?![0-9])" },
    generation: { output: { structured: ["schema"] } },
    evidence: {
      tier: "measured",
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log lr-glm-5.4-schema: glm-5.4:full-context response_format json_schema strict -> 200, finish stop, the schema's keys; control lr-glm-5.3-flash-schema: the same turn -> 200 with a fenced object whose keys break the schema",
    },
  },
  // The list states no structured output for Hy4, but a strict json_schema turn came back as conforming JSON. Hy4 Flash
  // and MiniMax M3.1 Flash keep none: their answers to the same turn broke the schema.
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^hy4(?![-.0-9a-z])" },
    generation: { output: { structured: ["schema"] } },
    evidence: {
      tier: "measured",
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log lr-hy4-schema: hy4:full-context response_format json_schema strict -> 200, the schema's keys; controls lr-hy4-flash-schema and lr-minimax-m3.1-flash-schema: keys outside the schema",
    },
  },
  // These always reason here: effort none is refused for Kimi K2.7 Code and ignored for MiniMax M4.
  {
    match: { provider: LITEROUTER, wire: "openai-compat", api: "chat-completions", model: "^(kimi-k2\\.7-code|minimax-m4)(?![-.0-9a-z])" },
    generation: { reasoning: { mandatory: true } },
    evidence: {
      tier: "measured",
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log lr-kimi27-none: kimi-k2.7-code:full-context reasoning_effort none -> 502 'Reasoning must be enabled for this endpoint and cannot be turned off'; lr-minimax-m4-none: minimax-m4:full-context reasoning_effort none -> 200 with 16 reasoning tokens",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
