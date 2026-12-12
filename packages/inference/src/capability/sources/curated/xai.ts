// Curated capability rows — xai. Re-parsed at load through `capabilityOverrideSchema`, the schema plugin and admin rows use.
// File order is composition order: a later row refines an earlier one.

import { XAI_SPELLING, xaiIds } from "../models/xai.ts";
import type { ShippedRowInput } from "../rows.ts";

// The `grok-4.20-*` line, every alias of which the model data lists under one entry: a family, not a table key.
const GROK_4_20_LINE = "^(x-ai/)?grok-4\\.20(-[a-z0-9-]+)?$";

export const xaiRows = [
  {
    match: {
      model: "^(x-ai/)?grok",
    },
    kind: "generation",
    generation: {
      reasoning: {
        mode: "none",
        enabled: false,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "the xAI family (no reasoning by family; OR advertises the reasoning variants)",
    },
  },
  // Each reasoning row lists the model data's `reasoningEffortOptions.supportedEfforts`. An id whose data lists no
  // efforts (grok-4.20-*, grok-build-0.1) exposes no control and keeps the family's none.
  {
    match: {
      ids: xaiIds(({ reasoning }) => reasoning === "mandatory-low-to-xhigh", XAI_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh"],
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "docs.x.ai/developers/models/grok-4.7 'Reasoning efforts: low, medium, high, xhigh (default high)'; the page's model data: grok-4.7, grok-4.6 and grok-4.5 (aliases grok-4.5-latest, grok-build-latest) features.reasoningEffortOptions.supportedEfforts [low, medium, high, xhigh], no none, so an explicit off clamps up",
    },
  },
  {
    match: {
      ids: xaiIds(({ reasoning }) => reasoning === "low-to-xhigh", XAI_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh"],
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "docs.x.ai/developers/models/grok-4.7 model data: grok-4.3 (alias grok-4.3-latest) features.reasoningEffortOptions.supportedEfforts [none, low, medium, high, xhigh], defaultEffort low; none is the off switch (`enabled`), never a level",
    },
  },
  // The window is xAI's `maxPromptLength`, from the model data its docs pages render; each id list is that entry's
  // name plus its documented aliases. xAI sets no output ceiling below the window, so the window is the output cap too;
  // a router list that states its own cap outranks it.
  {
    match: {
      ids: xaiIds(({ window }) => window === "500k", XAI_SPELLING.any),
    },
    generation: {
      context: {
        window: 500_000,
      },
      output: {
        maxTokens: { min: 1, max: 500_000 },
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/models/grok-4.7: 'Context window 500,000'; the same page's model data: grok-4.7, grok-4.6 and grok-4.5 (aliases grok-4.5-latest, grok-build-latest) maxPromptLength 500000. docs.x.ai chat reference: max_completion_tokens 'Defaults to 128,000 when unset; set a larger value', no stated ceiling",
    },
  },
  {
    match: {
      ids: xaiIds(({ window }) => window === "1m", XAI_SPELLING.any),
    },
    generation: {
      context: {
        window: 1_000_000,
      },
      output: {
        maxTokens: { min: 1, max: 1_000_000 },
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/models/grok-4.7 model data: grok-4.3 (alias grok-4.3-latest), grok-4.20-0309-reasoning, grok-4.20-0309-non-reasoning and grok-4.20-multi-agent-0309 (every grok-4.20-* alias) maxPromptLength 1000000. docs.x.ai chat reference: max_completion_tokens 'Defaults to 128,000 when unset; set a larger value', no stated ceiling",
    },
  },
  {
    match: {
      model: GROK_4_20_LINE,
    },
    generation: {
      context: {
        window: 1_000_000,
      },
      output: {
        maxTokens: { min: 1, max: 1_000_000 },
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/models/grok-4.7 model data: grok-4.3 (alias grok-4.3-latest), grok-4.20-0309-reasoning, grok-4.20-0309-non-reasoning and grok-4.20-multi-agent-0309 (every grok-4.20-* alias) maxPromptLength 1000000. docs.x.ai chat reference: max_completion_tokens 'Defaults to 128,000 when unset; set a larger value', no stated ceiling",
    },
  },
  {
    match: {
      ids: xaiIds(({ window }) => window === "256k", XAI_SPELLING.any),
    },
    generation: {
      context: {
        window: 256_000,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "docs.x.ai/developers/models/grok-4.7 model data: grok-build-0.1 (aliases grok-code-fast-1, grok-code-fast, grok-code-fast-1-0825) maxPromptLength 256000",
    },
  },
  // Tools: each id list is a model data entry whose `functionCalling` is true, with its documented aliases. Parallel
  // calls are on by default and `parallel_tool_calls: false` turns them off; every tool choice form is documented.
  {
    match: {
      ids: xaiIds(({ parallelTools }) => parallelTools, XAI_SPELLING.any),
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/tools/function-calling: tool_choice auto, required, none and a named function; 'By default, parallel function calling is enabled', disabled with parallel_tool_calls: false. docs.x.ai/developers/models model data: grok-4.7, grok-4.6, grok-4.5, grok-4.3, grok-4.20-0309-reasoning, grok-4.20-0309-non-reasoning and grok-4.20-multi-agent-0309 functionCalling true. No probe key: the cite is the docs",
    },
  },
  {
    match: {
      model: GROK_4_20_LINE,
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/tools/function-calling: tool_choice auto, required, none and a named function; 'By default, parallel function calling is enabled', disabled with parallel_tool_calls: false. docs.x.ai/developers/models model data: grok-4.7, grok-4.6, grok-4.5, grok-4.3, grok-4.20-0309-reasoning, grok-4.20-0309-non-reasoning and grok-4.20-multi-agent-0309 functionCalling true. No probe key: the cite is the docs",
    },
  },
  // xAI caps tools per request, whatever the model, so the row holds on every id and router spelling.
  {
    match: {
      model: "(^|/)grok-",
    },
    generation: {
      maxToolDefinitions: 1000,
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.x.ai/developers/tools/function-calling: 'A request can include up to a maximum of 1,000 tools'",
    },
  },
] as const satisfies readonly ShippedRowInput[];
