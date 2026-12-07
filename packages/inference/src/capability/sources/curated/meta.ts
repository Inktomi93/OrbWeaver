// Curated capability rows — meta. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through the same zod the plugin/admin rows go through. File order is
// composition order (a later row refines an earlier one). Adding a model is a row here + the table test.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";

export const metaRows = [
  {
    match: {
      model: "^(meta-llama/)?llama",
    },
    kind: "generation",
    generation: {
      reasoning: {
        mode: "none",
        enabled: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-19",
      cite: "resolve-model-capability.ts FAMILY_REASONING.meta (no reasoning)",
    },
  },
  // Tools from Llama 3.1 on; Llama 3 itself has no tool format. The ids are Meta's, Hugging Face's, LM Studio's
  // (`meta-llama-3.1-…`) and Ollama's (`llama3.1`).
  {
    match: {
      model: "^(meta-llama/)?(meta-)?llama-?3\\.[12](?![0-9])",
    },
    generation: {
      tools: {
        parallel: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "llama.com/docs/model-cards-and-prompt-formats/llama3_1 'Tool Calling (8B/70B/405B)', JSON-based tool calling 'from a single message'; llama3_2 'Tool Calling (1B/3B)', and the 11B/90B vision models call tools like 3.1 on text-only input ('don't support tool-calling with text+image inputs'). docs.vllm.ai/en/latest/features/tool_calling `llama3_json` parser: 'Parallel tool calls are not supported for Llama 3'",
    },
  },
  {
    match: {
      model: "^(meta-llama/)?(meta-)?llama-?(3\\.3|4)(?![0-9])",
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "llama.com/docs/model-cards-and-prompt-formats/llama3_3 'Zero-shot function calling': 'The output supports multiple function calls, as well as function calls running in parallel'; llama4: zero-shot function calling in Python and JSON formats. docs.vllm.ai/en/latest/features/tool_calling: parallel calls 'supported in Llama 4 models', `llama4_pythonic` parser",
    },
  },
  // Muse: the hosted `muse-spark-<version>` ids and the open `muse-spark-open` checkpoint both call tools.
  {
    match: {
      model: "(^|/)muse-spark",
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "dev.meta.ai/docs/tool-calling: function and custom tools; 'The model may return multiple calls in tool_calls in one turn'. dev.meta.ai/docs/muse-spark-open/deploy and docs.vllm.ai/en/latest/features/tool_calling `muse` parser for muse-spark-open",
    },
  },
  // Meta's own API takes `auto` alone; the open checkpoint on vLLM is not bound by it, so this row names the hosted ids.
  {
    match: {
      model: "(^|/)muse-(spark-[0-9]|ember)",
    },
    generation: {
      tools: {
        parallel: true,
        requiredChoice: false,
        namedChoice: false,
        noneChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: 'dev.meta.ai/docs/tool-calling: \'Only "auto" (the default) is supported on both Chat Completions and the Responses API; "none", "required", and named function choices return HTTP 400\'. docs/law/nanogpt-api-surface.md probe ng-muse-ember-required: meta/muse-ember tool_choice "required" 400 \'This model only supports tool_choice="auto"\'',
    },
  },
  // Meta bounds a hosted Muse turn's output by the window alone: input plus requested output past it is a 400. A router
  // list that states its own cap outranks this row.
  {
    match: {
      model: "(^|/)muse-spark-[0-9]",
    },
    generation: {
      output: {
        maxTokens: { min: 1, max: 1_048_576 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "dev.meta.ai/docs/api/chat-completions: max_completion_tokens 'Model-dependent', and input plus requested output past the context window returns 400; the hosted muse-spark window is 1,048,576",
    },
  },
  // Meta's pages state no number for Muse Ember; two router lists state this one.
  {
    match: {
      model: "(^|/)muse-ember",
    },
    generation: {
      output: {
        maxTokens: { min: 1, max: 524_288 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "GET openrouter.ai/api/v1/models meta/muse-ember top_provider.max_completion_tokens 524288; GET api.literouter.com/v1/models muse-ember max_output_tokens 524288 (docs/law/model-matrix-open-families.md, Limits)",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
