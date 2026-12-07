// Curated capability rows — qwen. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through the same zod the plugin/admin rows go through. File order is
// composition order (a later row refines an earlier one). Adding a model is a row here + the table test.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";

export const qwenRows = [
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      wire: "openai-compat",
      api: "chat-completions",
      model: "^qwen/(qwen4-max|qwen3-max|qwen3\\.7-plus|qwen-plus|qwen3\\.6-plus|qwen3\\.8-flash|qwen3-coder-plus|qwen3-coder-flash)$",
    },
    generation: {
      turns: { explicitPromptCache: true, promptCacheFormat: "cache-control", fixedCacheTtl: "5m", promptCacheDefaultEnabled: false },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-07",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching#alibaba-qwen — explicit content-block breakpoints, fixed five-minute writes; snapshot endpoints excluded. qwen4-max, qwen3.7-plus and qwen3.8-flash: https://www.alibabacloud.com/help/en/model-studio/context-cache lists them under explicit cache, and docs/law/model-matrix-open-families-2.md, Probe log or-qwen4-max-cache, or-qwen3.7-plus-cache, or-qwen3.8-flash-cache: a cache_control block on the Alibaba upstream read back as cached_tokens on the second call",
    },
  },
  {
    match: {
      model: "(^|/)qwen",
    },
    kind: "generation",
    generation: {
      tools: {
        parallel: true,
      },
      output: {
        structured: ["schema"],
        modalities: ["text"],
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-19",
      cite: "the local Qwen3 checkpoints serve hermes parallel tools + guided decoding (resolve-model-capability.ts vllm arm); reasoning is DECLARED per row, never assumed (F15)",
    },
  },
  {
    match: {
      model: "(^|/)qwen[^/]*-vl",
    },
    generation: {
      input: ["text", "image", "video"],
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-19",
      cite: "a VL checkpoint accepts image + video parts (#317); non-VL Qwen stays text-only unless the connection declares otherwise",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
