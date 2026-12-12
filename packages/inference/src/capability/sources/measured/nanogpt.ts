// Dated probe results measured through NanoGPT's chat-completions route. Every row names that route, so no other
// provider inherits a measurement taken here. The probes and their outputs are the Probe rows in
// `docs/law/nanogpt-api-surface.md`.
// Replay: a reasoning forwarded to the model raises the turn's `prompt_tokens` by the padded thinking's length; one the
// route drops leaves the count where it was without the thinking.

import { NANOGPT_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { META_SPELLING, metaIds } from "../models/meta.ts";
import { QWEN_SPELLING, qwenIds } from "../models/qwen.ts";
import type { ShippedRowInput } from "../rows.ts";

/** The ids both routers measured to take a reasoning replay as `reasoning_content` text: each router states the replay
 *  from its own probe, over this one set of model ids. */
export const TEXT_REPLAY_MODELS = "moonshotai/kimi-k(3|2\\.7)|z-ai/glm-5|minimax/minimax-m[34]|xiaomi/mimo-v2\\.6|tencent/hy4";

export const measuredNanoGptRows = [
  {
    match: {
      provider: NANOGPT_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
      model: `^(${TEXT_REPLAY_MODELS})`,
    },
    generation: { reasoning: { replay: "text" } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-kimi-replay, ng-glm-replay, ng-minimax-replay, ng-mimo-replay, ng-hy4-replay: prompt_tokens with a padded reasoning_content on the assistant tool-call row against none, 1758/257, 1685/184, 1986/484, 1624/123, 1723/222. docs/law/model-matrix-open-families-2.md, Probe log ng-minimax-m4-replay: minimax/minimax-m4 4004/483, ng-kimi27-replay: moonshotai/kimi-k2.7-code 3613/93",
    },
  },
  // Grok calls tools in parallel here, but `parallel_tool_calls: false` never reaches it.
  {
    match: { provider: NANOGPT_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", model: "^x-ai/grok-4\\.7(?![0-9])" },
    generation: { tools: { parallel: true, parallelControl: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-grok47-parallel (two tool calls in one turn) and ng-grok47-parallel-off (parallel_tool_calls false, still two calls, three runs)",
    },
  },
  // The list states `parallel_tool_calls: false` for Grok 4.3, but it calls tools in parallel and the switch reaches it.
  {
    match: { provider: NANOGPT_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", model: "^x-ai/grok-4\\.3(?![0-9])" },
    generation: { tools: { parallel: true, parallelControl: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/nanogpt-api-surface.md, Probe rows ng-grok43-parallel (two tool calls in one turn) and ng-grok43-parallel-off (parallel_tool_calls false, one call, three runs)",
    },
  },
  // The list states `structured_output: false`, but a strict json_schema turn came back as conforming JSON.
  {
    match: {
      provider: NANOGPT_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
      ids: qwenIds(({ nanoGptSchema }) => nanoGptSchema, QWEN_SPELLING.routed),
    },
    generation: { output: { structured: ["schema"] } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log ng-qwen37plus-schema: response_format json_schema strict -> 200, finish stop, conforming JSON",
    },
  },
  // Kimi K2.7 Code reasons on a turn sent with effort none.
  {
    match: { provider: NANOGPT_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", model: "^moonshotai/kimi-k2\\.7-code(?![-.0-9a-z])" },
    generation: { reasoning: { mandatory: true } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log ng-kimi27-none: reasoning_effort none -> 200 with 28 reasoning tokens",
    },
  },
  // The list omits `max` for Muse Spark 1.3, which takes it.
  {
    match: {
      provider: NANOGPT_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
      ids: metaIds(({ nanoGptMaxEffort }) => nanoGptMaxEffort, META_SPELLING.routed),
    },
    generation: { reasoning: { effortLevels: ["minimal", "low", "medium", "high", "xhigh", "max"] } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-open-families-2.md, Probe log ng-muse-max: reasoning_effort max -> 200 with reasoning tokens; https://dev.meta.ai/docs/reasoning lists minimal to xhigh and max",
    },
  },
] as const satisfies readonly ShippedRowInput[];
