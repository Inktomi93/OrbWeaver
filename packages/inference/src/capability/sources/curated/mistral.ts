// Curated capability rows — mistral. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through the same zod the plugin/admin rows go through. File order is
// composition order (a later row refines an earlier one). Adding a model is a row here + the table test.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";

export const mistralRows = [
  {
    match: {
      model: "^mistralai/",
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
      cite: "resolve-model-capability.ts FAMILY_REASONING.mistral (no reasoning)",
    },
  },
  // Tools: the families Mistral's function-calling page lists, by the vendor's own ids and its Hugging Face and router
  // names. Mistral 7B takes tools from v0.3 on; the embedding, OCR and moderation models take none.
  {
    match: {
      model:
        "^(mistralai/)?(open-)?(mistral-(large|medium|small|nemo)|ministral|magistral|devstral|codestral(?!-embed|-mamba)|pixtral|voxtral-small|labs-mistral-small-creative|mixtral-8x22b-instruct|mistral-7b-instruct-v0\\.3)",
    },
    generation: {
      tools: {
        parallel: true,
      },
      maxToolDefinitions: 128,
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "docs.mistral.ai/resources/known-limitations: 'Maximum number of tools per request: 128'. docs.mistral.ai/inference/conversations/function-calling: function calling capable models Mistral Large, Medium, Small, Small Creative, Ministral 3, Devstral, Voxtral Small, Codestral and Magistral; tool_choice auto, any, none; 'parallel_tool_calls ... true: default mode'. docs.vllm.ai/en/latest/features/tool_calling `mistral` parser: mistralai/Mistral-7B-Instruct-v0.3 confirmed, other Mistral function-calling models compatible. No probe key: the cite is the docs",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
